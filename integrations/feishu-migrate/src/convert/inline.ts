import type { EditorNode } from "../types.js";

/**
 * Doca treats `link` as an inline node. A top-level link block is ignored by
 * the editor, so links must live in a paragraph's `children` and carry an id.
 */
export function inlineLinkNode(url: string, text = url): EditorNode {
  return {
    id: crypto.randomUUID(),
    type: "link",
    url,
    children: [{ text }],
  };
}

export function paragraphWithLink(
  prefix: string,
  url: string,
  text = url,
): EditorNode {
  return {
    id: crypto.randomUUID(),
    type: "paragraph",
    children: [{ text: prefix }, inlineLinkNode(url, text)],
  };
}
