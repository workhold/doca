import type { MigrationMapping } from "./jobs/contracts.js";

export interface LegacyTreeNode {
  id: string;
  title: string;
  kind?: string;
  parentId?: string | null;
  format?: string;
}

export interface LegacySheetLink {
  id: string;
  text: string;
}

export interface LegacySheetCandidate {
  sourceObjectToken: string;
  sourceObjectType: string;
  sourceObjectTitle?: string;
  targetResourceId: string;
  targetTitle: string;
  targetParentId: string | null;
  targetSubtreeIds: string[];
  legacyChildIds: string[];
  legacyChildTitles: string[];
  missingLegacyChildIds?: string[];
  jobId?: string;
  requiresConfirmation: boolean;
  match: "content-link";
}

export interface LegacySheetScanState extends Partial<LegacySheetScanResult> {
  scanId: string;
  libraryId: string;
  status: "running" | "done" | "failed" | "cancelled";
  deep: boolean;
  startedAt: string;
  finishedAt?: string;
  totalTargets?: number;
  error?: string;
}

export interface LegacySheetScanResult {
  candidates: LegacySheetCandidate[];
  scannedMappings: number;
  treeNodes: number;
  suspiciousParents: number;
  readTargets: number;
  unreadableTargets: number;
  deep: boolean;
}

/** Walk a Doca document JSON tree and return legacy embedded-sheet links. */
export function extractLegacySheetLinks(value: unknown): LegacySheetLink[] {
  const links = new Map<string, LegacySheetLink>();
  const seen = new Set<object>();
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (seen.has(node)) return;
    seen.add(node);
    const record = node as Record<string, unknown>;
    if (
      record.type === "link" &&
      typeof record.url === "string" &&
      record.url.includes("#/r/")
    ) {
      const match = /#\/r\/([A-Za-z0-9_-]+)/.exec(record.url);
      const id = match?.[1];
      if (id) {
        const text = textOf(record.children);
        if (text.includes("内嵌电子表格")) {
          links.set(id, { id, text });
        }
      }
    }
    for (const [key, child] of Object.entries(record)) {
      if (key === "url" || key === "text") continue;
      if (Array.isArray(child)) for (const item of child) visit(item);
      else if (child && typeof child === "object") visit(child);
    }
  };
  visit(value);
  return [...links.values()];
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textOf).join("");
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.text === "string") return record.text;
    return textOf(record.children);
  }
  return "";
}

function descendantIds(tree: readonly LegacyTreeNode[], rootId: string): string[] {
  const children = new Map<string, string[]>();
  for (const node of tree) {
    if (!node.parentId) continue;
    const list = children.get(node.parentId) ?? [];
    list.push(node.id);
    children.set(node.parentId, list);
  }
  const result: string[] = [];
  const queue = [rootId];
  const seen = new Set<string>([rootId]);
  while (queue.length > 0) {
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

/** Return the mapped targets worth reading for a first-pass content-link scan. */
export function legacySheetTargetIds(
  mappings: readonly MigrationMapping[],
  tree: readonly LegacyTreeNode[],
  deep = false,
): { targets: string[]; suspiciousParents: number } {
  const treeById = new Map(tree.map((node) => [node.id, node]));
  const mappedTargets = new Set(mappings.map((mapping) => mapping.docaResourceId));
  const suspiciousParents = new Set<string | null>();
  for (const node of tree) {
    if (
      !mappedTargets.has(node.id) &&
      (node.format === "spreadsheet" || node.title.includes("内嵌电子表格"))
    )
      suspiciousParents.add(node.parentId ?? null);
  }
  const targets: string[] = [];
  for (const mapping of mappings) {
    const target = treeById.get(mapping.docaResourceId);
    if (!target || target.format === "spreadsheet") continue;
    if (!deep && !suspiciousParents.has(target.parentId ?? null))
      continue;
    targets.push(target.id);
  }
  return { targets, suspiciousParents: suspiciousParents.size };
}

export function findLegacySheetCandidates(input: {
  mappings: readonly MigrationMapping[];
  tree: readonly LegacyTreeNode[];
  contentByTarget: ReadonlyMap<string, unknown>;
  deep?: boolean;
}): LegacySheetScanResult {
  const { mappings, tree, contentByTarget } = input;
  const treeById = new Map(tree.map((node) => [node.id, node]));
  const mappedTargets = new Set(mappings.map((mapping) => mapping.docaResourceId));
  const candidates: LegacySheetCandidate[] = [];

  for (const mapping of mappings) {
    const content = contentByTarget.get(mapping.docaResourceId);
    if (content === undefined) continue;
    const target = treeById.get(mapping.docaResourceId);
    if (!target) continue;

    const legacyChildIds = new Set<string>();
    const legacyChildTitles = new Set<string>();
    const missingLegacyChildIds = new Set<string>();
    let requiresConfirmation = false;
    for (const link of extractLegacySheetLinks(content)) {
      const linked = treeById.get(link.id);
      if (linked) {
        if (
          linked.format !== "spreadsheet" ||
          linked.parentId !== target.parentId ||
          mappedTargets.has(linked.id)
        )
          continue;
        legacyChildTitles.add(linked.title);
      } else {
        // The target was already deleted or is otherwise absent. Keep the
        // link as evidence, but require confirmation before cleaning.
        requiresConfirmation = true;
        missingLegacyChildIds.add(link.id);
      }
      legacyChildIds.add(link.id);
    }
    if (legacyChildIds.size === 0) continue;
    const targetSubtreeIds = descendantIds(tree, target.id);
    if (
      targetSubtreeIds.some((id) => {
        const node = treeById.get(id);
        return node?.format === "spreadsheet" && !mappedTargets.has(id);
      })
    )
      requiresConfirmation = true;
    const ids = [...legacyChildIds];
    candidates.push({
      sourceObjectToken: mapping.sourceObjectToken,
      sourceObjectType: mapping.sourceObjectType,
      targetResourceId: mapping.docaResourceId,
      targetTitle: target.title,
      targetParentId: target.parentId ?? null,
      targetSubtreeIds,
      legacyChildIds: ids,
      legacyChildTitles: [...legacyChildTitles],
      ...(missingLegacyChildIds.size > 0
        ? { missingLegacyChildIds: [...missingLegacyChildIds] }
        : {}),
      ...(mapping.migrateJobId ? { jobId: mapping.migrateJobId } : {}),
      requiresConfirmation,
      match: "content-link",
    });
  }

  const byTarget = new Map(candidates.map((candidate) => [candidate.targetResourceId, candidate]));
  const top = candidates.filter((candidate) => {
    let parent = treeById.get(candidate.targetResourceId)?.parentId;
    while (parent) {
      if (byTarget.has(parent)) return false;
      parent = treeById.get(parent)?.parentId;
    }
    return true;
  });
  top.sort((a, b) => a.targetTitle.localeCompare(b.targetTitle));
  const result = legacySheetTargetIds(mappings, tree, input.deep === true);
  return {
    candidates: top,
    scannedMappings: mappings.length,
    treeNodes: tree.length,
    suspiciousParents: result.suspiciousParents,
    readTargets: contentByTarget.size,
    unreadableTargets: 0,
    deep: input.deep === true,
  };
}

/** Scan candidates while an adapter asynchronously reads target content. */
export async function scanLegacySheetCandidates(input: {
  mappings: readonly MigrationMapping[];
  tree: readonly LegacyTreeNode[];
  readContent: (resourceId: string) => Promise<unknown>;
  deep?: boolean;
  onReadError?: (resourceId: string, error: unknown) => void;
  onProgress?: (progress: {
    scannedMappings: number;
    treeNodes: number;
    readTargets: number;
    totalTargets: number;
  }) => void;
  shouldStop?: () => boolean;
}): Promise<LegacySheetScanResult> {
  const targetPlan = legacySheetTargetIds(
    input.mappings,
    input.tree,
    input.deep === true,
  );
  const contentByTarget = new Map<string, unknown>();
  const errors: unknown[] = [];
  input.onProgress?.({
    scannedMappings: input.mappings.length,
    treeNodes: input.tree.length,
    readTargets: 0,
    totalTargets: targetPlan.targets.length,
  });
  // Bounded content reads; this scan is deliberately separate from migration
  // concurrency so it cannot starve the worker.
  for (let offset = 0; offset < targetPlan.targets.length; offset += 4) {
    if (input.shouldStop?.()) break;
    const batch = targetPlan.targets.slice(offset, offset + 4);
    await Promise.all(
      batch.map(async (targetId) => {
        try {
          contentByTarget.set(targetId, await input.readContent(targetId));
        } catch (error) {
          errors.push(error);
          input.onReadError?.(targetId, error);
        }
      }),
    );
    input.onProgress?.({
      scannedMappings: input.mappings.length,
      treeNodes: input.tree.length,
      readTargets: contentByTarget.size,
      totalTargets: targetPlan.targets.length,
    });
  }
  const result = findLegacySheetCandidates({
    mappings: input.mappings,
    tree: input.tree,
    contentByTarget,
    deep: input.deep === true,
  });
  return { ...result, unreadableTargets: errors.length };
}
