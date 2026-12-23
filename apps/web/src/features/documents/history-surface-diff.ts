import { dequal } from "dequal/lite";
import type { SceneNode } from "@smartdoca/canvas/model";
import type {
  SpreadsheetCommentAnchor,
  SpreadsheetCellRange,
  WorkbookSnapshot,
} from "@smartdoca/sheet";
import type {
  PresentationDocument,
  SlideElement,
} from "@smartdoca/slides/core";

export type SurfaceTarget =
  | { kind: "cell"; anchor: SpreadsheetCommentAnchor }
  | { kind: "sheet"; sheetId: string }
  | { kind: "canvas"; id: string }
  | { kind: "slide"; slideId: string; elementId?: string };

export type SurfaceItem = {
  target: SurfaceTarget;
  label: string;
  value: string;
  page?: number;
  objectType?: string;
  position?: [unknown, unknown];
  // Position is relative to siblings present on both sides.
  parent?: string;
  properties: unknown;
};

export type SurfaceIndex = Map<string, SurfaceItem>;
export type SurfaceChange = {
  before?: SurfaceItem;
  after?: SurfaceItem;
  moved: boolean;
};

function add(index: SurfaceIndex, id: string[], item: SurfaceItem) {
  if (index.size >= 25_000) throw Error("Snapshot comparison limit");
  const key = JSON.stringify(id);
  if (index.has(key)) throw Error("Duplicate snapshot item");
  index.set(key, item);
}

function address(row: number, column: number) {
  let letters = "";
  for (let n = column + 1; n > 0; n = Math.floor((n - 1) / 26))
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return letters + (row + 1);
}

export function sheetIndex(
  book: WorkbookSnapshot,
  capture: (range: SpreadsheetCellRange) => SpreadsheetCommentAnchor | null,
) {
  const index: SurfaceIndex = new Map();
  for (const sheetId of book.sheetOrder) {
    const sheet = book.sheets[sheetId]!;
    const { name, rowCount, columnCount, mergeData, hidden, freeze } = sheet;
    add(index, [sheetId], {
      target: { kind: "sheet", sheetId },
      parent: "workbook",
      label: String(name),
      value: `${rowCount} × ${columnCount}`,
      properties: { name, rowCount, columnCount, mergeData, hidden, freeze },
    });
    // Only inspect populated cells. Coordinates label the individual snapshot,
    // never identify the same record across row insertions or sorting.
    const cells = sheet.cellData;
    if (!cells) continue;
    for (const r in cells) {
      const row = Number(r),
        values = cells[row];
      for (const c in values) {
        const column = Number(c),
          cell = values[column];
        if (!cell) continue;
        const { f, p, s, v, t, custom } = cell;
        if (f == null && p == null && s == null && v == null && custom == null)
          continue;
        const anchor = capture({
          sheetId,
          startRow: row,
          endRow: row,
          startColumn: column,
          endColumn: column,
        });
        if (!anchor) throw Error("Unresolved cell identity");
        const style = typeof s === "string" ? book.styles[s] : s;
        add(index, [sheetId, anchor.startRowId, anchor.startColumnId], {
          target: { kind: "cell", anchor },
          label: `${name} · ${address(row, column)}`,
          value: String(f ?? p?.body?.dataStream ?? v ?? ""),
          // Recalculated formula results aren't edits to the formula.
          properties: {
            f,
            p,
            style,
            custom,
            v: f ? undefined : v,
            t: f ? undefined : t,
          },
        });
      }
    }
  }
  return index;
}

export function canvasIndex(scene: SceneNode) {
  const index: SurfaceIndex = new Map();
  function visit(node: SceneNode, parent: string, position: string) {
    const { id, children, ...properties } = node;
    if (!id) throw Error("Missing element identity");
    const { x, y, width, height } = node;
    const coords = [x, y, width, height].map((n) =>
      typeof n === "number" ? Math.round(n * 100) / 100 : "–",
    );
    const geometry = `(${coords[0]}, ${coords[1]}) · ${coords[2]} × ${coords[3]}`;
    add(index, [id], {
      target: { kind: "canvas", id },
      parent,
      properties,
      objectType: node.tag,
      label: node.name ? `#${position} · ${node.name}` : `#${position}`,
      position: [x, y],
      value: typeof node.text === "string" ? node.text : geometry,
    });
    children?.forEach((child, i) => visit(child, id, `${position}.${i + 1}`));
  }
  scene.children?.forEach((child, i) => visit(child, "", String(i + 1)));
  return index;
}

function elementValue(element: SlideElement) {
  switch (element.type) {
    case "text":
      return element.paragraphs
        .map((p) => p.children.map((leaf) => leaf.text).join(""))
        .join("\n");
    case "table":
      return element.cells.map((row) => row.join(" | ")).join("\n");
    case "chart":
      return [element.title, ...element.values].join(" ");
    case "image":
      return element.alt ?? "";
    case "shape":
      return element.shape;
    case "line":
      return element.stroke;
  }
}

export function slideIndex(deck: PresentationDocument) {
  const index: SurfaceIndex = new Map();
  deck.slideOrder.forEach((slideId, i) => {
    const { elements, elementOrder, ...slide } = deck.slides[slideId]!;
    const page = i + 1;
    add(index, [slideId], {
      target: { kind: "slide", slideId },
      parent: "deck",
      page,
      label: slide.name ?? "",
      value: slide.notes ?? "",
      properties: slide,
    });
    elementOrder.forEach((elementId, j) => {
      const element = elements[elementId]!;
      add(index, [slideId, elementId], {
        target: { kind: "slide", slideId, elementId },
        parent: slideId,
        page,
        objectType: element.type,
        label: element.name ? `#${j + 1} · ${element.name}` : `#${j + 1}`,
        position: [element.transform.x, element.transform.y],
        value: elementValue(element),
        properties: element,
      });
    });
  });
  return index;
}

// Ranks among surviving siblings keep one insertion from marking every later
// page, layer or sheet as moved.
function ranks(index: SurfaceIndex, other: SurfaceIndex) {
  const counts = new Map<string, number>();
  const result = new Map<string, number>();
  for (const [key, item] of index) {
    if (item.parent === undefined || item.parent !== other.get(key)?.parent)
      continue;
    const rank = counts.get(item.parent) ?? 0;
    counts.set(item.parent, rank + 1);
    result.set(key, rank);
  }
  return result;
}

export function surfaceChanges(left: SurfaceIndex, right: SurfaceIndex) {
  const changes: SurfaceChange[] = [];
  const oldRanks = ranks(left, right),
    newRanks = ranks(right, left);
  for (const [key, before] of left) {
    const after = right.get(key);
    const moved =
      !!after &&
      (before.parent !== after.parent ||
        oldRanks.get(key) !== newRanks.get(key) ||
        !dequal(before.position, after.position));
    if (!after || moved || !dequal(before.properties, after.properties))
      changes.push({ before, after, moved });
  }
  for (const [key, after] of right)
    if (!left.has(key)) changes.push({ after, moved: false });
  return changes;
}
