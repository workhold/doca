import { inlineLinkNode } from "./inline.js";
import type { EditorDocument, EditorNode } from "../types.js";

export interface UnsupportedNote {
  title: string;
  url?: string;
}

function noteNodes(notes: readonly UnsupportedNote[]): EditorNode[] {
  return notes.map((note) => ({
    id: crypto.randomUUID(),
    type: "paragraph",
    children: [
      { text: `- ${note.title}` },
      ...(note.url && /^https?:\/\//i.test(note.url)
        ? [{ text: " " }, inlineLinkNode(note.url)]
        : []),
    ],
  }));
}

/** The "未迁移内容（飞书迁移）" section shared by document conversion and worker. */
export function notesSectionNodes(
  notes: readonly UnsupportedNote[],
): EditorNode[] {
  if (notes.length === 0) return [];
  return [
    {
      id: crypto.randomUUID(),
      type: "paragraph",
      title: "h2",
      children: [{ text: "未迁移内容（飞书迁移）" }],
    },
    ...noteNodes(notes),
  ];
}

function serialized(node: EditorNode): string {
  return JSON.stringify(node);
}

function isHeading(node: EditorNode): boolean {
  const title = (node as { title?: unknown }).title;
  return typeof title === "string" && /^h[1-9]$/.test(title);
}

function isNotesHeading(node: EditorNode): boolean {
  return isHeading(node) && serialized(node).includes("未迁移内容（飞书迁移）");
}

function isCommentsHeading(node: EditorNode): boolean {
  if (!isHeading(node)) return false;
  const text = serialized(node);
  return (
    text.includes("历史评论（飞书迁移）") ||
    text.includes("局部评论（飞书迁移）")
  );
}

function paragraphText(node: EditorNode): string {
  if (node.type !== "paragraph" || !Array.isArray(node.children)) return "";
  return node.children
    .map((child) =>
      child && typeof child === "object" && "text" in child
        ? String((child as { text?: unknown }).text ?? "")
        : "",
    )
    .join("");
}

function isFooterNotice(node: EditorNode): boolean {
  return /^本文档由.*自动迁移，迁移时间：/.test(paragraphText(node));
}

/**
 * Adds late-discovered unsupported notes (for example an embedded sheet whose
 * export failed after materialization) to an already converted document.
 *
 * Notes merge into the existing "未迁移内容" section, or a new section is
 * inserted before the historical comments and the migration footer. They must
 * never land after the footer or after the comments.
 */
export function appendUnmigratedNotes(
  content: unknown,
  notes: readonly UnsupportedNote[],
): unknown {
  if (notes.length === 0) return content;
  const document = content as EditorDocument | undefined;
  if (!document || !Array.isArray(document.children)) return content;
  const children = [...document.children];
  const sectionIndex = children.findIndex(isNotesHeading);
  if (sectionIndex >= 0) {
    let insertAt = children.length;
    for (let index = sectionIndex + 1; index < children.length; index += 1) {
      const node = children[index]!;
      if (isHeading(node) || isFooterNotice(node)) {
        insertAt = index;
        break;
      }
    }
    children.splice(insertAt, 0, ...noteNodes(notes));
  } else {
    const boundary = children.findIndex(
      (node) => isCommentsHeading(node) || isFooterNotice(node),
    );
    const insertAt = boundary >= 0 ? boundary : children.length;
    children.splice(insertAt, 0, ...notesSectionNodes(notes));
  }
  return { ...document, children };
}
