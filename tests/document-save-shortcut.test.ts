// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocumentSaveShortcut } from "@web/features/documents/document-save-shortcut.js";
import { FeedbackViewport } from "@web/shared/components/feedback.js";
import { LocaleProvider } from "@web/shared/i18n.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
});

function render(props: Partial<ComponentProps<typeof DocumentSaveShortcut>>) {
  act(() => root.render(createElement(LocaleProvider, {
    initialLocale: "en",
    children: [
      createElement(FeedbackViewport, { key: "feedback" }),
      createElement(DocumentSaveShortcut, {
        key: "shortcut", editable: true, blocked: false, status: "cloud", ...props,
      }),
    ],
  })));
}

async function press(options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    bubbles: true, cancelable: true, key: "s", ctrlKey: true, ...options,
  });
  await act(async () => { document.body.dispatchEvent(event); });
  return event.defaultPrevented;
}

it("captures only save while the editor is mounted and uses its current handle", async () => {
  const first = vi.fn(), second = vi.fn();
  render({ commit: first });
  expect(await press()).toBe(true);
  expect(await press({ repeat: true })).toBe(true);
  expect(first).toHaveBeenCalledTimes(1);
  render({ commit: second });
  expect(await press({ ctrlKey: false, metaKey: true, key: "S" })).toBe(true);
  for (const options of [
    { ctrlKey: false }, { metaKey: true }, { shiftKey: true }, { altKey: true },
    { isComposing: true }, { key: "f" },
  ]) expect(await press(options)).toBe(false);
  expect(second).toHaveBeenCalledTimes(1);
  act(() => root.render(null));
  expect(await press()).toBe(false);
  expect(document.querySelector(".feedback-toast")).toBeNull();
});

it("waits for the draft, then follows live session status without a premature confirmation", async () => {
  vi.useFakeTimers();
  let finish!: (ok: boolean) => void;
  const draft = new Promise<boolean>((resolve) => { finish = resolve; });
  const commit = vi.fn(() => draft);
  render({ commit });
  await press();
  await press();
  expect(commit).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).not.toContain("cloud");
  render({ status: "saving", commit });
  await act(async () => { finish(true); });
  expect(document.body.textContent).toContain("saving");
  render({ status: "local" });
  expect(document.body.textContent).toContain("local");
  render({ status: "cloud" });
  expect(document.body.textContent).toContain("cloud");
  act(() => { vi.advanceTimersByTime(3100); });
  expect(document.querySelector(".feedback-toast")).toBeNull();
});

it("never submits while reading or blocked, and reports native validation failures", async () => {
  const commit = vi.fn(async () => false);
  render({ editable: false, commit });
  expect(await press()).toBe(true);
  expect(document.body.textContent).not.toContain("cloud");
  render({ blocked: true, commit });
  expect(await press()).toBe(true);
  expect(commit).not.toHaveBeenCalled();
  render({ commit });
  await press();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Save incomplete");
  render({ commit: async () => { throw Error("failed"); } });
  await press();
  expect(document.body.textContent).not.toContain("cloud");
});
