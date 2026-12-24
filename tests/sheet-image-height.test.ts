import { expect, it, vi } from "vitest";
import type { SpreadsheetEditorHandle } from "@smartdoca/sheet";
import { attachSheetImageHeight, imageRowHeight } from "@web/features/documents/sheet-image-height.js";

type Sheet = Parameters<typeof imageRowHeight>[0];

function picture(width: number, height: number, stream = "\b\r\n") {
  return { p: {
    body: { dataStream: stream, customBlocks: [{ startIndex: 0, blockId: "id" }] },
    drawings: { id: { layoutType: 0, imageSourceType: "UUID", docTransform: { size: { width, height } } } },
  } };
}

function worksheet(cells: Record<number, unknown>, fixed = false) {
  return {
    getConfig: () => ({ defaultRowHeight: 21.78, rowData: fixed ? { 0: { ia: 0 } } : {} }),
    getCellMatrix: () => ({ getRow: () => cells, getMatrix: () => ({ 0: cells }) }),
    getSheetId: () => "sheet",
    getRowHeight: () => 21.78,
    getColumnWidth: () => 87.12,
    getCellHeight: (row: number, column: number) => column === 2 ? 188 : 62,
  } as unknown as Sheet;
}

it("fits a single picture by aspect ratio and bounds only image growth", () => {
  const measure = (cell: unknown) => imageRowHeight(worksheet({ 0: cell }), 0, 21.78);
  expect(measure(picture(42, 21))).toBe(45);
  expect(measure(picture(7, 21))).toBe(120);
  expect(measure(picture(80, 4))).toBe(21.78);
  expect(measure(picture(42, 21, "\b caption\r\n"))).toBe(62);
  const cells = { 0: picture(42, 21), 1: picture(7, 21) };
  expect(imageRowHeight(worksheet(cells), 0, 124)).toBe(120);
  expect(imageRowHeight(worksheet({ ...cells, 2: { v: "wrapped text" } }), 0, 188)).toBe(188);
});

it("leaves fixed sizes, detached drawings and cells without images alone", () => {
  const fixed = worksheet({ 0: picture(7, 21) }, true);
  expect(imageRowHeight(fixed, 0, 160)).toBe(160);
  expect(imageRowHeight(fixed, 0, 25)).toBe(25);
  for (const cell of [picture(0, 1), picture(1, 1, "x\r\n"), { v: "text" }, { p: { body: {} } }])
    expect(imageRowHeight(worksheet({ 0: cell }), 0, 150)).toBe(150);
});

it("uses only derived measurements on open, edits, sheet changes and remeasurement", () => {
  const sheet = worksheet({ 0: picture(7, 21) });
  const book = { getUnitId: () => "book", getActiveSheet: () => sheet, getSheetBySheetId: () => sheet };
  const listeners = new Map<string, (event: unknown) => void>();
  const api = {
    getActiveWorkbook: () => ({ getWorkbook: () => book }),
    executeCommand: vi.fn(async () => true),
    addEvent(name: string, listener: (event: unknown) => void) {
      listeners.set(name, listener);
      return { dispose: () => listeners.delete(name) };
    },
  };
  const dispose = attachSheetImageHeight({
    getRuntime: () => ({ univerAPI: api }),
  } as unknown as SpreadsheetEditorHandle);
  const id = "sheet.mutation.set-worksheet-row-auto-height";
  const params = { unitId: "book", subUnitId: "sheet", rowsAutoHeightInfo: [{ row: 0, autoHeight: 23 }] };
  listeners.get("BeforeCommandExecute")!({ id, params });
  expect(params.rowsAutoHeightInfo[0]?.autoHeight).toBe(120);
  listeners.get("CommandExecuted")!({ id, params });
  expect(api.executeCommand).toHaveBeenCalledTimes(1);
  listeners.get("CommandExecuted")!({
    id: "sheet.mutation.set-range-values", params: { ...params, cellValue: { 0: { 0: picture(7, 21) } } },
  });
  listeners.get("ActiveSheetChanged")!({});
  expect(api.executeCommand.mock.calls).toEqual([[id, params], [id, params], [id, params]]);
  dispose?.();
  expect(listeners.size).toBe(0);
});
