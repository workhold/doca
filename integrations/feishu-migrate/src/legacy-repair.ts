import type {
  CreateItemInput,
  MigrationItem,
  MigrationMapping,
} from "./jobs/contracts.js";
import { extractLegacySheetLinks, type LegacyTreeNode } from "./legacy-sheets.js";

export interface LegacyRebuildPlan {
  sourceObjectToken: string;
  sourceObjectType: string;
  sourceObjectTitle: string;
  sourceUrl?: string;
  targetLibraryId: string;
  targetResourceId: string;
  targetParentId: string | null;
  targetSubtreeIds: string[];
  legacySheetIds: string[];
  missingLegacySheetIds: string[];
  descendantLegacySheetIds: string[];
  requiresConfirmation: boolean;
  oldJobId: string;
  items: CreateItemInput[];
  sourceMappings: MigrationMapping[];
}

export class LegacyRebuildError extends Error {}

/** Build a rebuild plan from current target tree/content and old job items. */
export function buildLegacyRebuildPlan(input: {
  targetLibraryId: string;
  sourceObjectToken: string;
  sourceObjectType: string;
  targetResourceId: string;
  tree: readonly LegacyTreeNode[];
  mappings: readonly MigrationMapping[];
  content: unknown;
  oldJobItems: ReadonlyMap<string, readonly MigrationItem[]>;
}): LegacyRebuildPlan {
  const treeById = new Map(input.tree.map((node) => [node.id, node]));
  const target = treeById.get(input.targetResourceId);
  if (!target) throw new LegacyRebuildError("旧目标不存在或不可访问");
  if (target.format === "spreadsheet")
    throw new LegacyRebuildError("旧目标是表格文档，不能作为文档重建");
  if (
    target.parentId &&
    target.parentId !== input.targetLibraryId &&
    !treeById.has(target.parentId)
  )
    throw new LegacyRebuildError("旧目标的父节点不存在或不可访问，不能自动重建");
  const mappingByTarget = new Map(
    input.mappings.map((mapping) => [mapping.docaResourceId, mapping]),
  );
  const rootMapping = mappingByTarget.get(input.targetResourceId);
  if (
    !rootMapping ||
    rootMapping.sourceObjectToken !== input.sourceObjectToken ||
    rootMapping.sourceObjectType !== input.sourceObjectType
  )
    throw new LegacyRebuildError("旧目标 mapping 已变化，请重新扫描");
  const targetSubtree = subtreeIds(input.tree, input.targetResourceId);
  const targetIds = [input.targetResourceId, ...targetSubtree];
  const sourceMappings: MigrationMapping[] = [];
  const descendantLegacySheetIds: string[] = [];
  for (const targetId of targetIds) {
    const mapping = mappingByTarget.get(targetId);
    if (!mapping) {
      const node = treeById.get(targetId);
      // Old embedded sheets of descendant source documents are created under
      // their target parent inside this subtree. They have no source mapping
      // and are removed by the root trash cascade.
      if (node?.format === "spreadsheet") {
        if (targetId !== input.targetResourceId)
          descendantLegacySheetIds.push(targetId);
        continue;
      }
      throw new LegacyRebuildError("旧目标子树里存在没有源 mapping 的文档，请先人工核对");
    }
    if (mapping.migrateJobId !== rootMapping.migrateJobId)
      throw new LegacyRebuildError("旧目标子树属于不同迁移任务，不能自动重建");
    sourceMappings.push(mapping);
  }
  const oldJobId = rootMapping.migrateJobId;
  if (!oldJobId) throw new LegacyRebuildError("旧目标缺少旧任务记录");
  const items = input.oldJobItems.get(oldJobId);
  if (!items) throw new LegacyRebuildError("旧任务条目不存在");
  const itemBySource = new Map(
    items.map((item) => [sourceKey(item.sourceObjectToken, item.sourceObjectType), item]),
  );
  const rootItem = itemBySource.get(
    sourceKey(input.sourceObjectToken, input.sourceObjectType),
  );
  if (!rootItem) throw new LegacyRebuildError("找不到旧任务中的候选源条目");
  if (!rootItem.sourceUrl)
    throw new LegacyRebuildError("旧任务缺少源文档 URL，无法安全重建源范围");
  const sourceItems = sourceMappings.map((mapping) => {
    const item = itemBySource.get(
      sourceKey(mapping.sourceObjectToken, mapping.sourceObjectType),
    );
    if (!item) throw new LegacyRebuildError("旧任务缺少源子文档条目，请先人工核对");
    return item;
  });
  const sourceKeys = new Set(
    sourceItems.map((item) => sourceKey(item.sourceObjectToken, item.sourceObjectType)),
  );
  const rootLevel = rootItem.level ?? 0;
  const normalised: CreateItemInput[] = sourceItems.map((item) => {
    const isRoot =
      item.sourceObjectToken === rootItem.sourceObjectToken &&
      item.sourceObjectType === rootItem.sourceObjectType;
    const parentKey = item.parentToken
      ? sourceKey(item.parentToken, "docx")
      : undefined;
    if (!isRoot && item.parentToken && !sourceKeys.has(parentKey!))
      // Parent may be a sheet or may have disappeared from the old job.
      if (![...sourceItems].some((candidate) =>
        candidate.sourceObjectToken === item.parentToken ||
        (candidate.sourceObjectType === "sheet" && candidate.sourceObjectToken === item.parentToken)
      ))
        throw new LegacyRebuildError("源子文档的父节点不在重建范围内，请先人工核对");
    return {
      sourceObjectToken: item.sourceObjectToken,
      sourceObjectType: item.sourceObjectType,
      sourceObjectTitle: item.sourceObjectTitle,
      itemType: item.itemType ?? item.sourceObjectType,
      ...(isRoot
        ? { level: 0, parentToken: null }
        : {
            level: Math.max(0, (item.level ?? 0) - rootLevel),
            ...(item.parentToken ? { parentToken: item.parentToken } : {}),
          }),
      ...(item.sourceUrl ? { sourceUrl: item.sourceUrl } : {}),
    };
  });
  // Keep root first, then old level order.
  normalised.sort((a, b) => {
    const rootA = a.sourceObjectToken === rootItem.sourceObjectToken;
    const rootB = b.sourceObjectToken === rootItem.sourceObjectToken;
    if (rootA !== rootB) return rootA ? -1 : 1;
    return (a.level ?? 0) - (b.level ?? 0);
  });
  const legacySheetIds = legacySiblingIds(
    input.content,
    input.targetResourceId,
    input.tree,
    mappingByTarget,
  );
  const linkedIds = new Set(extractLegacySheetLinks(input.content).map((link) => link.id));
  const missingLegacySheetIds = [...linkedIds].filter((id) => !treeById.has(id));
  return {
    sourceObjectToken: input.sourceObjectToken,
    sourceObjectType: input.sourceObjectType,
    sourceObjectTitle: rootItem.sourceObjectTitle,
    ...(rootItem.sourceUrl ? { sourceUrl: rootItem.sourceUrl } : {}),
    targetLibraryId: input.targetLibraryId,
    targetResourceId: input.targetResourceId,
    targetParentId: target.parentId ?? null,
    targetSubtreeIds: targetSubtree,
    legacySheetIds,
    missingLegacySheetIds,
    descendantLegacySheetIds,
    requiresConfirmation:
      missingLegacySheetIds.length > 0 || descendantLegacySheetIds.length > 0,
    oldJobId,
    items: normalised,
    sourceMappings,
  };
}

function sourceKey(token: string, type: string): string {
  return `${type}\u0000${token}`;
}

function subtreeIds(tree: readonly LegacyTreeNode[], rootId: string): string[] {
  const children = new Map<string, string[]>();
  for (const node of tree) {
    if (!node.parentId) continue;
    const list = children.get(node.parentId) ?? [];
    list.push(node.id);
    children.set(node.parentId, list);
  }
  const result: string[] = [];
  const queue = [rootId];
  const seen = new Set([rootId]);
  while (queue.length) {
    const parent = queue.shift()!;
    for (const child of children.get(parent) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      result.push(child);
      queue.push(child);
    }
  }
  return result;
}

function legacySiblingIds(
  content: unknown,
  targetId: string,
  tree: readonly LegacyTreeNode[],
  mappingByTarget: ReadonlyMap<string, MigrationMapping>,
): string[] {
  const target = tree.find((node) => node.id === targetId);
  if (!target) return [];
  const treeById = new Map(tree.map((node) => [node.id, node]));
  return extractLegacySheetLinks(content)
    .map((link) => link.id)
    .filter((id) => {
      const node = treeById.get(id);
      return (
        !!node &&
        node.format === "spreadsheet" &&
        node.parentId === target.parentId &&
        !mappingByTarget.has(id)
      );
    });
}
