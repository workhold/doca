// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useNavigationLayout } from "@web/plugins/navigation.js";

let root: Root;
let host: HTMLDivElement;

function Navigation({ signedIn }: { signedIn: boolean }) {
  const layout = useNavigationLayout(signedIn);
  return createElement("output", null, layout.revision);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("does not trigger session expiry or poll account navigation for a guest", async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 401 }));
  vi.stubGlobal("fetch", fetch);
  const expired = vi.fn();
  window.addEventListener("session-expired", expired);
  try {
    await act(() =>
      root.render(createElement(Navigation, { signedIn: false })),
    );
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("doca-navigation"));
      await vi.advanceTimersByTimeAsync(31_000);
    });
    expect(expired).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("session-expired", expired);
  }
});

it("loads and refreshes navigation when signed in, and stops after logout", async () => {
  const fetch = vi.fn(async () => Response.json({ revision: 42 }));
  vi.stubGlobal("fetch", fetch);
  await act(() => root.render(createElement(Navigation, { signedIn: false })));
  expect(fetch).not.toHaveBeenCalled();
  await act(() => root.render(createElement(Navigation, { signedIn: true })));
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    "/api/v1/navigation",
    expect.anything(),
  );
  expect(host.textContent).toBe("42");
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(fetch).toHaveBeenCalledTimes(2);
  await act(() => root.render(createElement(Navigation, { signedIn: false })));
  expect(host.textContent).not.toBe("42");
  await act(() => vi.advanceTimersByTimeAsync(31_000));
  expect(fetch).toHaveBeenCalledTimes(2);
});
