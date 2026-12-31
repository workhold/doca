import { randomUUID } from "node:crypto";
import { parseExternalAssistantStream } from "./external-stream.js";
import { gatewayPinnedFetch } from "@core/modules/ai/gateway.js";
import type { AssistantOutcome, AssistantRuntime } from "@doca/ai-runtime";
import type {
  AssistantAttributionBase,
  AssistantAttributionSlot,
} from "@core/modules/ai/usage.js";
import type { ExternalAssistantAdmission } from "./external-admission.js";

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

export type ExternalAssistantHost = {
  check(): Promise<void>;
  tool(
    name: string,
    input: Record<string, unknown>,
    attribution: AssistantAttributionBase,
  ): Promise<unknown>;
  inferChat(input: {
    slot: Extract<
      AssistantAttributionSlot,
      "chat" | "search_summary" | "vision"
    >;
    prompt: string;
    attribution: AssistantAttributionBase;
  }): Promise<{ text: string; citations?: readonly string[] }>;
  verifyCitations(citations: readonly string[]): Promise<void>;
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
      | "external_turn_limit",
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
    throw input.reason ?? new DOMException("Aborted", "AbortError");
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
  const encoded = JSON.stringify(value);
  if (typeof encoded !== "string" || encoded.length > 256 * 1024)
    throw new ExternalAssistantRuntimeError(
      "external_transport_failed",
      "外部助手返回结果超出限制",
    );
  return value;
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
  if (endpoint !== descriptor.endpoint)
    throw new ExternalAssistantRuntimeError(
      "external_endpoint_invalid",
      "外部助手准入端点不一致",
    );
  const turnId = input.turnId ?? randomUUID();
  const maxRounds = Math.min(Math.max(input.maxRounds ?? 16, 1), 16);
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
    turnSignal.throwIfAborted();
    await host.check();
    const idleSignal = AbortSignal.timeout(EXTERNAL_TURN_IDLE_MS);
    const roundSignal = AbortSignal.any([turnSignal, idleSignal]);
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
      if (error instanceof Error && "code" in error) throw error;
      timeoutFailure(turnSignal, idleSignal, input.signal);
    }
    for (const event of parsed.events) {
      if (event.type === "text_delta") draft += event.text;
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
      try {
        await host.verifyCitations(terminal.citations);
      } catch {
        throw new ExternalAssistantRuntimeError(
          "external_delivery_blocked",
          "外部助手引用未通过校验",
        );
      }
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
      actionResult = boundedJson(
        await host.tool(
          terminal.tool,
          terminal.input,
          baseAttribution(descriptor, turnId),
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
    actionResult = boundedJson(
      await host.inferChat({
        slot: terminal.slot,
        prompt: terminal.prompt,
        attribution,
      }),
    );
  }
  throw new ExternalAssistantRuntimeError(
    "external_turn_limit",
    "外部助手回合超过动作限制",
  );
}
