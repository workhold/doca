// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { SpreadsheetCellEditEvent, SpreadsheetEditorHandle } from "@smartdoca/sheet";
import type { DocumentMode } from "@web/features/documents/document-mode.js";
import {
  quickEditAfter,
  quickEditReturns,
  useSheetQuickEdit,
  type QuickEdit,
} from "../apps/web/src/features/documents/sheet-quick-edit.js";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it("opens a quick edit on its start event and closes it only on its end event", () => {
  expect(quickEditAfter("starting", "start")).toBe("editing");
  expect(quickEditAfter("editing", "start")).toBe("editing");
  expect(quickEditAfter("editing", "end")).toBe("reading");
  expect(quickEditAfter("starting", "end")).toBe("reading");
});

it("gives up a quick edit whose start brought no editor", () => {
  expect(quickEditAfter("starting", "abandoned")).toBe("reading");
  // A start that settles after the editor is already open changes nothing.
  expect(quickEditAfter("editing", "abandoned")).toBe("editing");
});

it("ignores cell-edit events while nothing is being opened or edited", () => {
  for (const event of ["start", "end", "abandoned"] as const)
    expect(quickEditAfter("reading", event)).toBe("reading");
});

it("returns to reading only while the document still sits in the mode the quick edit chose", () => {
  expect(quickEditReturns("edit", "edit")).toBe(true);
  expect(quickEditReturns("edit", "clean")).toBe(false);
  expect(quickEditReturns("edit", "read")).toBe(false);
  expect(quickEditReturns("edit", undefined)).toBe(false);
});

function runtime(listeners: Set<(event: SpreadsheetCellEditEvent) => void>, opens = true) {
  const executeCommand = vi.fn(async () => opens);
  const handle = {
    getRuntime: () => ({
      univerAPI: {
        getActiveWorkbook: () => ({ getWorkbook: () => ({ getUnitId: () => "book" }) }),
        executeCommand,
      },
    }),
    onCellEditChange: (listener: (event: SpreadsheetCellEditEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as SpreadsheetEditorHandle;
  return { executeCommand, handle };
}

/** Renders the hook with `mode` in charge, like the spreadsheet page does. */
function fixture(mode: DocumentMode | undefined, opens = true) {
  const listeners = new Set<(event: SpreadsheetCellEditEvent) => void>();
  const { handle, executeCommand } = runtime(listeners, opens);
  let render!: (next: DocumentMode | undefined) => void;
  let quickEdit!: () => void;
  function Sheet({ mode }: { mode: DocumentMode | undefined }) {
    quickEdit = useSheetQuickEdit(handle, mode, setMode);
    return null;
  }
  // The change feeds back, as the page's own mode state would.
  const setMode = vi.fn((next: DocumentMode) => render(next));
  const root = createRoot(document.createElement("div"));
  render = (next) => act(() => root.render(createElement(Sheet, { mode: next })));
  render(mode);
  const open = () => act(() => quickEdit());
  const emit = (phase: SpreadsheetCellEditEvent["phase"]) =>
    act(() => listeners.forEach((listener) => listener({ phase, selection: null })));
  return { setMode, render, open, emit, executeCommand };
}

it("opens the cell the way the engine opens it for a double click, and returns to reading when it ends", () => {
  const f = fixture("read");
  f.open();
  expect(f.setMode).toHaveBeenCalledWith("edit");
  expect(f.executeCommand).toHaveBeenCalledWith("sheet.operation.set-cell-edit-visible", {
    visible: true,
    eventType: 3,
    unitId: "book",
  });
  f.render("edit");
  f.emit("end");
  expect(f.setMode).toHaveBeenCalledWith("read");
});

it("keeps a mode the reader picked by hand while the quick edit was open", () => {
  const f = fixture("read");
  f.open();
  f.render("clean"); // the reader chose clean editing meanwhile
  f.emit("end");
  expect(f.setMode).toHaveBeenCalledTimes(1); // only the opening "edit", no forced "read"
});

it("returns to reading when the engine refuses to open the cell", async () => {
  const f = fixture("read", false);
  f.open();
  expect(f.setMode).toHaveBeenCalledWith("edit");
  // The refused start reports through its own promise, not through an edit event.
  await act(async () => {
    await Promise.resolve();
  });
  expect(f.setMode).toHaveBeenCalledWith("read");
  expect(f.setMode).toHaveBeenCalledTimes(2);
});

it("reaches the engine only through a workbook that can answer, and starts over for a new editor", () => {
  const listeners = new Set<(event: SpreadsheetCellEditEvent) => void>();
  const { executeCommand } = runtime(listeners);
  const noUnit = {
    getRuntime: () => ({
      univerAPI: { getActiveWorkbook: () => ({ getWorkbook: () => undefined }), executeCommand },
    }),
    onCellEditChange: (l: (e: SpreadsheetCellEditEvent) => void) => (listeners.add(l), () => listeners.delete(l)),
  } as unknown as SpreadsheetEditorHandle;
  const root = createRoot(document.createElement("div"));
  let run!: () => void;
  function Sheet() {
    run = useSheetQuickEdit(noUnit, "read", () => {});
    return null;
  }
  act(() => root.render(createElement(Sheet)));
  act(() => run());
  expect(executeCommand).not.toHaveBeenCalled();
  act(() => root.unmount());
});
