import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { xlsxToSnapshot } from "@smartdoca/sheet/xlsx";
import { appendHistorySheet, decodeXmlText, parseSheetComments } from "./sheet-comments.js";
import { MigrationInterruption } from "../jobs/state.js";
import { CONFIG } from "../config.js";

const SHARED_STRINGS = "xl/sharedStrings.xml";

const encode = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Feishu writes <si><t></t><r>..</r></si>; ExcelJS cannot parse it. */
export function normalizeSharedStrings(xml: string): string {
  return xml.replace(/<si>([\s\S]*?)<\/si>/g, (whole, inner: string) => {
    const runs = [...inner.matchAll(/<r>([\s\S]*?)<\/r>/g)];
    if (runs.length === 0) return whole;
    const text = runs
      .map((run) =>
        decodeXmlText(
          [...(run[1] ?? "").matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)]
            .map((match) => match[1] ?? "")
            .join(""),
        ),
      )
      .join("");
    return `<si><t xml:space="preserve">${encode(text)}</t></si>`;
  });
}

export function normalizeFeishuXlsx(input: Uint8Array): Uint8Array {
  const files = unzipSync(input);
  const shared = files[SHARED_STRINGS];
  if (!shared) return input;
  const xml = strFromU8(shared);
  const next = normalizeSharedStrings(xml);
  if (next === xml) return input;
  files[SHARED_STRINGS] = strToU8(next);
  return zipSync(files);
}

export async function sheetBytesToSnapshot(
  bytes: Uint8Array,
  sheetTitle?: string,
): Promise<{
  snapshot: unknown;
  warnings: Awaited<ReturnType<typeof xlsxToSnapshot>>["warnings"];
  commentCount: number;
}> {
  // Comments are read from the raw export; shared-string normalization does
  // not touch xl/threadedComments or xl/comments*.xml.
  const comments = parseSheetComments(bytes, sheetTitle);
  const normalized = normalizeFeishuXlsx(bytes);
  const result = await xlsxToSnapshot(normalized, crypto.randomUUID(), {
    limits: {
      maxFileBytes: 512 * 1024 * 1024,
      maxExpandedBytes: 1024 * 1024 * 1024,
      maxSheets: 100,
      maxRows: 1_048_576,
      maxColumns: 16_384,
      maxMergedCells: 1_000_000,
      maxAxisEntries: 4_000_000,
      maxCells: 1_000_000,
      maxZipEntries: 10_000,
      maxEstimatedMemoryBytes: CONFIG.xlsxMaxEstimatedMemoryBytes,
    },
  });
  const workbook = result.snapshot;
  const warnings = result.warnings.filter((warning) =>
    sheetTitle === undefined || !warning.sheet || warning.sheet === sheetTitle,
  );
  // Approximate styles and readable error values are allowed by the converter.
  // A fabricated empty workbook or discarded cell values cannot be migrated.
  if (warnings.some((warning) => warning.code === "EMPTY_WORKBOOK" ||
    (warning.code === "VALUE_FALLBACK" && warning.feature === "cell-value")))
    throw new MigrationInterruption("XLSX_CONTENT_INCOMPLETE", "飞书 XLSX 缺少工作表或含无法读取的单元格值");
  if (sheetTitle !== undefined) {
    const matches = workbook.sheetOrder.filter((id) => workbook.sheets[id]?.name === sheetTitle);
    const id = matches[0];
    if (matches.length !== 1 || !id)
      throw new MigrationInterruption("EMBEDDED_SHEET_SCOPE", "XLSX 中无法唯一匹配飞书指定的工作表");
    // Workbook-wide resources can contain data from sheets outside the scope.
    delete workbook.resources;
    workbook.sheetOrder = [id];
    workbook.sheets = { [id]: workbook.sheets[id]! };
  }
  const snapshot = comments.present
    ? appendHistorySheet(workbook, comments.records)
    : workbook;
  return { snapshot, warnings, commentCount: comments.records.length };
}
