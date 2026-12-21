import { inlineLinkNode } from "./inline.js";
import type { EditorDocument, EditorNode } from "../types.js";

export const EMBEDDED_SHEET_MARKER = "feishu-sheet:";

export interface SheetMergeRange {
  startRowIndex: number;
  endRowIndex: number;
  startColumnIndex: number;
  endColumnIndex: number;
}

export interface EmbeddedSheetReference {
  /** Placeholder URL written by the block converter. */
  marker: string;
  token: string;
}

export interface EmbeddedSheetLink {
  url: string;
  text: string;
}

const markerPattern = /^feishu-sheet:([A-Za-z0-9_-]{1,200})$/;

export function embeddedSheetMarker(token: string): string {
  return `${EMBEDDED_SHEET_MARKER}${token}`;
}

function walk(
  content: unknown,
  visit: (node: Record<string, unknown>) => void,
): void {
  if (Array.isArray(content)) {
    for (const child of content) walk(child, visit);
    return;
  }
  if (!content || typeof content !== "object") return;
  const node = content as Record<string, unknown>;
  visit(node);
  if (Array.isArray(node.children)) walk(node.children, visit);
}

/**
 * Finds `feishu-sheet:<token>` link nodes left by the block converter.
 * The marker stays in the document so the worker can replace it after the
 * spreadsheet resource exists.
 */
export function embeddedSheetReferences(
  content: unknown,
): EmbeddedSheetReference[] {
  const refs: EmbeddedSheetReference[] = [];
  const seen = new Set<string>();
  walk(content, (node) => {
    if (typeof node.url !== "string") return;
    const match = markerPattern.exec(node.url);
    if (!match?.[1] || seen.has(match[1])) return;
    seen.add(match[1]);
    refs.push({ marker: node.url, token: match[1] });
  });
  return refs;
}

/**
 * Replaces embedded-sheet placeholder links. Successful exports become inline
 * links to the new Doca spreadsheet; failures keep readable placeholder text.
 * `link` is inline in the editor, so the marker lives inside a paragraph.
 */
export function replaceEmbeddedSheetLinks(
  content: unknown,
  links: ReadonlyMap<string, EmbeddedSheetLink>,
  failedMarkers: ReadonlySet<string> = new Set(),
): unknown {
  if (links.size === 0 && failedMarkers.size === 0) return content;
  const visit = (value: unknown, inline: boolean): unknown => {
    if (Array.isArray(value))
      return value.map((child) => visit(child, inline));
    if (!value || typeof value !== "object") return value;
    const node = value as Record<string, unknown>;
    if (typeof node.url === "string") {
      const link = links.get(node.url);
      if (link) {
        const replacement = inlineLinkNode(link.url, link.text);
        return inline
          ? replacement
          : {
              id: crypto.randomUUID(),
              type: "paragraph",
              children: [replacement],
            } satisfies EditorNode;
      }
      if (failedMarkers.has(node.url)) {
        const placeholder = "内嵌电子表格（未迁移，见文末说明）";
        return inline
          ? { text: placeholder }
          : embeddedSheetPlaceholderNode(
              typeof node.id === "string" ? node.id : crypto.randomUUID(),
            );
      }
    }
    return {
      ...node,
      ...(Array.isArray(node.children)
        ? { children: visit(node.children, true) }
        : {}),
    };
  };
  return visit(content, false);
}

/** Placeholder used when the embedded sheet could not be migrated. */
export function embeddedSheetPlaceholderNode(id: string): EditorNode {
  return {
    id,
    type: "paragraph",
    children: [{ text: "内嵌电子表格（未迁移，见文末说明）" }],
  };
}

export function isEmbeddedSheetMarker(value: unknown): boolean {
  return typeof value === "string" && markerPattern.test(value);
}


function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    return String(value);
  if (Array.isArray(value)) return value.map(cellText).join("");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.text === "string") return record.text;
    if (typeof record.value === "string" || typeof record.value === "number")
      return String(record.value);
    if (typeof record.link === "string") return record.link;
  }
  return "";
}

function textParagraph(text: string): EditorNode {
  return {
    id: crypto.randomUUID(),
    type: "paragraph",
    children: [{ text }],
  };
}

/**
 * Builds the same editable Doca table node used for native Feishu table
 * blocks. Only the used rectangular range is emitted; trailing empty rows and
 * columns are dropped so a default empty sheet does not become a huge table.
 */
export function sheetTableNode(
  values: readonly unknown[][],
  merges: readonly SheetMergeRange[] = [],
): EditorNode {
  let rowCount = 0;
  let columnCount = 0;
  values.forEach((row, rowIndex) => {
    if (!Array.isArray(row)) return;
    row.forEach((cell, columnIndex) => {
      if (cellText(cell).length === 0) return;
      rowCount = Math.max(rowCount, rowIndex + 1);
      columnCount = Math.max(columnCount, columnIndex + 1);
    });
  });
  if (rowCount === 0 || columnCount === 0)
    return textParagraph("（内嵌电子表格为空，未迁移）");

  const columns = Array.from({ length: columnCount }, () => ({
    id: crypto.randomUUID(),
    width: 180,
  }));
  const columnIds = columns.map((column) => column.id);
  const rowIds: string[] = [];
  const rows: EditorNode[] = [];
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const rowId = crypto.randomUUID();
    rowIds.push(rowId);
    const cells: EditorNode[] = [];
    for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
      const text = cellText(values[rowIndex]?.[columnIndex]);
      cells.push({
        id: crypto.randomUUID(),
        type: "table-cell",
        rowId,
        columnId: columnIds[columnIndex],
        children: [text.length > 0 ? textParagraph(text) : textParagraph("")],
      });
    }
    rows.push({ id: rowId, type: "table-row", children: cells });
  }

  const tableMerges: Record<string, unknown>[] = [];
  for (const merge of merges) {
    const rowStart = Math.max(0, merge.startRowIndex);
    const rowEnd = Math.min(rowCount - 1, merge.endRowIndex);
    const columnStart = Math.max(0, merge.startColumnIndex);
    const columnEnd = Math.min(columnCount - 1, merge.endColumnIndex);
    if (rowStart > rowEnd || columnStart > columnEnd) continue;
    if (rowStart === rowEnd && columnStart === columnEnd) continue;
    tableMerges.push({
      id: crypto.randomUUID(),
      rowIds: rowIds.slice(rowStart, rowEnd + 1),
      columnIds: columnIds.slice(columnStart, columnEnd + 1),
    });
  }

  return {
    id: crypto.randomUUID(),
    type: "table",
    columns,
    merges: tableMerges,
    children: rows,
  };
}

/** Replaces the placeholder paragraph created for a block_type=30 sheet. */
export function replaceEmbeddedSheetTables(
  content: EditorDocument,
  tables: ReadonlyMap<string, EditorNode>,
  failed: ReadonlyMap<string, string> = new Map(),
): EditorDocument {
  const markerOf = (node: Record<string, unknown>): string | undefined => {
    if (node.type !== "paragraph" || !Array.isArray(node.children)) return undefined;
    for (const child of node.children) {
      if (!child || typeof child !== "object") continue;
      const url = (child as Record<string, unknown>).url;
      if (typeof url === "string" && markerPattern.test(url)) return url;
    }
    return undefined;
  };
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== "object") return value;
    const node = value as Record<string, unknown>;
    const marker = markerOf(node);
    if (marker) {
      const table = tables.get(marker);
      if (table) return table;
      const message = failed.get(marker);
      if (message) return textParagraph(message);
    }
    if (Array.isArray(node.children))
      return { ...node, children: node.children.map(visit) };
    return node;
  };
  const replaced = visit(content) as EditorDocument;
  return replaced;
}
