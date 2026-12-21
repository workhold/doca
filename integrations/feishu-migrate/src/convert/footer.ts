import { inlineLinkNode } from "./inline.js";
import { formatMigrationTime } from "./time.js";
import type { EditorDocument, EditorNode } from "../types.js";

export interface MigrationFooterInput {
  sourceUrl?: string;
  sourceToken: string;
  migratedAt: string;
  toolName?: string;
  notes?: readonly { title: string; url?: string }[];
}

/**
 * Appends the migration notice at the very bottom of the document:
 * tool name, local migration time and the original Feishu URL.
 *
 * `link` is an inline node in the Doca editor; it must sit inside a
 * paragraph's children (with an id) or the footer shows an empty line.
 */
export function appendMigrationFooter(
  document: EditorDocument,
  input: MigrationFooterInput,
): void {
  const tool = input.toolName ?? "飞书迁移工具";
  document.children.push({
    id: crypto.randomUUID(),
    type: "paragraph",
    children: [
      {
        text: `本文档由${tool}自动迁移，迁移时间：${formatMigrationTime(input.migratedAt)}`,
      },
    ],
  } satisfies EditorNode);

  if (input.sourceUrl && /^https?:\/\//i.test(input.sourceUrl)) {
    document.children.push({
      id: crypto.randomUUID(),
      type: "paragraph",
      children: [{ text: "原文档：" }, inlineLinkNode(input.sourceUrl)],
    } satisfies EditorNode);
    appendMigrationStatus(document, input.notes ?? []);
    return;
  }

  document.children.push({
    id: crypto.randomUUID(),
    type: "paragraph",
    children: [{ text: `原文档：飞书 token ${input.sourceToken}` }],
  } satisfies EditorNode);
  appendMigrationStatus(document, input.notes ?? []);
}

function appendMigrationStatus(
  document: EditorDocument,
  notes: readonly { title: string; url?: string }[],
): void {
  document.children.push({
    id: crypto.randomUUID(),
    type: "paragraph",
    title: "h2",
    children: [{ text: "迁移情况（飞书迁移）" }],
  } satisfies EditorNode);
  if (notes.length === 0) {
    document.children.push({
      id: crypto.randomUUID(),
      type: "paragraph",
      children: [{ text: "未发现未迁移内容。" }],
    } satisfies EditorNode);
    appendVerifyNotice(document);
    return;
  }
  document.children.push({
    id: crypto.randomUUID(),
    type: "paragraph",
    children: [{ text: `未迁移 ${notes.length} 项：` }],
  } satisfies EditorNode);
  for (const note of notes) {
    document.children.push({
      id: crypto.randomUUID(),
      type: "paragraph",
      children: [
        { text: `- ${note.title}` },
        ...(note.url && /^https?:\/\//i.test(note.url)
          ? [{ text: " " }, inlineLinkNode(note.url)]
          : []),
      ],
    } satisfies EditorNode);
  }
  appendVerifyNotice(document);
}

function appendVerifyNotice(document: EditorDocument): void {
  document.children.push({
    id: crypto.randomUUID(),
    type: "paragraph",
    children: [
      {
        text: "系统已完成迁移和自动校验；如正文与源文档存在差异，以源文档为准。",
      },
    ],
  } satisfies EditorNode);
}
