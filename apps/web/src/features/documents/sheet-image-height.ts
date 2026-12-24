import { useLayoutEffect } from "react";
import type { SpreadsheetEditorHandle, SpreadsheetWorkbook } from "@smartdoca/sheet";

type Book = ReturnType<NonNullable<SpreadsheetWorkbook["getWorkbook"]>>;
type Sheet = ReturnType<Book["getSheets"]>[number];
type Height = { row: number; autoHeight: number };

const AUTO_HEIGHT = "sheet.mutation.set-worksheet-row-auto-height";
const MAX_IMAGE_HEIGHT = 120;
const IMAGE_PADDING = 2; // Univer reserves one pixel on each edge of a single-image cell.

export function imageRowHeight(sheet: Sheet, row: number, measured: number) {
  const config = sheet.getConfig();
  if (config.rowData[row]?.ia === 0) return measured;
  const cells = sheet.getCellMatrix().getRow(row);
  if (!cells) return measured;

  let height = 0;
  for (const key in cells) {
    const column = Number(key);
    const doc = cells[column]?.p;
    if (!doc?.body?.customBlocks?.length) continue;
    for (const block of doc.body.customBlocks) {
      const drawing = doc.drawings?.[block.blockId];
      if (
        doc.body.dataStream[block.startIndex] !== "\b" ||
        drawing?.layoutType !== 0 ||
        !("imageSourceType" in drawing) ||
        drawing.imageSourceType !== "UUID"
      ) continue;
      const size = drawing.docTransform?.size;
      if (!size?.width || !size.height || size.width <= 0 || size.height <= 0) continue;

      // A lone image is fitted to the *old* cell before native measurement.
      // Its ratio survives that fit. Mixed text and images keep native layout.
      const required = doc.body.dataStream === "\b\r\n"
        ? (sheet.getColumnWidth(column) - IMAGE_PADDING) * size.height / size.width + IMAGE_PADDING
        : sheet.getCellHeight(row, column);
      if (Number.isFinite(required)) height = Math.max(height, Math.ceil(required));
      break;
    }
  }
  if (!height) return measured;

  // Limit only the image contribution. A neighbouring wrapped paragraph may
  // independently need more space than the image cap.
  let result = Math.max(config.defaultRowHeight, Math.min(MAX_IMAGE_HEIGHT, height));
  if (measured <= MAX_IMAGE_HEIGHT) return Math.max(measured, result);
  for (const key in cells) {
    const column = Number(key);
    if (!cells[column]?.p?.body?.customBlocks?.length)
      result = Math.max(result, sheet.getCellHeight(row, column));
  }
  return result;
}

export function attachSheetImageHeight(handle: SpreadsheetEditorHandle) {
  const api = handle.getRuntime()?.univerAPI;
  const book = api?.getActiveWorkbook()?.getWorkbook?.();
  if (!api || !book) return;
  const unitId = book.getUnitId();

  // Sheet excludes this derived cache (ah) from shared content and undo.
  // Apply the same bounds when the engine remeasures after edits and resizes.
  const measure = api.addEvent("BeforeCommandExecute", ({ id, params }) => {
    if (id !== AUTO_HEIGHT || params?.unitId !== unitId) return;
    const sheet = book.getSheetBySheetId(String(params.subUnitId));
    if (!sheet) return;
    for (const item of params.rowsAutoHeightInfo as Height[])
      item.autoHeight = imageRowHeight(sheet, item.row, item.autoHeight);
  });

  // Native measurement emits nothing when the fitted picture exactly matches
  // the previous row height. Seed those rows on projection and cell commits.
  const grow = (sheet: Sheet, rows: string[]) => {
    const rowsAutoHeightInfo: Height[] = [];
    for (const key of rows) {
      const row = Number(key);
      const current = sheet.getRowHeight(row);
      const autoHeight = imageRowHeight(sheet, row, current);
      if (autoHeight > current) rowsAutoHeightInfo.push({ row, autoHeight });
    }
    if (rowsAutoHeightInfo.length) {
      void api.executeCommand(AUTO_HEIGHT, {
        unitId, subUnitId: sheet.getSheetId(), rowsAutoHeightInfo,
      }).catch(error => console.warn("Could not measure spreadsheet images", error));
    }
  };
  const active = () => {
    const sheet = book.getActiveSheet();
    grow(sheet, Object.keys(sheet.getCellMatrix().getMatrix()));
  };
  const changed = api.addEvent("CommandExecuted", ({ id, params }) => {
    if (id !== "sheet.mutation.set-range-values" || params?.unitId !== unitId) return;
    const sheet = book.getSheetBySheetId(String(params.subUnitId));
    if (sheet) grow(sheet, Object.keys(params.cellValue ?? {}));
  });
  const switched = api.addEvent("ActiveSheetChanged", active);
  active();
  return () => {
    measure.dispose();
    changed.dispose();
    switched.dispose();
  };
}

export function useSheetImageHeight(handle: SpreadsheetEditorHandle | null) {
  useLayoutEffect(() => handle ? attachSheetImageHeight(handle) : undefined, [handle]);
}
