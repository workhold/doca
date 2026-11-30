// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import {
  openingDocumentMode,
  useDocumentModeState,
  type DocumentMode,
} from "../apps/web/src/features/documents/document-mode.js";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

it("opens a spreadsheet on a touch screen in view mode, and every other document in edit mode", () => {
  for (const format of ["rich_text", "presentation", "markdown", "canvas", undefined]) {
    expect(openingDocumentMode(format, true)).toBe("edit");
    expect(openingDocumentMode(format, false)).toBe("edit");
  }
  expect(openingDocumentMode("spreadsheet", true)).toBe("read");
  expect(openingDocumentMode("spreadsheet", false)).toBe("edit");
});

it("starts a document in its opening mode, keeps the reader's own choice, and opens the next document afresh", () => {
  let mode!: ReturnType<typeof useDocumentModeState>;
  function Reader({ id, permitted, opening }: { id: string; permitted: boolean; opening: DocumentMode }) {
    mode = useDocumentModeState(id, permitted, opening);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = (id: string, permitted = true, opening: DocumentMode = "read") =>
    act(() => root.render(createElement(Reader, { id, permitted, opening })));
  try {
    render("sheet-a");
    expect(mode.mode).toBe("read");
    expect(mode.readOnly).toBe(true);
    expect(mode.canEdit).toBe(true);
    act(() => mode.change("edit"));
    expect(mode.mode).toBe("edit");
    expect(mode.readOnly).toBe(false);
    // The choice belongs to the document it was made for.
    render("sheet-b");
    expect(mode.mode).toBe("read");
    // A reader keeps reading whatever the opening mode says.
    render("sheet-b", false, "edit");
    expect(mode.canEdit).toBe(false);
    expect(mode.mode).toBe("read");
    render("sheet-b", true, "edit");
    expect(mode.mode).toBe("edit");
  } finally {
    act(() => root.unmount());
  }
});
