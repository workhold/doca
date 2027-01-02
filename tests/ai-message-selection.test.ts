// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AIMessageSelection } from "@web/features/ai/ai-message-selection.js";

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function selectMessage() {
  const text = host.querySelector("[data-message-text]")!.firstChild!;
  const range = document.createRange();
  range.setStart(text, 0);
  range.setEnd(text, text.textContent!.length);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  Object.defineProperty(range, "getBoundingClientRect", {
    value: () =>
      ({
        top: 100,
        bottom: 120,
        left: 30,
        right: 180,
        width: 150,
        height: 20,
        x: 30,
        y: 100,
        toJSON: () => ({}),
      }) as DOMRect,
  });
  document.dispatchEvent(new Event("selectionchange"));
}

it("offers copy and quote actions for text selected inside an assistant message", async () => {
  const quote = vi.fn();
  const copy = vi.fn();
  await act(async () =>
    root.render(
      createElement(
        AIMessageSelection,
        { onQuote: quote, onCopy: copy, children: null },
        createElement("p", { "data-message-text": true }, "A quoted answer"),
      ),
    ),
  );
  selectMessage();
  await act(async () => undefined);
  expect(
    document.querySelector('[data-ai-message-selection-action="quote"]'),
  ).toBeTruthy();
  expect(
    document.querySelector('[data-ai-message-selection-action="copy"]'),
  ).toBeTruthy();
  await act(async () =>
    (
      document.querySelector(
        '[data-ai-message-selection-action="quote"]',
      ) as HTMLButtonElement
    ).click(),
  );
  expect(quote).toHaveBeenCalledWith("A quoted answer");
  expect(document.querySelector(".ai-message-selection-popover")).toBeNull();

  selectMessage();
  await act(async () => undefined);
  await act(async () =>
    (
      document.querySelector(
        '[data-ai-message-selection-action="copy"]',
      ) as HTMLButtonElement
    ).click(),
  );
  expect(copy).toHaveBeenCalledWith("A quoted answer");
});

it("ignores selections made outside the assistant message", async () => {
  const quote = vi.fn();
  await act(async () =>
    root.render(
      createElement(
        AIMessageSelection,
        { onQuote: quote, children: null },
        createElement("p", { "data-message-text": true }, "Answer"),
      ),
    ),
  );
  const outside = document.body.appendChild(document.createElement("p"));
  outside.textContent = "Outside";
  const range = document.createRange();
  range.selectNodeContents(outside);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
  await act(async () => undefined);
  expect(document.querySelector(".ai-message-selection-popover")).toBeNull();
});
