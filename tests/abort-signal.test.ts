import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { withRequestTimeout } from "@web/shared/abort-signal.js";

let timeout: AbortController;

beforeEach(() => {
  timeout = new AbortController();
  vi.stubGlobal("AbortSignal", { timeout: () => timeout.signal });
});

afterEach(() => vi.unstubAllGlobals());

function legacyFetch(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    const fail = () => reject(new DOMException("The operation was aborted", "AbortError"));
    if (signal.aborted) fail();
    else signal.addEventListener("abort", fail, { once: true });
  });
}

test("keeps an already aborted request cancelled", async () => {
  const request = new AbortController();
  const reason = new Error("Left the resource");
  request.abort(reason);

  await expect(withRequestTimeout(request.signal, 10_000, legacyFetch)).rejects.toBe(reason);
});

test("preserves the first cancellation reason without AbortSignal.any", async () => {
  const request = new AbortController();
  const pending = withRequestTimeout(request.signal, 10_000, legacyFetch);
  const reason = new Error("Left the resource");

  request.abort(reason);
  timeout.abort(new DOMException("Deadline elapsed", "TimeoutError"));

  await expect(pending).rejects.toBe(reason);
});

test("restores TimeoutError when fetch reports AbortError", async () => {
  const request = new AbortController();
  const pending = withRequestTimeout(request.signal, 10_000, legacyFetch);
  const reason = new DOMException("Deadline elapsed", "TimeoutError");

  timeout.abort(reason);
  request.abort();

  await expect(pending).rejects.toBe(reason);
});

test("propagates a network failure while a deadline expires", async () => {
  const failure = new TypeError("Failed to fetch");
  const pending = withRequestTimeout(new AbortController().signal, 10_000, () =>
    Promise.reject(failure),
  );
  timeout.abort(new DOMException("Deadline elapsed", "TimeoutError"));

  await expect(pending).rejects.toBe(failure);
});
