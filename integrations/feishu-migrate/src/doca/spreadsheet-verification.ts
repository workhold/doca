import { createHash, randomUUID } from "node:crypto";
import { projectExlsxWorkbook, type WorkbookSnapshot } from "@smartdoca/sheet/model";
import { createExlsxBaseline } from "@smartdoca/sheet/yjs";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

/** Compare user content by coordinate, ignoring regenerated workbook/sheet IDs. */
export function spreadsheetContentDigest(content: unknown): string {
  const workbook = record(content);
  const sheets = record(workbook.sheets);
  const order = workbook.sheetOrder;
  if (!Array.isArray(order) || !order.length || new Set(order).size !== order.length ||
      Object.keys(sheets).length !== order.length)
    throw new Error("工作簿缺少完整的工作表顺序");

  const hash = createHash("sha256");
  const write = (value: unknown) => hash.update(JSON.stringify(value)).update("\n");
  for (const id of order) {
    const sheet = record(sheets[id]);
    if (typeof sheet.name !== "string") throw new Error("工作表缺少名称");
    write(["sheet", sheet.name]);
    for (const [row, rowData] of Object.entries(record(sheet.cellData))) {
      for (const [column, value] of Object.entries(record(rowData))) {
        const cell = record(value);
        if (cell.v != null || cell.f != null || cell.p != null) {
          // The workbook can regenerate a cached value when projecting a formula.
          write([row, column, cell.f == null ? cell.v ?? null : null,
            cell.f ?? null, cell.f == null ? cell.t ?? null : null,
            record(record(cell.p).body).dataStream ?? null]);
        }
      }
    }
    const merges = Array.isArray(sheet.mergeData) ? sheet.mergeData : [];
    write(merges.map((value) => {
      const merge = record(value);
      return JSON.stringify([merge.startRow, merge.endRow, merge.startColumn, merge.endColumn]);
    }).sort());
  }
  return hash.digest("hex");
}

/** Apply the same formula/reference normalization as the host before comparing. */
export async function expectedSpreadsheetDigest(content: unknown): Promise<string> {
  const baseline = await createExlsxBaseline(content as WorkbookSnapshot, randomUUID());
  return spreadsheetContentDigest(await projectExlsxWorkbook(baseline));
}
