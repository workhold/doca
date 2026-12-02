// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  installSheetClipboardWriteFallback,
  useSheetClipboardWriteFallback,
} from "../apps/web/src/features/documents/sheet-clipboard-write-fallback.js";

/**
 * jsdom ships neither the Clipboard API's events nor the browser's copy command. `start()` stands in for the browser
 * around the fallback: what its Clipboard API answers, whether its copy command delivers a `copy` event, whether the
 * user's action still counts, and what the event let the page put on the clipboard.
 */
type Page = {
  answer: "allow" | "deny" | "break";
  delivery: "always" | "field" | "never";
  /** Whether the copy command answers true once it has run. */
  reports: boolean;
  active: boolean;
  /** Whether the page offers the copy command at all. */
  hasCopyCommand: boolean;
  asked: number;
  commands: string[];
  clipboard: Map<string, string>;
};

let page: Page;
let undo: (() => void)[] = [];

function define(target: object, name: string, value: unknown) {
  const before = Object.getOwnPropertyDescriptor(target, name);
  Object.defineProperty(target, name, { configurable: true, writable: true, value });
  undo.push(() => {
    if (before) Object.defineProperty(target, name, before);
    else delete (target as Record<string, unknown>)[name];
  });
}

function start(options: { answer?: Page["answer"]; delivery?: Page["delivery"]; reports?: boolean; active?: boolean; own?: boolean; activationKnown?: boolean; copyCommand?: boolean } = {}) {
  page = { answer: options.answer ?? "allow", delivery: options.delivery ?? "always", reports: options.reports ?? true, active: options.active ?? true, hasCopyCommand: options.copyCommand ?? true, asked: 0, commands: [], clipboard: new Map() };
  class ClipboardEventShim extends Event {
    clipboardData = {
      setData: (type: string, data: string) => {
        page.clipboard.set(type, data);
      },
    };
  }
  class ClipboardItemShim {
    readonly types: string[];
    constructor(private readonly payload: Record<string, string>) {
      this.types = Object.keys(payload);
    }
    // As in a browser the answer is Blob-shaped: reading it goes through text().
    getType(type: string) {
      return Promise.resolve({ text: async () => this.payload[type] });
    }
  }
  // As a native method does: called on anything but the page's clipboard it refuses.
  const receiver = function (this: unknown) {
    if (this !== navigator.clipboard) throw new TypeError("Illegal invocation");
  };
  const write = function (this: unknown) {
    receiver.call(this);
    page.asked += 1;
    if (page.answer === "allow") return Promise.resolve();
    if (page.answer === "deny") return Promise.reject(new DOMException("Write permission denied.", "NotAllowedError"));
    return Promise.reject(new TypeError("Unsupported type"));
  };
  // Browsers keep `write` and `writeText` on the prototype; another tool may have put its own property on the page's clipboard.
  const clipboard = options.own ? { write, writeText: write } : Object.create({ write, writeText: write });
  define(globalThis, "ClipboardEvent", ClipboardEventShim);
  define(globalThis, "ClipboardItem", ClipboardItemShim);
  define(navigator, "clipboard", clipboard);
  if (options.activationKnown ?? true) define(navigator, "userActivation", { get isActive() { return page.active; } });
  if (page.hasCopyCommand) define(document, "execCommand", (command: string, ...rest: unknown[]) => {
    page.commands.push(command);
    const toField = document.activeElement?.tagName === "TEXTAREA";
    if (command !== "copy" || !(page.delivery === "always" || (page.delivery === "field" && toField))) return false;
    const event = new ClipboardEvent("copy", { bubbles: true, cancelable: true });
    (document.activeElement ?? document).dispatchEvent(event);
    // A listener that takes the event over keeps the page's own selection off the clipboard; without that the
    // browser copies what is selected, here the word "selected".
    if (!event.defaultPrevented) page.clipboard.set("text/plain", "selected");
    return page.reports;
    void rest;
  });
  return { write: navigator.clipboard.write, writeText: navigator.clipboard.writeText };
}

/** An open sheet view; it closes when the test ends, so the next test starts from a page without the fallback. */
function openSheet() {
  const close = installSheetClipboardWriteFallback();
  undo.push(close);
  return close;
}

const item = (payload: Record<string, string>) => new ClipboardItem(payload);
const copied = (payload: Record<string, string>) => navigator.clipboard.write([item(payload)]);

function focusedButton() {
  const button = document.createElement("button");
  button.tabIndex = 0;
  button.textContent = "stay focused";
  document.body.append(button);
  button.focus();
  return button;
}

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  for (const restore of undo.reverse()) restore();
  undo = [];
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it("leaves a write the page is allowed alone", async () => {
  start({ answer: "allow" });
  openSheet();
  await expect(copied({ "text/plain": "abc" })).resolves.toBeUndefined();
  expect(page.asked).toBe(1);
  expect(page.commands).toEqual([]);
  expect(page.clipboard.size).toBe(0);
});

it("writes a denied copy the old way, as text and HTML, inside the user's action", async () => {
  start({ answer: "deny" });
  openSheet();
  await expect(
    copied({ "text/plain": "A1 text", "text/html": "<b>A1 text</b>" }),
  ).resolves.toBeUndefined();
  expect(page.asked).toBe(1);
  expect(page.commands).toEqual(["copy"]);
  expect([...page.clipboard]).toEqual([
    ["text/plain", "A1 text"],
    ["text/html", "<b>A1 text</b>"],
  ]);
});

it("counts the copy as written when the event carried the data, whatever the command answers", async () => {
  start({ answer: "deny", reports: false });
  openSheet();
  await expect(copied({ "text/plain": "abc" })).resolves.toBeUndefined();
  expect([...page.clipboard]).toEqual([["text/plain", "abc"]]);
});

it("writes a denied copy of a link (writeText) the old way", async () => {
  // The share dialog of the same page copies its link this way while the sheet is open.
  start({ answer: "deny" });
  openSheet();
  await expect(navigator.clipboard.writeText("https://example.invalid/s/abc")).resolves.toBeUndefined();
  expect(page.commands).toEqual(["copy"]);
  expect([...page.clipboard]).toEqual([["text/plain", "https://example.invalid/s/abc"]]);
});

it("hands a non-denial of writeText straight back to the page", async () => {
  start({ answer: "break" });
  openSheet();
  await expect(navigator.clipboard.writeText("x")).rejects.toThrow("Unsupported type");
  expect(page.commands).toEqual([]);
});

it("leaves a denial that carries no text to the page", async () => {
  start({ answer: "deny" });
  openSheet();
  await expect(copied({ "image/png": "not really an image" })).rejects.toThrow(
    "Write permission denied.",
  );
  expect(page.commands).toEqual([]);
});

it("does not try the old way outside the user's action", async () => {
  start({ answer: "deny", active: false });
  openSheet();
  await expect(copied({ "text/plain": "abc" })).rejects.toThrow("Write permission denied.");
  expect(page.commands).toEqual([]);
});

it("hands a failure that is not a denial straight back to the page", async () => {
  start({ answer: "break" });
  openSheet();
  await expect(copied({ "text/plain": "abc" })).rejects.toThrow("Unsupported type");
  expect(page.commands).toEqual([]);
});

it("gives the browser a field to copy from when it skips the event, and brings focus and selection back", async () => {
  start({ answer: "deny", delivery: "field" });
  const button = focusedButton();
  const paragraph = document.createElement("p");
  paragraph.textContent = "a selection to keep";
  document.body.append(paragraph);
  const kept = document.createRange();
  kept.setStart(paragraph.firstChild!, 2);
  kept.setEnd(paragraph.firstChild!, 11);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(kept);

  openSheet();
  await copied({ "text/plain": "abc" });

  expect(page.commands).toEqual(["copy", "copy"]);
  expect([...page.clipboard]).toEqual([["text/plain", "abc"]]);
  expect(document.querySelector("textarea")).toBeNull();
  expect(document.activeElement).toBe(button);
  expect(selection.rangeCount).toBe(1);
  expect(selection.toString()).toBe("selection");
});

it("returns the page's own failure when the old way cannot run either", async () => {
  start({ answer: "deny", delivery: "never" });
  focusedButton();
  openSheet();
  await expect(copied({ "text/plain": "abc" })).rejects.toThrow("Write permission denied.");
  expect(page.clipboard.size).toBe(0);
  expect(document.querySelector("textarea")).toBeNull();
});

it("puts the page's own clipboard methods back once the last sheet view closes", () => {
  const { write, writeText } = start();
  const close = openSheet();
  expect(navigator.clipboard.write).not.toBe(write);
  expect(navigator.clipboard.writeText).not.toBe(writeText);
  close();
  expect(navigator.clipboard.write).toBe(write);
  expect(navigator.clipboard.writeText).toBe(writeText);
  expect(Object.getOwnPropertyDescriptor(navigator.clipboard, "write")).toBeUndefined();
  expect(Object.getOwnPropertyDescriptor(navigator.clipboard, "writeText")).toBeUndefined();
});

it("keeps whatever property another tool put on the page's clipboard", () => {
  start({ own: true });
  const before = Object.getOwnPropertyDescriptor(navigator.clipboard, "write");
  installSheetClipboardWriteFallback()();
  expect(Object.getOwnPropertyDescriptor(navigator.clipboard, "write")).toEqual(before);
});

it("stays while any sheet view is open, whichever closes first", async () => {
  start({ answer: "deny" });
  const first = openSheet();
  const second = openSheet();
  first();
  first(); // closing twice changes nothing
  await expect(copied({ "text/plain": "abc" })).resolves.toBeUndefined();
  second();
  await expect(copied({ "text/plain": "abc" })).rejects.toThrow("Write permission denied.");
});

it("follows the format of a component that shows a sheet only sometimes", async () => {
  // The read-only preview is one component for several formats: the fallback belongs to its sheet branch only.
  start({ answer: "deny" });
  function Preview({ format }: { format: string }) {
    useSheetClipboardWriteFallback(format === "spreadsheet");
    return null;
  }
  let root!: Root;
  await act(async () => {
    root = createRoot(document.createElement("div"));
    root.render(createElement(Preview, { format: "rich_text" }));
  });
  await expect(copied({ "text/plain": "abc" })).rejects.toThrow("Write permission denied.");
  await act(async () => root.render(createElement(Preview, { format: "spreadsheet" })));
  await copied({ "text/plain": "abc" });
  await act(async () => root.render(createElement(Preview, { format: "markdown" })));
  await expect(copied({ "text/plain": "abc" })).rejects.toThrow("Write permission denied.");
  await act(async () => root.unmount());
});

it("is there for exactly as long as the sheet view is mounted", async () => {
  start({ answer: "deny" });
  function Sheet() {
    useSheetClipboardWriteFallback();
    return null;
  }
  let root!: Root;
  await act(async () => {
    root = createRoot(document.createElement("div"));
    root.render(createElement(Sheet));
  });
  await expect(copied({ "text/plain": "abc" })).resolves.toBeUndefined();
  await act(async () => root.unmount());
  await expect(copied({ "text/plain": "abc" })).rejects.toThrow("Write permission denied.");
});

it("keeps the page's clipboard to itself while a sheet is open and denied", async () => {
  // Share-link and similar copy buttons on a sheet page call writeText too; here the fallback is theirs as well.
  start({ answer: "deny" });
  const { writeText } = { writeText: navigator.clipboard.writeText };
  openSheet();
  await expect(navigator.clipboard.writeText("link")).resolves.toBeUndefined();
  expect([...page.clipboard]).toEqual([["text/plain", "link"]]);
  await navigator.clipboard.writeText("second");
  expect(navigator.clipboard.writeText).not.toBe(writeText);
});

it("hands the denial back when the browser has no copy command", async () => {
  start({ answer: "deny", copyCommand: false });
  openSheet();
  await expect(copied({ "text/plain": "abc" })).rejects.toThrow("Write permission denied.");
  expect(page.clipboard.size).toBe(0);
});

it("tries the old way when the browser does not report the user's action", async () => {
  start({ answer: "deny", activationKnown: false });
  openSheet();
  await copied({ "text/plain": "abc" });
  expect([...page.clipboard]).toEqual([["text/plain", "abc"]]);
});

it("reads the text through the Blob the browser answers with", async () => {
  start({ answer: "deny" });
  openSheet();
  await copied({ "text/plain": "from a blob", "text/html": "<i>from a blob</i>" });
  expect([...page.clipboard]).toEqual([
    ["text/plain", "from a blob"],
    ["text/html", "<i>from a blob</i>"],
  ]);
});

it("keeps the page's selection off the clipboard when it takes the copy over", async () => {
  start({ answer: "deny" });
  const paragraph = document.createElement("p");
  paragraph.textContent = "selected";
  document.body.append(paragraph);
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  const selection = document.getSelection()!;
  selection.addRange(range);
  openSheet();
  await copied({ "text/plain": "abc" });
  expect(page.clipboard.get("text/plain")).toBe("abc");
});

it("changes nothing in a browser without the Clipboard API", () => {
  define(navigator, "clipboard", undefined);
  expect(() => openSheet()()).not.toThrow();
  expect(navigator.clipboard).toBeUndefined();
});
