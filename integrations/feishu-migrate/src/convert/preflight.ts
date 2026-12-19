import type { EditorDocument } from "../types.js";

const SUPPORTED_NODE_TYPES = new Set([
  "paragraph",
  "code-block",
  "divider",
  "image",
  "video",
  "attachment",
  "table",
  "table-row",
  "table-cell",
  "link",
  "flowchart",
  "mindmap",
  "card",
  "columns",
  "column",
  "formula",
]);

const MEDIA_TYPES = new Set(["image", "video", "attachment"]);

/**
 * Pre-import checks for rich text. Catch structural mistakes before creating
 * the resource and importing; a later read-back mismatch is much harder to
 * repair because the initial import cannot be replaced through this plugin.
 */
export function contentIssues(content: unknown): string[] {
  const document = content as EditorDocument | undefined;
  if (!document || !Array.isArray(document.children))
    return ["正文缺少 children"];
  const issues: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    const type = node.type;
    if (typeof type === "string") {
      if (!SUPPORTED_NODE_TYPES.has(type) && !type.startsWith("custom:"))
        issues.push(`不支持的节点类型 ${type}`);
      if (MEDIA_TYPES.has(type)) {
        const path = node.path;
        if (typeof path !== "string" || !path || path.startsWith("feishu-"))
          issues.push(`${type} 素材尚未落盘（path 为空或仍是飞书 token）`);
      }
      if (type === "link") {
        if (typeof node.url !== "string" || !node.url)
          issues.push("link 缺少 url");
        if (!Array.isArray(node.children)) issues.push("link 缺少 children");
      }
      if (type === "table") {
        if (!Array.isArray(node.columns)) issues.push("table 缺少 columns");
        if (!Array.isArray(node.children)) issues.push("table 缺少 children");
      }
    }
    for (const child of Object.values(node)) visit(child);
  };
  visit(document.children);
  return [...new Set(issues)];
}
