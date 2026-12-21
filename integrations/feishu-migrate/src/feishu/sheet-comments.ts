import { posix } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { formatLocalTime } from "../convert/time.js";

export interface SheetCommentRecord {
  /** Cell reference from the xlsx comment anchor, e.g. A1. */
  cell: string;
  sheet?: string;
  author: string;
  content: string;
  resolved: boolean;
  time?: string;
}

export interface SheetCommentsParseResult {
  /** True when the workbook contains a comments part at all. */
  present: boolean;
  records: SheetCommentRecord[];
}

const MAX_COMMENT_CHARS = 20_000;

const XML_ENTITIES: Record<string, string> = {
  lt: "<", gt: ">", quot: '"', apos: "'", amp: "&",
};

export function decodeXmlText(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#[0-9]+|lt|gt|quot|apos|amp);/gi, (entity, key: string) => {
    if (!key.startsWith("#")) return XML_ENTITIES[key] ?? entity;
    const hex = key[1]?.toLowerCase() === "x";
    const code = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code === 9 || code === 10 || code === 13 ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd) ||
      (code >= 0x10000 && code <= 0x10ffff)
      ? String.fromCodePoint(code)
      : entity;
  });
}

function attrsOf(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of raw.matchAll(
    /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
  )) {
    const key = (match[1] ?? "").toLowerCase();
    if (key) attrs[key] = decodeXmlText(match[2] ?? match[3] ?? "");
  }
  return attrs;
}

/** Threaded comments put text in <t> runs; legacy comments use <text><t>. */
function textOf(inner: string): string {
  const runs = [...inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(
    (match) => match[1] ?? "",
  );
  const raw = runs.length > 0 ? runs.join("") : inner.replace(/<[^>]*>/g, " ");
  return decodeXmlText(raw).replace(/\s+/g, " ").trim().slice(0, MAX_COMMENT_CHARS);
}

function personsOf(files: Record<string, Uint8Array>): Map<string, string> {
  const persons = new Map<string, string>();
  const entry =
    files["xl/persons/person.xml"] ??
    Object.entries(files).find(([name]) => /persons\/person\d*\.xml$/.test(name))
      ?.[1];
  if (!entry) return persons;
  for (const match of strFromU8(entry).matchAll(/<person\b([^>]*)\/?>/g)) {
    const attrs = attrsOf(match[1] ?? "");
    if (attrs.id && attrs.displayname) persons.set(attrs.id, attrs.displayname);
  }
  return persons;
}

function threadedRecords(
  xml: string,
  persons: Map<string, string>,
): SheetCommentRecord[] {
  const records: SheetCommentRecord[] = [];
  for (const match of xml.matchAll(
    /<threadedComment\b([^>]*)>([\s\S]*?)<\/threadedComment>/g,
  )) {
    const attrs = attrsOf(match[1] ?? "");
    const content = textOf(match[2] ?? "");
    if (!attrs.ref && !content) continue;
    records.push({
      cell: attrs.ref ?? "",
      author: persons.get(attrs.personid ?? "") ?? "未知用户",
      content: content || "（空）",
      resolved: attrs.done === "1" || attrs.done === "true",
      ...(attrs.dt ? { time: attrs.dt } : {}),
    });
  }
  return records;
}

function legacyRecords(xml: string): SheetCommentRecord[] {
  const authors = [...xml.matchAll(/<author>([\s\S]*?)<\/author>/g)].map(
    (match) => decodeXmlText(match[1] ?? "").trim(),
  );
  const records: SheetCommentRecord[] = [];
  for (const match of xml.matchAll(
    /<comment\b([^>]*)>([\s\S]*?)<\/comment>/g,
  )) {
    const attrs = attrsOf(match[1] ?? "");
    const content = textOf(match[2] ?? "");
    if (!attrs.ref && !content) continue;
    const authorId = Number(attrs.authorid ?? "");
    records.push({
      cell: attrs.ref ?? "",
      author: authors[authorId] || "未知用户",
      content: content || "（空）",
      resolved: false,
    });
  }
  return records;
}

function commentXmlPaths(name: string): "threaded" | "legacy" | undefined {
  if (/^xl\/threadedComments\/[^/]+\.xml$/.test(name)) return "threaded";
  if (/^xl\/comments\d*\.xml$/.test(name)) return "legacy";
  return undefined;
}

function relationships(files: Record<string, Uint8Array>, part: string) {
  const path = posix.join(posix.dirname(part), "_rels", `${posix.basename(part)}.rels`);
  const data = files[path];
  return [...(data ? strFromU8(data) : "").matchAll(/<Relationship\b([^>]*)>/g)]
    .map((match) => attrsOf(match[1] ?? ""))
    .flatMap(({ id, target, targetmode }) => {
      if (!id || !target || targetmode?.toLowerCase() === "external") return [];
      return [{ id, part: target.startsWith("/")
        ? posix.normalize(target.slice(1))
        : posix.join(posix.dirname(part), target) }];
    });
}

function commentOwners(files: Record<string, Uint8Array>): Map<string, string> {
  const part = "xl/workbook.xml";
  const workbook = files[part];
  const sheets = new Map(relationships(files, part).map(({ id, part }) => [id, part]));
  const owners = new Map<string, string>();
  for (const match of (workbook ? strFromU8(workbook) : "").matchAll(/<sheet\b([^>]*)>/g)) {
    const attrs = attrsOf(match[1] ?? "");
    const sheet = sheets.get(attrs["r:id"] ?? "");
    if (!attrs.name || !sheet) continue;
    for (const { part } of relationships(files, sheet)) {
      if (commentXmlPaths(part)) owners.set(part, attrs.name);
    }
  }
  return owners;
}

/** Scopes each XLSX comment part using workbook and worksheet relationships. */
export function parseSheetComments(
  bytes: Uint8Array,
  sheetTitle?: string,
): SheetCommentsParseResult {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    return { present: false, records: [] };
  }
  const persons = personsOf(files);
  const owners = commentOwners(files);
  const seen = new Set<string>();
  const records: SheetCommentRecord[] = [];
  let present = false;
  for (const [path, content] of Object.entries(files)) {
    const kind = commentXmlPaths(path);
    const sheet = owners.get(path);
    if (!kind || (sheetTitle !== undefined && sheetTitle !== sheet)) continue;
    present = true;
    const xml = strFromU8(content);
    const comments = kind === "threaded" ? threadedRecords(xml, persons) : legacyRecords(xml);
    for (const record of comments) {
      const key = JSON.stringify([sheet ?? path, record.cell, record.author, record.content]);
      if (seen.has(key)) continue;
      seen.add(key);
      records.push({ ...record, ...(sheet ? { sheet } : {}) });
    }
  }
  return { present, records };
}

export const HISTORY_SHEET_NAME = "历史评论";
export const HISTORY_COLUMNS = [
  "序号",
  "单元格",
  "作者",
  "内容",
  "状态",
  "时间",
  "工作表",
] as const;

interface CellValue {
  v: string;
  t: number;
}

function cell(text: string): CellValue {
  return { v: text, t: 1 };
}

/** Appends the "历史评论" sheet, or a placeholder row when parsing failed. */
export function appendHistorySheet(
  snapshot: unknown,
  records: readonly SheetCommentRecord[],
): unknown {
  if (!snapshot || typeof snapshot !== "object") return snapshot;
  const workbook = snapshot as {
    sheetOrder?: unknown;
    sheets?: unknown;
  };
  if (!Array.isArray(workbook.sheetOrder) || !workbook.sheets) return snapshot;
  const sheets = workbook.sheets as Record<string, unknown>;

  const rows: string[][] = [];
  if (records.length === 0) {
    rows.push([
      "-",
      "-",
      "-",
      "未能在导出的 xlsx 中解析出表格批注，请查看原表。",
      "-",
      "-",
      "-",
    ]);
  } else {
    records.forEach((record, index) => {
      rows.push([
        String(index + 1),
        record.cell || "-",
        record.author,
        record.content,
        record.resolved ? "已解决" : "未解决",
        record.time ? formatLocalTime(record.time) : "-",
        record.sheet ?? "-",
      ]);
    });
  }

  const cellData: Record<string, Record<string, CellValue>> = {};
  [HISTORY_COLUMNS as readonly string[], ...rows].forEach((row, rowIndex) => {
    cellData[String(rowIndex)] = Object.fromEntries(
      row.map((value, columnIndex) => [
        String(columnIndex),
        cell(String(value)),
      ]),
    );
  });

  const titles = new Set(Object.values(sheets).map((sheet) => (sheet as { name?: string }).name));
  let title = HISTORY_SHEET_NAME;
  for (let suffix = 2; titles.has(title); suffix += 1)
    title = `${HISTORY_SHEET_NAME} (${suffix})`;
  const sheetId = `sheet-${crypto.randomUUID()}`;
  sheets[sheetId] = {
    id: sheetId,
    name: title,
    rowCount: Math.max(200, rows.length + 1),
    columnCount: HISTORY_COLUMNS.length,
    cellData,
    rowData: {},
    columnData: {},
    mergeData: [],
    defaultRowHeight: 20,
    hidden: 0,
    freeze: { xSplit: 0, ySplit: 0, startRow: 0, startColumn: 0 },
  };
  workbook.sheetOrder.push(sheetId);
  return snapshot;
}
