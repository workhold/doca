import { ranks, type Role } from "../../../packages/core/src/modules/access/roles";
import { compareLibraryNodes, type LibraryTreeNode } from "../../../packages/core/src/shared/library-directory";

export type TreeDocument = LibraryTreeNode;
export type TreeRow = { item: TreeDocument; depth: number; hasChildren: boolean; expanded: boolean };
type BranchControl = { item: null; parentId: string | null; depth: number };
export type Placement = "before" | "inside" | "after";
export const placements: Placement[] = ["before", "inside", "after"];

export function orderedTree(items: TreeDocument[], expanded: Set<string>): TreeRow[];
export function orderedTree(
  items: TreeDocument[], expanded: Set<string>, controls: ReadonlySet<string | null> | undefined,
): (TreeRow | BranchControl)[];
export function orderedTree(
  items: TreeDocument[], expanded: Set<string>, controls?: ReadonlySet<string | null>,
): (TreeRow | BranchControl)[] {
  const children = new Map<string | null, TreeDocument[]>();
  const ids = new Set(items.map((item) => item.id));
  for (const item of items) {
    const parent = controls || ids.has(item.parent_id ?? "") ? item.parent_id : null;
    const siblings = children.get(parent);
    if (siblings) siblings.push(item);
    else children.set(parent, [item]);
  }
  for (const siblings of children.values()) siblings.sort(compareLibraryNodes);
  const rows: (TreeRow | BranchControl)[] = [];
  const stack: ({ item: TreeDocument; depth: number } | BranchControl)[] = [];
  function pushChildren(parentId: string | null, depth: number) {
    if (controls?.has(parentId)) stack.push({ item: null, parentId, depth });
    const nested = children.get(parentId) ?? [];
    for (let i = nested.length - 1; i >= 0; i--) stack.push({ item: nested[i]!, depth });
  }
  pushChildren(null, 0);
  while (stack.length) {
    const next = stack.pop()!;
    if (!next.item) {
      rows.push(next);
      continue;
    }
    const { item, depth } = next;
    const open = expanded.has(item.id);
    rows.push({ item, depth, hasChildren: !!item.hasChildren || !!children.get(item.id)?.length, expanded: open });
    if (open) pushChildren(item.id, depth + 1);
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
