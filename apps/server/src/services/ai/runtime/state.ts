import { fail } from "@core/shared/errors.js";
import type { AIProgress } from "@core/modules/ai/progress.js";
import type { AICheckpoint } from "../checkpoint.js";

export type ChatState = {
  checkpoint?: AICheckpoint;
  progress?: AIProgress;
};

function invalidState(): never {
  fail(409, "任务结果损坏，原始记录已保留，无法自动恢复");
}

/** Parse persisted chat state without allowing malformed rows to enter Mastra. */
export function parseChatState(raw: string): ChatState {
  if (!raw) return {};
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return invalidState();
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    return invalidState();
  return value as ChatState;
}

/** Ancestors are newest first. Only an explicit retry inherits this context. */
export function retryContext(modelId: string | null, results: readonly string[]) {
  let source: ChatState | undefined;
  let decision: AIProgress | undefined;
  let predatesDecision = false;
  for (const raw of results) {
    const saved = parseChatState(raw);
    if (!source && saved.checkpoint?.modelId === modelId) {
      source = saved;
      predatesDecision = !!decision;
    }
    // An interrupted retry may have no decision. Look past it, but never
    // resurrect an older refusal once a later approval has been resolved.
    const prior = saved.progress;
    if (prior?.approvals?.length || prior?.phase === "approval_rejected")
      decision ??= prior;
    if (source && decision) break;
  }
  const expired = decision?.approvals?.filter(a => a.state !== "approved") ?? [];
  const invalidated = expired.length > 0 || decision?.phase === "approval_rejected";
  // Calls and results (including provider-specific copies) form one exchange.
  // Keep durable artifacts, continuation state and paid-attempt limits intact.
  const reset = predatesDecision || invalidated;
  const checkpoint = source?.checkpoint;
  return {
    expired,
    invalidated,
    checkpoint: checkpoint && reset
      ? { ...checkpoint, messages: [], stage: "execute" as const, feedback: undefined }
      : checkpoint,
    text: reset ? "" : source?.progress?.text ?? "",
  };
}
