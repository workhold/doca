// @vitest-environment jsdom
import { expect, it } from "vitest";
import { officeKey } from "@web/features/documents/office-shortcuts.js";
import { findShortcut } from "@web/features/search/composition.js";

function key(key: string, init: KeyboardEventInit = {}, target: HTMLElement = document.createElement("div")) {
  const event = new KeyboardEvent("keydown", { ctrlKey: true, key, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

it("reserves R for native editor commands and H for replace", () => {
  expect(findShortcut(key("r"))).toBeUndefined();
  expect(officeKey(key("R"))).toBe("r");
  expect(findShortcut(key("H"))).toBe("replace");
  expect(findShortcut(key("f", { metaKey: true, ctrlKey: false }))).toBe("find");
  expect(officeKey(key("K", { metaKey: true, ctrlKey: false }))).toBe("k");
  for (const init of [{ altKey: true }, { shiftKey: true }, { metaKey: true },
    { ctrlKey: false }, { isComposing: true }, { keyCode: 229 }]) {
    expect(findShortcut(key("h", init))).toBeUndefined();
    expect(officeKey(key("m", init))).toBe("");
  }
});

it("respects dialogs, comment drafts, ordinary inputs and the find panel", () => {
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  const comment = document.createElement("div");
  comment.className = "rich-comment-composer";
  const input = document.createElement("input");
  for (const target of [dialog, comment, input]) {
    expect(findShortcut(key("h", {}, target))).toBeUndefined();
    expect(officeKey(key("k", {}, target))).toBe("");
  }
  const panel = document.createElement("div");
  panel.className = "document-find-panel";
  panel.appendChild(input);
  expect(findShortcut(key("h", {}, input))).toBe("replace");
  expect(officeKey(key("k", {}, input))).toBe("");
});
