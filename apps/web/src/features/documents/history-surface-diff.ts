import { sheetIndex as indexBook } from "@smartdoca/sheet/model";
import { canvasIndex as indexScene } from "@smartdoca/canvas/model";
import { slideIndex as indexDeck } from "@smartdoca/slides/core";
import { dequal } from "dequal/lite";
import type { SceneNode } from "@smartdoca/canvas/model";
import type {
  SpreadsheetCommentAnchor,
  SpreadsheetCellRange,
  WorkbookSnapshot,
} from "@smartdoca/sheet";
import type {
  PresentationDocument,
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

export const sheetIndex = (book: WorkbookSnapshot, capture: (range: SpreadsheetCellRange) => SpreadsheetCommentAnchor | null) =>
  indexBook(book, capture, 25_000);
export const canvasIndex = (scene: SceneNode) => indexScene(scene, 25_000);
export const slideIndex = (deck: PresentationDocument) => indexDeck(deck, 25_000);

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
