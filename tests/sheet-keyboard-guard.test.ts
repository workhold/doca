// @vitest-environment jsdom
import { act, createElement, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ensurePointerEvent } from "./support/pointer-event.js";

ensurePointerEvent();
import {
  createSheetKeyboardGuard,
  useSheetKeyboardGuard,
} from "../apps/web/src/features/documents/sheet-keyboard-guard.js";
import { touchScreenQuery } from "../apps/web/src/features/documents/touch-screen.js";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  Reflect.deleteProperty(window, "matchMedia");
  document.body.replaceChildren();
});

/** Phones and tablets; a desktop window answers false. */
function touchScreen(matches: boolean) {
  window.matchMedia = (query: string): MediaQueryList =>
    ({
      matches: query === touchScreenQuery && matches,
      media: query,
    }) as MediaQueryList;
}

function html(markup: string) {
  document.body.innerHTML = markup;
  return document;
}

const GRID = `<section>
  <div class="uos-editor">
    <div class="uos-editor__canvas"><canvas id="grid"></canvas></div>
    <div><div id="hidden" contenteditable="true"></div></div>
    <input id="name-box" type="text" />
  </div>
  <textarea id="comment"></textarea>
</section>`;

it("reports focus that reached a text-entry element of the editor without a press on it", () => {
  html(GRID);
  const guard = createSheetKeyboardGuard();
  const pick = (id: string) => document.getElementById(id)!;
  guard.press(pick("grid"));
  expect(guard.unrequested(pick("hidden"))).toBe(true);
  expect(guard.unrequested(pick("name-box"))).toBe(true);
});

it("keeps focus the reader asked for by pressing the text-entry element itself", () => {
  html(`<div class="uos-editor"><div id="cell" contenteditable="true"><span id="text">x</span></div><input id="name-box" type="text" /></div>`);
  const guard = createSheetKeyboardGuard();
  const pick = (id: string) => document.getElementById(id)!;
  guard.press(pick("name-box"));
  expect(guard.unrequested(pick("name-box"))).toBe(false);
  guard.press(pick("text"));
  expect(guard.unrequested(pick("cell"))).toBe(false);
});

it("leaves everything that cannot raise a keyboard, and the host's own inputs, alone", () => {
  html(GRID);
  const guard = createSheetKeyboardGuard();
  const pick = (id: string) => document.getElementById(id)!;
  guard.press(pick("grid"));
  expect(guard.unrequested(pick("grid"))).toBe(false);
  expect(guard.unrequested(document.body)).toBe(false);
  // The comment composer sits next to the editor and must keep typing in view mode.
  expect(guard.unrequested(pick("comment"))).toBe(false);
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  document.querySelector(".uos-editor")!.append(checkbox);
  expect(guard.unrequested(checkbox)).toBe(false);
});

it("gives up focus the editor took while the sheet is read on a touch screen", () => {
  touchScreen(true);
  html(GRID);
  function Sheet({ read }: { read: boolean }) {
    const surface = useRef<HTMLElement>(null);
    useSheetKeyboardGuard(surface, read);
    // The markup is the same string every render, so React leaves the DOM it built alone and the elements stay put.
    return createElement("section", { ref: surface, dangerouslySetInnerHTML: markup });
  }
  const markup = { __html: `${document.querySelector(".uos-editor")!.outerHTML}${document.getElementById("comment")!.outerHTML}` };
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    act(() => root.render(createElement(Sheet, { read: false })));
    const sheet = host.querySelector("section")!;
    const pick = (id: string) => sheet.querySelector<HTMLElement>(`#${id}`)!;
    const grid = pick("grid"),
      hidden = pick("hidden"),
      nameBox = pick("name-box"),
      comment = pick("comment");
    // Every blur of the sheet is watched, so a wrong release on any element can fail the test.
    const blurred = new Map<HTMLElement, number>();
    const watch = (element: HTMLElement) => {
      const original = element.blur.bind(element);
      element.blur = () => {
        blurred.set(element, (blurred.get(element) ?? 0) + 1);
        original();
      };
    };
    for (const element of [sheet, ...Array.from(sheet.querySelectorAll<HTMLElement>("*"))]) watch(element);
    // The editor focuses its hidden text input as soon as it mounts, and again whenever the grid is pressed.
    act(() => nameBox.focus());
    act(() => root.render(createElement(Sheet, { read: true })));
    expect(document.activeElement).not.toBe(nameBox);
    sheet.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    grid.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", isPrimary: true }));
    grid.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    hidden.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(blurred.get(hidden)).toBe(1);
    expect(blurred.get(nameBox)).toBeUndefined();
    // A press on a field of the editor itself is a request to type in it.
    nameBox.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", isPrimary: true }));
    nameBox.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(blurred.get(nameBox)).toBeUndefined();
    // The comment composer belongs to the host.
    comment.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(blurred.get(comment)).toBeUndefined();
    act(() => root.render(createElement(Sheet, { read: false })));
    hidden.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(blurred.get(hidden)).toBe(1);
  } finally {
    act(() => root.unmount());
  }
});

it("does nothing on a desktop window, where no software keyboard exists", () => {
  touchScreen(false);
  html(GRID);
  function Sheet() {
    const surface = useRef<HTMLElement>(null);
    useSheetKeyboardGuard(surface, true);
    return createElement("section", { ref: surface, dangerouslySetInnerHTML: { __html: document.querySelector(".uos-editor")!.outerHTML } });
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    act(() => root.render(createElement(Sheet)));
    const hidden = host.querySelector<HTMLElement>("#hidden")!;
    const release = vi.spyOn(hidden, "blur");
    hidden.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(release).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});
