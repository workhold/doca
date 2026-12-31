import type { DB, Schema } from "@db/index.js";
import { checkJob, type ConversationJob } from "@core/modules/ai/execution.js";
import { requireModel } from "@core/modules/ai/config.js";
import type { AIProgress } from "@core/modules/ai/progress.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { fail } from "@core/shared/errors.js";
import type {
  AssistantExecutionRequest,
  AssistantHost,
  AssistantRuntime,
  AssistantTool,
  AssistantTurnResult,
  AssistantWait,
} from "@doca/ai-runtime";
import type { AssistantAttributionBase } from "@core/modules/ai/usage.js";
import type { AIInput } from "../runner.js";
import type { AICheckpoint } from "../checkpoint.js";
import type { AIMemory } from "../memory.js";
import { conversationHistory } from "../history.js";
import { meteredModel } from "../model.js";
import { deliverAnswer, type DeliveryScope, type ReviewedEvidence } from "./delivery.js";
import type { AssistantRegistry } from "./registry.js";
import { defaultAssistantRuntimeDescriptor, guardAssistantToolInput } from "./facade.js";
import { parseChatState, type ChatState } from "./state.js";

export type ChatRequest = AssistantExecutionRequest<AIInput>;
export type { ChatState } from "./state.js";
export type ChatResult = AssistantTurnResult<ReviewedEvidence>;
export type ChatRuntime = AssistantRuntime<ChatRequest, ChatHost, ChatState, ReviewedEvidence>;
export type ChatTurn = (
  request: ChatRequest,
  host: ChatHost,
  signal: AbortSignal,
  state?: ChatState,
) => Promise<ChatResult>;

const now = () => new Date().toISOString();

function checkSize({ events = [] }: AIProgress) {
  if (
    events.length > 3000 ||
    events.reduce(
      (n, event) =>
        n +
        (event.kind === "text" || event.kind === "reasoning"
          ? event.text.length
          : JSON.stringify(event.data ?? {}).length),
      0,
    ) > 1000000
  )
    fail(413, "执行记录已达到单次任务上限，已保存成果保留，请分段继续");
}

export function createAttempt(
  db: DB,
  job: Schema["ai_jobs"],
  actor: Actor,
  signal: AbortSignal,
  catalogOnly = false,
) {
  let lastProgress = 0;
  let receipt: AssistantWait | undefined;
  const check = async () => {
    signal.throwIfAborted();
    await checkJob(db, { actor, jobId: job.id, lease: job.lease! });
    signal.throwIfAborted();
  };

  async function update(values: Partial<Schema["ai_jobs"]>) {
    await check();
    const updated = await db
      .updateTable("ai_jobs")
      .set({ ...values, updated_at: now() })
      .where("id", "=", job.id)
      .where("user_id", "=", actor.id)
      .where("user_id", "in", db.selectFrom("users").select("id").where("status", "=", "active"))
      .where("lease", "=", job.lease)
      .where("status", "=", "running")
      .where("cancelled", "=", 0)
      .where("lease_until", ">=", now())
      .executeTakeFirst();
    if (!updated.numUpdatedRows) fail(409, "任务执行权已失效");
  }

  return {
    check,
    touch: () => update({}),
    async publish(progress: AIProgress, checkpoint?: AICheckpoint, force = false) {
      signal.throwIfAborted();
      if (catalogOnly || (!force && Date.now() - lastProgress < 200)) return;
      lastProgress = Date.now();
      checkSize(progress);
      await update({ result: JSON.stringify({ progress, checkpoint }) });
    },
    async pause(reason: AssistantWait["reason"], progress: AIProgress, checkpoint?: AICheckpoint) {
      const pending =
        reason === "approval"
          ? progress.approvals?.some((item) => item.state === "pending")
          : checkpoint?.continuations?.waits.length;
      if (!pending || !job.session_id || catalogOnly) fail(409, "Invalid assistant wait");
      checkSize(progress);
      await update({
        status: "awaiting_approval",
        result: JSON.stringify({ progress, checkpoint }),
        lease: null,
        lease_until: null,
        attempts: Math.max(0, job.attempts - 1),
      });
      receipt = Object.freeze({ status: "waiting", reason });
      return receipt;
    },
    ownsWait: (result: AssistantWait) => receipt === result,
  } satisfies AssistantHost<AIProgress, AICheckpoint> & {
    touch(): Promise<void>;
    ownsWait(result: AssistantWait): boolean;
  };
}

type HistoryOptions = Pick<
  Parameters<typeof conversationHistory>[0],
  "model" | "maxInput" | "maxOutput" | "keepRecentRounds" | "beforeCompact" | "onCompact"
>;
type ModelArgs = Parameters<typeof meteredModel>;
export type ChatHost = ReturnType<typeof createChatHost>;

export function createChatHost(
  db: DB,
  request: ChatRequest,
  attempt: ReturnType<typeof createAttempt>,
  memory: AIMemory,
  signal: AbortSignal,
  fetcher?: typeof fetch,
  allowedJobIds?: readonly string[],
  assistantAttribution?: AssistantAttributionBase,
) {
  const { sessionId, actorId, modelId, runId } = request;
  async function check() {
    await attempt.check();
    await db
      .selectFrom("ai_sessions")
      .select("id")
      .where("id", "=", sessionId)
      .where("user_id", "=", actorId)
      .executeTakeFirstOrThrow();
    await requireModel(db, actorId, modelId);
    signal.throwIfAborted();
  }
  return {
    ...attempt,
    check,
    async history(options: HistoryOptions) {
      await check();
      return conversationHistory({
        ...options,
        db,
        memory,
        userId: actorId,
        sessionId,
        excludeId: runId,
        allowedJobIds,
      });
    },
    model(
      beforeCall: (() => Promise<void>) | undefined,
      scopePrompt?: ModelArgs[7],
      scopeTools?: ModelArgs[8],
      prepared?: ModelArgs[9],
    ) {
      return meteredModel(
        db,
        actorId,
        modelId,
        runId,
        async (url, init) => {
          // Media preparation and provider SDK retries can outlive a lease.
          await check();
          return (fetcher ?? fetch)(url, {
            ...init,
            signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
          });
        },
        async () => {
          await check();
          await beforeCall?.();
          await attempt.check();
        },
        sessionId,
        scopePrompt,
        scopeTools,
        prepared,
        undefined,
        assistantAttribution,
      );
    },
    // Wrap the same handles passed to the agent, including contributed tools.
    guardTools(tools: Record<string, AssistantTool>) {
      for (const tool of Object.values(tools))
        guardAssistantToolInput(tool, async (input) => {
          await check();
          return input;
        });
    },
  };
}

/** Dispatch only after the submitted question and its entry boundary are established. */
export async function dispatchChat(
  db: DB,
  registry: AssistantRegistry,
  job: ConversationJob,
  options: {
    signal: AbortSignal;
    input: AIInput;
    attempt: ReturnType<typeof createAttempt>;
    scope: DeliveryScope;
    memory: AIMemory;
    fetch?: typeof fetch;
    logger?: { error(obj: unknown, message?: string): void };
    allowedJobIds?: readonly string[];
    mastraTurn: (host: ChatHost, saved: ChatState) => Promise<ChatResult>;
  },
) {
  const { signal, input, attempt, scope, memory } = options;
  const request: ChatRequest = {
    runId: job.id,
    actorId: job.user_id,
    sessionId: job.session_id,
    modelId: job.model_id,
    input,
  };
  const host = createChatHost(db, request, attempt, memory, signal, options.fetch, options.allowedJobIds);
  await host.check();
  const entry = registry.resolve(defaultAssistantRuntimeDescriptor.assistantId);
  const state = parseChatState(job.result);
  if (state.checkpoint && !entry.descriptor.capabilities.includes("checkpoint-resume"))
    fail(409, "Assistant cannot resume this checkpoint");
  const runtime = entry.create(async (_request, _host, _signal, saved) =>
    options.mastraTurn(host, saved ?? { progress: state.progress }),
  );
  const outcome = state.checkpoint
    ? await runtime.resume(request, state, host, signal)
    : await runtime.execute(request, host, signal);
  if (outcome.status === "waiting") {
    if (!attempt.ownsWait(outcome)) fail(409, "Unconfirmed assistant wait");
    return;
  }
  if (outcome.status !== "completed") throw outcome.error;
  await deliverAnswer(db, job, signal, scope, outcome.answer, outcome.evidence, memory, options.logger);
}
