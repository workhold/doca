// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { LocaleProvider } from "@web/shared/i18n.js";
import {
  PhoneAssistant,
  type WritingTarget,
} from "@web/features/documents/phone-assistant.js";
import { api } from "@web/shared/api.js";

vi.mock("@web/shared/api.js", () => ({ api: vi.fn() }));
let root: Root | undefined;
const replace = vi.fn(() => true);
const close = vi.fn();
const target: WritingTarget = {
  revision: 1,
  anchor: { blockId: "b", quote: "old", start: "s", end: "e" },
  match: {
    id: "match",
    kind: "text",
    blockId: "b",
    start: 0,
    end: 3,
    text: "old",
    revision: 1,
    range: {
      anchor: { path: [0, 0], offset: 0 },
      focus: { path: [0, 0], offset: 3 },
    },
  },
};
async function render(stale = false) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root ??= createRoot(document.createElement("div"));
  await act(() =>
    root!.render(
      createElement(LocaleProvider, {
        initialLocale: "en",
        children: createElement(PhoneAssistant, {
          id: "doc",
          title: "Title",
          target,
          editable: true,
          synced: true,
          stale,
          close,
          replace,
        }),
      }),
    ),
  );
}
const button = (name: string) =>
  Array.from(document.querySelectorAll("button")).find(
    (b) => b.textContent === name,
  )!;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
it("only applies a preview after explicit confirmation and drops it on changing actions", async () => {
  vi.mocked(api).mockResolvedValue({ text: "new", canReplace: true });
  await render();
  await act(async () => button("Shorten").click());
  expect(replace).not.toHaveBeenCalled();
  expect(button("Replace selection")).toBeDefined();
  await act(async () => button("Translate").click());
  expect(button("Replace selection")).toBeUndefined();
  await act(async () => button("Shorten").click());
  await act(async () => button("Replace selection").click());
  expect(replace).toHaveBeenCalledWith("new");
  expect(close).toHaveBeenCalledOnce();
});
it("locks the instruction while generating and prevents a stale preview from replacing text", async () => {
  let finish!: (value: unknown) => void;
  vi.mocked(api).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await render();
  await act(async () => button("Shorten").click());
  expect(document.querySelector("input")!.disabled).toBe(true);
  await render(true);
  await act(async () => finish({ text: "new", canReplace: true }));
  expect(button("Replace selection")?.disabled ?? true).toBe(true);
  expect(replace).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Content changed",
  );
});
