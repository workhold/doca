import { blocksToEditorDocument, titleFromBlocks } from "./convert/blocks.js";
import { commentsToNodes, type CommentRecord } from "./convert/comments.js";
import { notesSectionNodes } from "./convert/notes.js";
import type {
  CommentBundle,
  EditorDocument,
  FeishuBlock,
  NameMap,
} from "./types.js";

export interface MigrationDocumentInput {
  blocks: readonly FeishuBlock[];
  comments?: CommentBundle;
  names?: NameMap;
  fallbackTitle?: string;
  notes?: readonly { title: string; url?: string }[];
}

export interface MigrationDocument {
  title: string;
  document: EditorDocument;
  commentCount: number;
  comments: CommentRecord[];
}

/** Doca rejects one-shot imports whose JSON exceeds 768 KiB. */
import { CONFIG } from "./config.js";

export const MAX_INITIAL_IMPORT_BYTES = CONFIG.maxInitialImportBytes;

export function documentByteSize(document: EditorDocument): number {
  return Buffer.byteLength(JSON.stringify(document), "utf8");
}

/**
 * Build one rich_text document from blocks plus the historical comment section.
 * Comments are rendered into the body, so deleting the plugin mapping tables
 * never removes them from the document.
 */
export function buildMigrationDocument(
  input: MigrationDocumentInput,
): MigrationDocument {
  const document = blocksToEditorDocument(input.blocks);
  const fallbackTitle = input.fallbackTitle?.trim();
  const title = fallbackTitle
    ? fallbackTitle.slice(0, 160)
    : titleFromBlocks(input.blocks, "未命名");
  // Doca derives resources.title from the first node's plain text (200 chars)
  // while the column is varchar(160); always start with a short h1.
  const first = document.children[0] as
    { title?: string; children?: { text?: string }[] } | undefined;
  const hasTitle =
    first?.title === "h1" && first.children?.[0]?.text?.trim() === title;
  if (!hasTitle) {
    document.children.unshift({
      id: crypto.randomUUID(),
      type: "paragraph",
      title: "h1",
      children: [{ text: title }],
    });
  }
  const commentCount =
    (input.comments?.whole.length ?? 0) + (input.comments?.partial.length ?? 0);
  if (input.notes && input.notes.length > 0) {
    document.children.push(...notesSectionNodes(input.notes));
  }
  let comments: CommentRecord[] = [];
  if (input.comments && commentCount > 0) {
    const rendered = commentsToNodes(input.comments, input.names ?? {});
    // Comments stay at the bottom of the same document, after the notes that
    // describe unsupported source content. They are never a separate document.
    document.children.push(...rendered.nodes);
    comments = rendered.records;
  }
  if (documentByteSize(document) > MAX_INITIAL_IMPORT_BYTES) {
    throw new Error(
      `转换后的文档超过 Doca 的 ${Math.round(MAX_INITIAL_IMPORT_BYTES / 1024)} KB 初始导入上限，请拆分飞书文档后重试`,
    );
  }
  return { title, document, commentCount, comments };
}
