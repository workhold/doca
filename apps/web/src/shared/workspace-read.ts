import type { MessageKey } from "@doca/i18n";
import { withRequestTimeout } from "./abort-signal.js";
import { api } from "./api.js";

// Only interactive list and keyword reads share this deadline. Writes and
// model-backed searches have different lifetimes and must not be replayed.
export function readWorkspacePage<T>(path: string, signal: AbortSignal) {
  return withRequestTimeout(signal, 15_000, bounded => api<T>(path, "GET", undefined, bounded));
}

export function readErrorMessage(error: unknown, t: (key: MessageKey) => string) {
  if (error instanceof Error) {
    if (error.name === "TypeError" || error.name === "TimeoutError") return t("shell.offline");
    if (error.message) return error.message;
  }
  return t("common.failed");
}
