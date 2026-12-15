function signalWithTimeout(signal: AbortSignal, milliseconds: number): AbortSignal {
  if (signal.aborted) return signal;

  const timeout = AbortSignal.timeout(milliseconds);
  if (typeof AbortSignal.any === "function") return AbortSignal.any([signal, timeout]);

  const controller = new AbortController();
  const options = { signal: controller.signal };
  signal.addEventListener("abort", () => controller.abort(signal.reason), options);
  timeout.addEventListener("abort", () => controller.abort(timeout.reason), options);
  return controller.signal;
}

export function withRequestTimeout<T>(
  signal: AbortSignal,
  milliseconds: number,
  request: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const bounded = signalWithTimeout(signal, milliseconds);
  return request(bounded).catch((error) => {
    // Chromium 109 can reject fetch with AbortError for a signal cancelled by a deadline.
    if (error?.name === "AbortError" && bounded.aborted) throw bounded.reason;
    throw error;
  });
}
