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
