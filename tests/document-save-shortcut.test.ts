// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocumentSaveShortcut } from "@web/features/documents/document-save-shortcut.js";

import { createRichSnapshotState } from "@web/features/documents/rich-snapshot.js";
import { LocaleProvider } from "@web/shared/i18n.js";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function render(props: Partial<ComponentProps<typeof DocumentSaveShortcut>>) {
  act(() =>
    root.render(
      createElement(LocaleProvider, {
        initialLocale: "en",
        children: [
          createElement("div", { key: "feedback", id: "document-save-status" }),
          createElement(DocumentSaveShortcut, {
            key: "shortcut",
            editable: true,
            blocked: false,
            status: "editor.sync.cloud",
            ...props,
          }),
        ],
      }),
    ),
  );
}

const header = () =>
  document.querySelector("#document-save-status")?.textContent?.toLowerCase();

async function press(options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key: "s",
    ctrlKey: true,
    ...options,
  });
  await act(async () => {
    document.body.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

it("captures only save while the editor is mounted and uses its current handle", async () => {
  const first = vi.fn(),
    second = vi.fn();
  render({ commit: first });
  expect(await press()).toBe(true);
  expect(await press({ repeat: true })).toBe(true);
  expect(first).toHaveBeenCalledTimes(1);
  render({ commit: second });
  expect(await press({ ctrlKey: false, metaKey: true, key: "S" })).toBe(true);
  for (const options of [
    { ctrlKey: false },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
    { isComposing: true },
    { key: "f" },
  ])
    expect(await press(options)).toBe(false);
  expect(second).toHaveBeenCalledTimes(1);
  act(() => root.render(null));
  expect(await press()).toBe(false);
  expect(document.querySelector(".document-save-notice")).toBeNull();
});

it("waits for the draft, then follows live session status without a premature confirmation", async () => {
  vi.useFakeTimers();
  let finish!: (ok: boolean) => void;
  const draft = new Promise<boolean>((resolve) => {
    finish = resolve;
  });
  const commit = vi.fn(() => draft);
  render({ commit });
  await press();
  await press();
  expect(commit).toHaveBeenCalledTimes(1);
  expect(header()).not.toContain("cloud");
  render({ status: "editor.sync.saving", commit });
  await act(async () => {
    finish(true);
  });
  expect(header()).toContain("saving");
  render({ status: "editor.sync.savedLocal" });
  expect(header()).toContain("local");
  render({ status: "editor.sync.cloud" });
  expect(header()).toContain("cloud");
  act(() => {
    vi.advanceTimersByTime(3100);
  });
  expect(document.querySelector(".document-save-notice")).toBeNull();
});

it("never submits while reading or blocked, and reports native validation failures", async () => {
  const commit = vi.fn(async () => false);
  render({ editable: false, commit });
  expect(await press()).toBe(true);
  expect(header()).not.toContain("cloud");
  render({ blocked: true, commit });
  expect(await press()).toBe(true);
  expect(commit).not.toHaveBeenCalled();
  render({ commit });
  await press();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Save incomplete",
  );
  render({
    commit: async () => {
      throw Error("failed");
    },
  });
  await press();
  expect(header()).not.toContain("cloud");
});

it("shows temporary autosave status only for changes and leaves other inputs alone", async () => {
  vi.useFakeTimers();
  const commit = vi.fn();
  render({ commit });
  expect(header()).toBe("");
  const input = document.body.appendChild(document.createElement("input"));
  input.dispatchEvent(
    new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true }),
  );
  expect(commit).not.toHaveBeenCalled();
  render({ status: "editor.sync.savingLocal" });
  expect(header()).toContain("saving");
  render({ status: "editor.sync.savedLocal" });
  expect(header()).toContain("locally");
  act(() => {
    vi.advanceTimersByTime(3100);
  });
  expect(header()).toBe("");
});

it("shares one in-flight snapshot with the history panel and refreshes only after confirmation", async () => {
  const state = createRichSnapshotState();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect(state.save("doc")).toBeUndefined();
  state.set(null);
  let resolve!: (response: Response) => void;
  const result = new Promise<Response>((done) => {
    resolve = done;
  });
  fetch.mockReturnValueOnce(result);
  const saved = state.save("doc");
  expect(state.get()).toEqual({
    waiting: "record.snapshotSaving",
    revision: 0,
  });
  expect(state.save("doc")).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(1);
  state.set("editor.sync.saving");
  resolve(Response.json({ id: "version" }));
  await saved;
  expect(state.get()).toEqual({ waiting: "editor.sync.saving", revision: 1 });
  expect(state.save("doc")).toBeUndefined();
  state.set(null);
  fetch.mockRejectedValueOnce(new Error("offline"));
  await expect(state.save("doc")).rejects.toThrow("offline");
  expect(state.get()).toEqual({ waiting: null, revision: 1 });
  expect(fetch).toHaveBeenCalledTimes(2);
});
