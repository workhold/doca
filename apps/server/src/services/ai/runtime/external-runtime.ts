import { randomUUID } from "node:crypto";
import {
  ExternalAssistantStreamError,
  parseExternalAssistantStream,
} from "./external-stream.js";
import { gatewayPinnedFetch } from "@core/modules/ai/gateway.js";
import type { AssistantOutcome, AssistantRuntime } from "@doca/ai-runtime";
import type {
  AssistantAttributionBase,
  AssistantAttributionSlot,
} from "@core/modules/ai/usage.js";
import {
  canonicalExternalEndpoint,
  type ExternalAssistantAdmission,
} from "./external-admission.js";

const allowedTools = new Set([
  "knowledge_search",
  "file_search",
  "rag_retrieve",
  "document_outline",
  "document_read",
]);
const allowedSlots = new Set<AssistantAttributionSlot>([
  "chat",
  "search_summary",
  "vision",
]);
const EXTERNAL_TURN_IDLE_MS = 30_000;
const EXTERNAL_TURN_TOTAL_MS = 120_000;
const MAX_EXTERNAL_QUESTION_BYTES = 64 * 1024;
const MAX_EXTERNAL_TURN_ID_BYTES = 128;
const allowedProgressStages = new Set([
  "starting",
  "working",
  "retrieving",
  "reasoning",
  "generating",
  "tool",
  "complete",
  "waiting",
]);

export type ExternalAssistantHost = {
  check(signal?: AbortSignal): Promise<void>;
  tool(
    name: string,
    input: Record<string, unknown>,
    attribution: AssistantAttributionBase,
    signal?: AbortSignal,
  ): Promise<unknown>;
  inferChat(input: {
    slot: Extract<
      AssistantAttributionSlot,
      "chat" | "search_summary" | "vision"
    >;
    prompt: string;
    attribution: AssistantAttributionBase;
    signal?: AbortSignal;
  }): Promise<{ text: string; citations?: readonly string[] }>;
  verifyCitations(
    citations: readonly string[],
    signal?: AbortSignal,
  ): Promise<void>;
  onProgress?(stage: string, signal?: AbortSignal): Promise<void> | void;
};

export class ExternalAssistantRuntimeError extends Error {
  constructor(
    readonly code:
      | "external_endpoint_invalid"
      | "external_transport_failed"
      | "external_remote_error"
      | "external_tool_denied"
      | "external_slot_denied"
      | "external_delivery_blocked"
      | "external_turn_limit"
      | "external_request_invalid",
    message: string,
  ) {
    super(message);
    this.name = "ExternalAssistantRuntimeError";
  }
}

export type ExternalAssistantExecutionRequest = {
  readonly question: string;
  readonly turnId?: string;
  readonly maxRounds?: number;
};

export type ExternalAssistantEvidence = {
  readonly citations: readonly string[];
};

/**
 * Isolated harness adapter for the host runtime contract. It deliberately has
 * no registry hook or production constructor. Resume is rejected because an
 * external process never receives Doca checkpoints or job handles.
 */
export function createExternalAssistantRuntime(
  admission: ExternalAssistantAdmission,
): AssistantRuntime<
  ExternalAssistantExecutionRequest,
  ExternalAssistantHost,
  never,
  ExternalAssistantEvidence
> {
  return {
    async execute(
      request,
      host,
      signal,
    ): Promise<AssistantOutcome<ExternalAssistantEvidence>> {
      const result = await runExternalAssistantTurn({
        admission,
        question: request.question,
        turnId: request.turnId,
        maxRounds: request.maxRounds,
        host,
        signal,
      });
      return {
        status: "completed",
        answer: result.text,
        evidence: { citations: result.citations },
      };
    },
    async resume(): Promise<AssistantOutcome<ExternalAssistantEvidence>> {
      return {
        status: "failed",
        error: new ExternalAssistantRuntimeError(
          "external_transport_failed",
          "外部助手不支持从宿主检查点恢复",
        ),
      };
    },
  };
}

async function* responseChunks(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
) {
  const reader = body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const next = await reader.read();
      if (next.done) return;
      yield next.value;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => {});
  }
}

function timeoutFailure(
  signal: AbortSignal,
  idle: AbortSignal,
  input?: AbortSignal,
): never {
  if (input?.aborted)
    throw new ExternalAssistantRuntimeError(
      "external_turn_limit",
      "外部助手回合已取消",
    );
  if (signal.aborted || idle.aborted)
    throw new ExternalAssistantRuntimeError(
      "external_turn_limit",
      "外部助手回合超时",
    );
  throw new ExternalAssistantRuntimeError(
    "external_transport_failed",
    "外部助手连接失败",
  );
}

function boundedJson(value: unknown) {
  let encoded: string | undefined;
  try {
    encoded = JSON.stringify(value);
  } catch {
    encoded = undefined;
  }
  if (
    typeof encoded !== "string" ||
    Buffer.byteLength(encoded, "utf8") > 256 * 1024
  )
    throw new ExternalAssistantRuntimeError(
      "external_transport_failed",
      "外部助手返回结果超出限制",
    );
  return value;
}

function abortError(): ExternalAssistantRuntimeError {
  return new ExternalAssistantRuntimeError(
    "external_turn_limit",
    "外部助手回合已取消或超时",
  );
}

function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) throw abortError();
}

async function callHost<T>(
  signal: AbortSignal,
  operation: "check" | "action" | "delivery",
  fn: () => Promise<T> | T,
): Promise<T> {
  throwIfAborted(signal);
  let cleanup = () => {};
  const stopped = new Promise<never>((_, reject) => {
    const onAbort = () => reject(abortError());
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    cleanup = () => signal.removeEventListener("abort", onAbort);
  });
  try {
    return await Promise.race([Promise.resolve().then(fn), stopped]);
  } catch (error) {
    if (error instanceof ExternalAssistantRuntimeError) throw error;
    throw new ExternalAssistantRuntimeError(
      operation === "check" || operation === "delivery"
        ? "external_delivery_blocked"
        : "external_transport_failed",
      operation === "check"
        ? "外部助手权限已失效"
        : operation === "delivery"
          ? "外部助手结果未通过宿主校验"
          : "外部助手宿主操作失败",
    );
  } finally {
    cleanup();
  }
}

function baseAttribution(
  descriptor: ExternalAssistantAdmission["descriptor"],
  turnId: string,
): AssistantAttributionBase {
  return {
    version: 1,
    assistantId: descriptor.assistantId,
    assistantVersion: descriptor.packageVersion,
    slot: "chat",
    turnAttemptId: turnId,
  };
}

export async function runExternalAssistantTurn(input: {
  admission: ExternalAssistantAdmission;
  question: string;
  host: ExternalAssistantHost;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
  turnId?: string;
  maxRounds?: number;
}) {
  const { admission, host, question } = input;
  const { descriptor, endpoint } = admission;
  if (
    !canonicalExternalEndpoint(descriptor.endpoint) ||
    endpoint !== canonicalExternalEndpoint(descriptor.endpoint)
  )
    throw new ExternalAssistantRuntimeError(
      "external_endpoint_invalid",
      "外部助手准入端点不一致",
    );
  if (
    typeof question !== "string" ||
    !question.trim() ||
    Buffer.byteLength(question, "utf8") > MAX_EXTERNAL_QUESTION_BYTES
  )
    throw new ExternalAssistantRuntimeError(
      "external_request_invalid",
      "外部助手问题超出限制",
    );
  const turnId = input.turnId ?? randomUUID();
  if (
    typeof turnId !== "string" ||
    !turnId.trim() ||
    Buffer.byteLength(turnId, "utf8") > MAX_EXTERNAL_TURN_ID_BYTES
  )
    throw new ExternalAssistantRuntimeError(
      "external_request_invalid",
      "外部助手回合标识无效",
    );
  const requestedRounds = input.maxRounds ?? 16;
  if (
    !Number.isInteger(requestedRounds) ||
    requestedRounds < 1 ||
    requestedRounds > 16
  )
    throw new ExternalAssistantRuntimeError(
      "external_request_invalid",
      "外部助手回合数无效",
    );
  const maxRounds = requestedRounds;
  const totalSignal = AbortSignal.timeout(EXTERNAL_TURN_TOTAL_MS);
  const turnSignal = input.signal
    ? AbortSignal.any([input.signal, totalSignal])
    : totalSignal;
  // The injected transport is reserved for the isolated harness. Production
  // calls always use the host's DNS-pinned transport after admission.
  const fetcher = input.fetcher ?? gatewayPinnedFetch;
  const allowed = new Set(descriptor.toolNamespaces);
  if ([...allowed].some((tool) => !allowedTools.has(tool)))
    throw new ExternalAssistantRuntimeError(
      "external_tool_denied",
      "外部助手声明了未允许的工具",
    );
  const slots = new Set<AssistantAttributionSlot>(
    descriptor.modelRequirements as AssistantAttributionSlot[],
  );
  if ([...slots].some((slot) => !allowedSlots.has(slot)))
    throw new ExternalAssistantRuntimeError(
      "external_slot_denied",
      "外部助手声明了未允许的模型槽位",
    );

  let actionResult: unknown;
  let draft = "";
  const actionIds = new Set<string>();
  for (let round = 0; round < maxRounds; round++) {
    const idleSignal = AbortSignal.timeout(EXTERNAL_TURN_IDLE_MS);
    const roundSignal = AbortSignal.any([turnSignal, idleSignal]);
    throwIfAborted(roundSignal);
    await callHost(roundSignal, "check", () => host.check(roundSignal));
    const body = {
      version: 1,
      turnId,
      round,
      question: round === 0 ? question : undefined,
      actionResult: round === 0 ? undefined : boundedJson(actionResult),
    };
    let response: Response;
    try {
      response = await fetcher(endpoint, {
        method: "POST",
        redirect: "error",
        signal: roundSignal,
        headers: {
          "content-type": "application/json",
          accept: "application/x-ndjson",
        },
        body: JSON.stringify(body),
      });
    } catch {
      timeoutFailure(turnSignal, idleSignal, input.signal);
    }
    if (!response.ok || !response.body)
      throw new ExternalAssistantRuntimeError(
        "external_transport_failed",
        "外部助手响应不可用",
      );
    let parsed: Awaited<ReturnType<typeof parseExternalAssistantStream>>;
    try {
      parsed = await parseExternalAssistantStream(
        responseChunks(response.body, roundSignal),
        {
          turnId,
          round,
        },
      );
    } catch (error) {
      if (error instanceof ExternalAssistantStreamError) throw error;
      timeoutFailure(turnSignal, idleSignal, input.signal);
    }
    for (const event of parsed.events) {
      if (event.type === "text_delta") draft += event.text;
      if (event.type === "progress") {
        if (!allowedProgressStages.has(event.stage))
          throw new ExternalAssistantStreamError(
            "external_stream_schema",
            "外部助手进度阶段不受支持",
          );
        if (host.onProgress)
          await callHost(roundSignal, "action", () =>
            host.onProgress!(event.stage, roundSignal),
          );
      }
      if (draft.length > 65_536)
        throw new ExternalAssistantRuntimeError(
          "external_turn_limit",
          "外部助手输出超出限制",
        );
    }
    const terminal = parsed.terminal;
    if (terminal.type === "error")
      throw new ExternalAssistantRuntimeError(
        "external_remote_error",
        "外部助手返回了受限错误",
      );
    if (terminal.type === "final") {
      await callHost(roundSignal, "check", () => host.check(roundSignal));
      await callHost(roundSignal, "delivery", () =>
        host.verifyCitations(terminal.citations, roundSignal),
      );
      await callHost(roundSignal, "check", () => host.check(roundSignal));
      throwIfAborted(roundSignal);
      return { text: terminal.text, citations: terminal.citations };
    }
    if (actionIds.has(terminal.actionId))
      throw new ExternalAssistantRuntimeError(
        "external_turn_limit",
        "外部助手重复提交了同一动作",
      );
    actionIds.add(terminal.actionId);
    if (terminal.type === "tool_request") {
      if (!allowed.has(terminal.tool))
        throw new ExternalAssistantRuntimeError(
          "external_tool_denied",
          "外部助手请求了未授权工具",
        );
      await callHost(roundSignal, "check", () => host.check(roundSignal));
      actionResult = boundedJson(
        await callHost(roundSignal, "action", () =>
          host.tool(
            terminal.tool,
            terminal.input,
            baseAttribution(descriptor, turnId),
            roundSignal,
          ),
        ),
      );
      continue;
    }
    if (!slots.has(terminal.slot))
      throw new ExternalAssistantRuntimeError(
        "external_slot_denied",
        "外部助手请求了未授权模型槽位",
      );
    const attribution = {
      ...baseAttribution(descriptor, turnId),
      slot: terminal.slot,
    };
    await callHost(roundSignal, "check", () => host.check(roundSignal));
    actionResult = boundedJson(
      await callHost(roundSignal, "action", () =>
        host.inferChat({
          slot: terminal.slot,
          prompt: terminal.prompt,
          attribution,
          signal: roundSignal,
        }),
      ),
    );
  }
  throw new ExternalAssistantRuntimeError(
    "external_turn_limit",
    "外部助手回合超过动作限制",
  );
}
