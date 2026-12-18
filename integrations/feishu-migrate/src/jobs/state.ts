import { createHash } from "node:crypto";
import type { UploadedAsset } from "../doca/import-port.js";
import type { MigrationItem } from "./contracts.js";

export type WriteStage =
  | "reserved"
  | "creating"
  | "created"
  | "uploading"
  | "importing"
  | "imported"
  | "verified";
export interface EmbeddedSheetCheckpoint {
  resourceId: string;
  imported: boolean;
}

export interface Checkpoint {
  itemId: string;
  stage: WriteStage;
  resourceId?: string;
  expectedDigest?: string;
  /** Node-level fingerprints used to locate the first read-back difference. */
  expectedMarks?: DocumentMark[];
  sourceDigest?: string;
  /** Missing on old checkpoints; they were all rich_text. */
  format?: "rich_text" | "spreadsheet";
  assets: Record<string, UploadedAsset>;
  /** Child spreadsheets created for embedded sheet blocks, keyed by marker. */
  embeddedSheets?: Record<string, EmbeddedSheetCheckpoint>;
  /** Separate source-reference document created next to a spreadsheet. */
  sourceNoteResourceId?: string;
  sourceNoteImported?: boolean;
  /** Used for a lenient content-length check when host normalization changes the digest. */
  expectedTextLength?: number;
  verification?: "exact" | "relaxed";
}

export interface JobLease {
  id: string;
  version: number;
}
export type JobItem = MigrationItem;

export class MigrationInterruption extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function writeKey(
  item: Pick<MigrationItem, "sourceObjectType" | "sourceObjectToken">,
  libraryId: string,
): string {
  return `write:v1:${digest([libraryId, item.sourceObjectType, item.sourceObjectToken])}`;
}

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

// The migration footer carries the current time, so it must not influence
// source fingerprints or read-back verification across retries.
function isMigrationFooter(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const node = value as { type?: unknown; children?: unknown };
  if (node.type !== "paragraph" || !Array.isArray(node.children)) return false;
  const text = node.children
    .map((child) =>
      child && typeof child === "object" && "text" in child
        ? String((child as { text?: unknown }).text ?? "")
        : "",
    )
    .join("");
  return /^本文档由.*自动迁移，迁移时间：/.test(text);
}

function isTextLeaf(value: unknown): value is Record<string, unknown> {
  return Boolean(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      (value as { type?: unknown }).type === undefined &&
      typeof (value as { text?: unknown }).text === "string",
  );
}

function sameTextFormat(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (key === "text") continue;
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) return false;
  }
  return true;
}

/** Doca merges adjacent text leaves with identical marks when restoring. */
function mergeAdjacentText(children: unknown[]): unknown[] {
  const merged: unknown[] = [];
  for (const child of children) {
    const previous = merged.at(-1);
    if (isTextLeaf(previous) && isTextLeaf(child) && sameTextFormat(previous, child)) {
      merged[merged.length - 1] = {
        ...previous,
        text: `${String(previous.text)}${String(child.text)}`,
      };
      continue;
    }
    merged.push(child);
  }
  return merged;
}

function nodeText(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const node = value as { text?: unknown; children?: unknown };
  if (typeof node.text === "string") return node.text;
  if (Array.isArray(node.children))
    return node.children.map(nodeText).join("");
  return "";
}

function nodeTitle(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const title = (value as { title?: unknown }).title;
  return typeof title === "string" ? title : "";
}

function isCommentSectionHeading(value: unknown): boolean {
  return (
    nodeTitle(value) === "h2" &&
    /（飞书迁移）$/.test(nodeText(value)) &&
    (nodeText(value).includes("历史评论") || nodeText(value).includes("局部评论"))
  );
}

function isSectionBoundary(value: unknown): boolean {
  return (
    isMigrationFooter(value) ||
    nodeTitle(value) === "h1" ||
    nodeTitle(value) === "h2"
  );
}

function isDiscussionHeading(value: unknown): boolean {
  return nodeTitle(value) === "h3" && nodeText(value).trim().startsWith("讨论 ");
}

/**
 * The host may reorder history sections; comment order is not content. Sort
 * only whole "讨论 N" groups inside a comment section, never body headings.
 */
function canonicalizeCommentOrder(children: unknown[]): unknown[] {
  const result = [...children];
  for (let index = 0; index < result.length; index += 1) {
    if (!isCommentSectionHeading(result[index])) continue;
    let end = index + 1;
    while (end < result.length && !isSectionBoundary(result[end])) end += 1;
    const section = result.slice(index + 1, end);
    const groups: unknown[][] = [];
    let current: unknown[] = [];
    for (const node of section) {
      if (isDiscussionHeading(node) && current.length > 0) {
        groups.push(current);
        current = [];
      }
      current.push(node);
    }
    if (current.length > 0) groups.push(current);
    groups.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const sorted = groups.flat();
    result.splice(index + 1, section.length, ...sorted);
    index += sorted.length;
  }
  return result;
}

// Ignore random editor IDs while keeping references between table rows, columns and merges.
export interface DocumentMark {
  path: string;
  type: string;
  label: string;
  hash: string;
}

function normalizedRoot(value: unknown): unknown[] {
  const root = Array.isArray(value)
    ? value
    : (value as { children?: unknown } | undefined)?.children;
  if (!Array.isArray(root) || root.length === 0)
    throw new MigrationInterruption("BODY_UNREADABLE", "无法读回Doca正文");
  const stableRoot = root.filter((node) => !isMigrationFooter(node));
  if (stableRoot.length === 0)
    throw new MigrationInterruption("BODY_UNREADABLE", "无法读回Doca正文");
  const ids = new Map<string, number>();
  function remember(value: unknown): void {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach(remember);
      return;
    }
    const node = value as Record<string, unknown>;
    if (typeof node.id === "string") ids.set(node.id, ids.size + 1);
    for (const key of Object.keys(node).sort()) remember(node[key]);
  }
  remember(stableRoot);
  function normalize(value: unknown, key = ""): unknown {
    if (
      typeof value === "string" &&
      ["rowId", "columnId", "rowIds", "columnIds"].includes(key)
    )
      return ids.get(value) ?? value;
    if (!value || typeof value !== "object") return value;
    if (Array.isArray(value)) {
      // Doca normalizes an empty children array to one empty text leaf.
      if (key === "children" && value.length === 0) return [{ text: "" }];
      const children = value.map((child) => normalize(child, key));
      return key === "children" ? mergeAdjacentText(children) : children;
    }
    const node = value as Record<string, unknown>;
    const media =
      node.type === "image" ||
      node.type === "video" ||
      node.type === "attachment";
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key, val]) => key !== "id" && val !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, val]) => [
          key,
          // Asset ids/paths are rewritten by the host, but a missing path is
          // still a real loss of media and must not be normalized away.
          media && key === "path" ? "<asset>" : normalize(val, key),
        ]),
    );
  }
  return normalize(stableRoot) as unknown[];
}

export function documentDigest(value: unknown): string {
  return digest(canonicalizeCommentOrder(normalizedRoot(value)));
}

/** Visible text length after the same normalization used by the digest. */
export function documentTextLength(value: unknown): number {
  let total = 0;
  const walk = (nodes: unknown[]): void => {
    for (const item of nodes) {
      if (!item || typeof item !== "object") continue;
      const node = item as Record<string, unknown>;
      if (typeof node.text === "string") total += node.text.length;
      if (Array.isArray(node.children)) walk(node.children);
    }
  };
  walk(normalizedRoot(value));
  return total;
}

function textPreview(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const children = (value as { children?: unknown }).children;
  if (!Array.isArray(children)) return "";
  return children
    .map((child) =>
      child && typeof child === "object" && "text" in child
        ? String((child as { text?: unknown }).text ?? "")
        : "",
    )
    .join("")
    .replace(/\s+/g, " ")
    .slice(0, 40);
}

export function documentMarks(value: unknown): DocumentMark[] {
  const root = canonicalizeCommentOrder(normalizedRoot(value));
  const marks: DocumentMark[] = [];
  const walk = (nodes: unknown[], prefix: string): void => {
    nodes.forEach((node, index) => {
      if (!node || typeof node !== "object") return;
      const path = prefix ? `${prefix}.${index}` : String(index);
      const record = node as Record<string, unknown>;
      const { children, ...rest } = record;
      marks.push({
        path,
        type: String(record.type ?? "text"),
        label: textPreview(record),
        hash: digest(rest),
      });
      if (Array.isArray(children)) walk(children, path);
    });
  };
  walk(root, "");
  return marks;
}

export function firstMarkDifference(
  expected: readonly DocumentMark[],
  actual: readonly DocumentMark[],
): string | undefined {
  const actualByPath = new Map(actual.map((mark) => [mark.path, mark]));
  for (const mark of expected) {
    const found = actualByPath.get(mark.path);
    if (!found)
      return `节点 ${mark.path}（${mark.type}${mark.label ? `：${mark.label}` : ""}）读回缺失`;
    if (found.hash !== mark.hash)
      return `节点 ${mark.path}（${mark.type}${mark.label ? `：${mark.label}` : ""}）内容不一致`;
  }
  for (const mark of actual) {
    if (!expected.some((item) => item.path === mark.path))
      return `读回多出节点 ${mark.path}（${mark.type}${mark.label ? `：${mark.label}` : ""}）`;
  }
  return undefined;
}
