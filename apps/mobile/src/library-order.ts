import { ranks, type Role } from "../../../packages/core/src/modules/access/roles";
import type { Resource } from "./api";

export type TreeDocument = Resource & {
  created_at: string;
  tree_order: number | null;
  access_mode: "inherit" | "custom";
};
export type TreeRow = { item: TreeDocument; depth: number; hasChildren: boolean; expanded: boolean };
export type Placement = "before" | "inside" | "after";
export const placements: Placement[] = ["before", "inside", "after"];

export function orderedTree(items: TreeDocument[], expanded: Set<string>): TreeRow[] {
  const children = new Map<string | null, TreeDocument[]>();
  const ids = new Set(items.map((item) => item.id));
  for (const item of items) {
    const parent = item.parent_id && ids.has(item.parent_id) ? item.parent_id : null;
    const siblings = children.get(parent) ?? [];
    siblings.push(item);
    children.set(parent, siblings);
  }
  for (const siblings of children.values()) {
    siblings.sort((a, b) => (a.tree_order ?? 0) - (b.tree_order ?? 0)
      || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  }
  const rows: TreeRow[] = [];
  const stack = (children.get(null) ?? []).map((item) => ({ item, depth: 0 })).reverse();
  while (stack.length) {
    const { item, depth } = stack.pop()!;
    const nested = children.get(item.id) ?? [];
    const open = expanded.has(item.id);
    rows.push({ item, depth, hasChildren: nested.length > 0, expanded: open });
    if (open) {
      for (let i = nested.length - 1; i >= 0; i--) stack.push({ item: nested[i]!, depth: depth + 1 });
    }
  }
  return rows;
}

export function canDragDocument(item: TreeDocument) {
  return item.kind === "document" && ranks[item.role as Role] >= ranks.manager;
}

export function placementAllowed(items: ReadonlyMap<string, TreeDocument>, source: TreeDocument, target: TreeDocument, placement: Placement) {
  if (!canDragDocument(source) || target.kind !== "document" || !source.library_id || source.library_id !== target.library_id
    || !(ranks[target.role as Role] >= ranks.reader)) return false;
  const parentId = placement === "inside" ? target.id : target.parent_id;
  const parent = parentId ? items.get(parentId) : undefined;
  if (parentId && (!parent || !(ranks[parent.role as Role] >= ranks.editor))) return false;

  const seen = new Set<string>();
  let ancestor: TreeDocument | undefined = target;
  while (ancestor && !seen.has(ancestor.id)) {
    if (ancestor.id === source.id) return false;
    seen.add(ancestor.id);
    ancestor = ancestor.parent_id ? items.get(ancestor.parent_id) : undefined;
  }
  return true;
}

export function dropPosition(offset: number, rowHeight: number): { index: number; placement: Placement } {
  "worklet";
  const index = Math.floor(offset / rowHeight);
  const fraction = offset / rowHeight - index;
  return { index, placement: fraction < 0.25 ? "before" : fraction >= 0.75 ? "after" : "inside" };
}
