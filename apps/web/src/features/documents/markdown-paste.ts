import type { EditorValue, RichEditor } from "@smartdoca/slate";
import {
  Editor,
  Element,
  Node,
  Point,
  Range,
  Transforms,
  type RangeRef,
} from "slate";
import { HistoryEditor } from "slate-history";
import type { UndoManager } from "yjs";

const maxSourceLength = 32 * 1024;
const maxTableCells = 1_000;
const openingFence = /^\s*```[^\s`]*\s*$/;
const closingFence = /^\s*```\s*$/;
const tableDelimiter = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const singleColumnRow = /^\s*\|(?:\\.|[^\\|])*\|\s*$/;
const singleColumnDelimiter = /^\s*\|\s*:?-{3,}:?\s*\|\s*$/;

type TableLines = { start: number; end: number };
type MarkdownPaste = {
  source: string;
  lines: string[];
  singleColumnTables: TableLines[];
};

export type PastedMarkdown = {
  editor: RichEditor;
  range: RangeRef;
  fragment: string;
  markdown: MarkdownPaste;
};

/** Inspect plain clipboard text without changing the native paste. */
export function readMarkdownPaste(
  data: Pick<DataTransfer, "types" | "getData">,
): MarkdownPaste | null {
  // Slate decides which representation to insert. Other clipboard formats can
  // accompany the plain text even when that is what Slate actually inserts.
  const { types } = data;
  if (
    !types.includes("text/plain") ||
    types.includes("Files") ||
    types.includes("application/x-slate-fragment")
  )
    return null;
  const text = data.getData("text/plain");
  if (text.length > maxSourceLength) return null;

  const source = text.replace(/\r\n?/g, "\n");
  const lines = source.split("\n");
  const singleColumnTables: TableLines[] = [];
  let fenced = false;
  let hasBlock = false;
  let headings = 0;
  let listOrQuote = false;
  let tableCells = 0;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (fenced) {
      if (closingFence.test(line)) {
        hasBlock = true;
        fenced = false;
      }
      continue;
    }
    if (openingFence.test(line)) {
      fenced = true;
      continue;
    }
    const heading = /^(#{1,5})\s+\S/.exec(line);
    if (heading) {
      headings++;
      // A single # can also start a source-code comment.
      if (heading[1] !== "#") hasBlock = true;
    }
    if (/^\s*(?:(?:[-+*]|\d+[.)])\s+|>\s*)\S/.test(line)) listOrQuote = true;

    const delimiter = lines[index + 1] ?? "";
    const singleColumn =
      singleColumnRow.test(line) && singleColumnDelimiter.test(delimiter);
    if (
      !singleColumn &&
      !(line.includes("|") && tableDelimiter.test(delimiter))
    )
      continue;

    let end = index + 2;
    let columns = line.split("|").length;
    while (end < lines.length && lines[end]!.includes("|")) {
      if (singleColumn && !singleColumnRow.test(lines[end]!)) break;
      columns = Math.max(columns, lines[end]!.split("|").length);
      end++;
    }
    tableCells += (end - index - 1) * (singleColumn ? 1 : columns);
    if (tableCells > maxTableCells) return null;
    if (singleColumn) singleColumnTables.push({ start: index, end });
    hasBlock = true;
    index = end - 1;
  }

  return !fenced && (hasBlock || headings >= 2 || (headings > 0 && listOrQuote))
    ? { source, lines, singleColumnTables }
    : null;
}

function bodyParagraphs(editor: RichEditor, range: Range): boolean {
  const [start, end] = Range.edges(range);
  const first = start.path[0]!;
  const last = end.path[0]!;
  return (
    first > 0 &&
    last < editor.children.length &&
    editor.children
      .slice(first, last + 1)
      .every((block) => Element.isElement(block) && block.type === "paragraph")
  );
}

/** Keep Slate's own text insertion and capture exactly the text it inserted. */
export function trackMarkdownPaste(
  editor: RichEditor,
  markdown: MarkdownPaste,
  insert: () => boolean,
  offer: (paste: PastedMarkdown) => void,
): boolean {
  if (!editor.selection || !bodyParagraphs(editor, editor.selection))
    return insert();
  const start = Editor.pointRef(editor, Range.start(editor.selection), {
    affinity: "backward",
  });
  let anchor: Point | null = null;
  let inserted: boolean;
  try {
    inserted = insert();
  } finally {
    anchor = start.unref();
  }
  const focus = editor.selection?.focus;
  if (!inserted || !anchor || !focus || Point.compare(anchor, focus) >= 0)
    return inserted;
  const range = { anchor, focus };
  if (!bodyParagraphs(editor, range)) return inserted;
  const fragment = Editor.fragment(editor, range);
  if (
    fragment.map((node) => Node.string(node)).join("\n") === markdown.source
  ) {
    offer({
      editor,
      markdown,
      fragment: JSON.stringify(fragment),
      range: Editor.rangeRef(editor, range, { affinity: "inward" }),
    });
  }
  return inserted;
}

export function currentMarkdownPasteRange(paste: PastedMarkdown): Range | null {
  const { editor, range } = paste;
  const current = range.current;
  if (
    !current ||
    Range.isCollapsed(current) ||
    !bodyParagraphs(editor, current)
  )
    return null;
  return JSON.stringify(Editor.fragment(editor, current)) === paste.fragment
    ? current
    : null;
}

export async function convertMarkdownPaste(
  markdown: MarkdownPaste,
): Promise<EditorValue> {
  const { importMarkdown } = await import("@smartdoca/slate/conversion");
  async function convert(source: string) {
    if (!source.trim()) return [];
    const result = await importMarkdown(source);
    if (result.warnings.some(({ code }) => code !== "format-degraded")) {
      throw new Error("Markdown paste would discard content");
    }
    return result.initialValue;
  }

  const { lines, singleColumnTables } = markdown;
  if (!singleColumnTables.length) return convert(markdown.source);

  const value: EditorValue = [];
  let next = 0;
  for (const { start, end } of singleColumnTables) {
    value.push(...(await convert(lines.slice(next, start).join("\n"))));
    // The file converter expects a multi-column delimiter. A temporary empty
    // column lets it parse the original cells, including their inline marks.
    const rows = lines.slice(start, end).map((line, index) => {
      return `${line.trimEnd()}${index === 1 ? " --- " : " "}|`;
    });
    const [table] = await convert(rows.join("\n"));
    if (!Element.isElement(table) || table.type !== "table")
      throw new Error("Invalid Markdown table");
    table.columns = table.columns.slice(0, 1);
    for (const row of table.children) {
      if (Element.isElement(row)) row.children = row.children.slice(0, 1);
    }
    value.push(table);
    next = end;
  }
  value.push(...(await convert(lines.slice(next).join("\n"))));
  return value;
}

export function replaceMarkdownPaste(
  editor: RichEditor,
  range: Range,
  value: EditorValue,
  undoManager?: Pick<UndoManager, "stopCapturing">,
): void {
  const [start, end] = Range.edges(range);
  const first = start.path[0]!;
  const last = end.path[0]!;
  const wholeParagraphs =
    Editor.isStart(editor, start, [first]) && Editor.isEnd(editor, end, [last]);
  // A quick confirmation gets its own entry in the live editor's Yjs history.
  undoManager?.stopCapturing();
  HistoryEditor.withNewBatch(editor, () =>
    Editor.withoutNormalizing(editor, () => {
      if (wholeParagraphs) {
        for (let index = last; index >= first; index--)
          Transforms.removeNodes(editor, { at: [index] });
        Transforms.insertNodes(editor, value, { at: [first], select: true });
      } else {
        Transforms.insertNodes(editor, value, {
          at: range,
          hanging: true,
          match: (_, path) => path.length === 1,
          select: true,
        });
      }
    }),
  );
  // Slate forwards the synchronous edit to Yjs on its next flush.
  if (undoManager) queueMicrotask(() => undoManager.stopCapturing());
}
