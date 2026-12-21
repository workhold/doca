import { assertFeishuBlockIntegrity } from "./block-integrity.js";
import type { EditorDocument, EditorNode, FeishuBlock } from "../types.js";
import { embeddedSheetMarker } from "./embedded.js";
import { inlineLinkNode } from "./inline.js";

const ALIGN: Record<number, "left" | "center" | "right"> = {
  1: "left",
  2: "center",
  3: "right",
};

function newId(): string {
  return crypto.randomUUID();
}

function paragraph(
  text: string,
  extra: Record<string, unknown> = {},
): EditorNode {
  return paragraphNodes([{ text }], extra);
}

function paragraphNodes(
  children: readonly unknown[],
  extra: Record<string, unknown> = {},
): EditorNode {
  return {
    id: newId(),
    type: "paragraph",
    // Doca normalizes empty children to one empty text leaf.
    children: children.length > 0 ? [...children] : [{ text: "" }],
    ...extra,
  };
}

function headingNodes(
  level: number,
  children: readonly unknown[],
): EditorNode {
  return paragraphNodes(children, {
    title: `h${Math.min(Math.max(level, 1), 5)}`,
  });
}

function codeBlock(language: string, code: string): EditorNode {
  return {
    id: newId(),
    type: "code-block",
    language,
    code,
    children: [{ text: code }],
  };
}

type TextElement = {
  text_run?: {
    content?: string;
    text?: string;
    text_element_style?: {
      link?: { url?: string };
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      strikethrough?: boolean;
      inline_code?: boolean;
    };
  };
  person?: { name?: string; user_id?: string };
  mention_user?: { name?: string; user_id?: string };
  mention_doc?: {
    title?: string;
    url?: string;
    token?: string;
    obj_type?: number | string;
  };
  docs_link?: { title?: string; url?: string };
  equation?: { content?: string };
};

type InlineNode = { text: string } | EditorNode;

function decodeUrl(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

function safeUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const decoded = decodeUrl(url.trim());
  return /^(https?:|mailto:|#|\/)/i.test(decoded) ? decoded : undefined;
}

/** Preserves inline links (including Feishu doc mentions) as real link nodes. */
function elementInline(element: TextElement): InlineNode[] {
  if (element.text_run) {
    const text = element.text_run.text ?? element.text_run.content ?? "";
    if (!text) return [];
    const style = element.text_run.text_element_style;
    const leaf = {
      text,
      ...(style?.bold === true ? { bold: true } : {}),
      ...(style?.italic === true ? { italic: true } : {}),
      ...(style?.underline === true ? { underline: true } : {}),
      ...(style?.strikethrough === true ? { strikethrough: true } : {}),
      ...(style?.inline_code === true ? { code: true } : {}),
    };
    const url = safeUrl(style?.link?.url);
    return url ? [{ ...inlineLinkNode(url, text), children: [leaf] }] : [leaf];
  }
  if (element.person) {
    const name = element.person.name?.trim();
    return [{ text: name ? `@${name}` : "@" }];
  }
  if (element.mention_user) {
    const name = element.mention_user.name?.trim();
    return [{ text: name ? `@${name}` : "@" }];
  }
  if (element.mention_doc) {
    const url = safeUrl(element.mention_doc.url);
    const title = element.mention_doc.title?.trim();
    if (url) return [inlineLinkNode(url, title || url)];
    return title ? [{ text: title }] : [];
  }
  if (element.docs_link) {
    const url = safeUrl(element.docs_link.url);
    const title = element.docs_link.title?.trim();
    if (url) return [inlineLinkNode(url, title || url)];
    return title ? [{ text: title }] : [];
  }
  if (element.equation?.content) return [{ text: element.equation.content }];
  return [];
}

function textOfNode(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const value = node as { text?: unknown; children?: unknown };
  if (typeof value.text === "string") return value.text;
  if (Array.isArray(value.children))
    return value.children.map(textOfNode).join("");
  return "";
}

const TEXT_KEYS = [
  "text",
  "heading1",
  "heading2",
  "heading3",
  "heading4",
  "heading5",
  "heading6",
  "heading7",
  "heading8",
  "heading9",
  "bullet",
  "ordered",
  "code",
  "todo",
  "quote",
];

function inlineChildren(block: FeishuBlock): InlineNode[] {
  for (const key of TEXT_KEYS) {
    const value = block[key] as { elements?: TextElement[] } | undefined;
    if (value?.elements)
      return value.elements.flatMap((element) => elementInline(element));
  }
  return [];
}

function textOf(block: FeishuBlock): string {
  return inlineChildren(block).map(textOfNode).join("");
}

function listParagraphNodes(
  children: readonly unknown[],
  style: "ul" | "ol" | "checkbox",
  depth: number,
  checked = false,
): EditorNode {
  return {
    id: newId(),
    type: "paragraph",
    list: style,
    indentation: depth,
    ...(style === "checkbox" ? { checked } : {}),
    children: [...children],
  };
}

/**
 * Doca table cells render best as plain paragraphs. Flatten list-marked
 * paragraphs to visible bullet prefixes so nested Feishu cell bullet content
 * is not dropped when a list node is not supported inside a table cell.
 */
function tableCellChild(node: EditorNode): EditorNode {
  if (node.type !== "paragraph" || !node.list) return node;
  const depth = Number(node.indentation ?? 0);
  const prefix =
    node.list === "ol"
      ? "1. "
      : node.list === "checkbox"
        ? node.checked === true
          ? "☑ "
          : "☐ "
        : depth > 0
          ? "  ◦ "
          : "• ";
  const { list: _list, indentation: _indentation, checked: _checked, listOrder: _order, ...rest } = node;
  return {
    ...rest,
    children: [{ text: prefix }, ...(Array.isArray(node.children) ? node.children : [])],
  };
}

function tableNode(
  block: FeishuBlock,
  blocks: ReadonlyMap<string, FeishuBlock>,
): EditorNode | undefined {
  const table = block["table"] as
    | {
        cells?: string[];
        property?: {
          column_size?: number;
          column_width?: number[];
          merge_info?: { row_span?: number; col_span?: number }[];
        };
      }
    | undefined;
  if (!table?.property?.column_size) return undefined;
  const columnSize = table.property.column_size;
  const cellIds = table.cells ?? block.children ?? [];
  if (!columnSize || cellIds.length === 0) return undefined;

  const columnWidths = table.property.column_width ?? [];
  const columns = Array.from({ length: columnSize }, (_, index) => ({
    id: newId(),
    width: columnWidths[index] ?? 180,
  }));
  const columnIds = columns.map((column) => column.id);

  const rowIds: string[] = [];
  const rows: EditorNode[] = [];
  for (let start = 0; start < cellIds.length; start += columnSize) {
    const rowId = newId();
    const cells: EditorNode[] = [];
    for (let column = 0; column < columnSize; column += 1) {
      const cellBlock = blocks.get(cellIds[start + column] ?? "");
      const children = renderChildren(cellBlock?.children ?? [], blocks, 0).map(
        (node) =>
          node.type === "table" ? paragraph("（嵌套表格，未迁移）") : tableCellChild(node),
      );
      cells.push({
        id: newId(),
        type: "table-cell",
        rowId,
        columnId: columnIds[column],
        children: children.length > 0 ? children : [paragraph("")],
      });
    }
    rowIds.push(rowId);
    rows.push({ id: rowId, type: "table-row", children: cells });
  }

  const merges: Record<string, unknown>[] = [];
  const mergeInfo = table.property.merge_info ?? [];
  for (let index = 0; index < mergeInfo.length; index += 1) {
    const span = mergeInfo[index];
    if (!span || ((span.row_span ?? 1) <= 1 && (span.col_span ?? 1) <= 1))
      continue;
    const row = Math.floor(index / columnSize);
    const column = index % columnSize;
    const rowSpan = Math.min(span.row_span ?? 1, rowIds.length - row);
    const colSpan = Math.min(span.col_span ?? 1, columnSize - column);
    merges.push({
      id: newId(),
      rowIds: rowIds.slice(row, row + rowSpan),
      columnIds: columnIds.slice(column, column + colSpan),
    });
  }

  return { id: newId(), type: "table", columns, merges, children: rows };
}

function imageNode(block: FeishuBlock): EditorNode | undefined {
  const image = block["image"] as
    { token?: string; width?: number; height?: number } | undefined;
  if (!image?.token) return undefined;
  return {
    id: newId(),
    type: "image",
    path: `feishu-media:${image.token}`,
    alt: "图片",
    width: image.width,
    height: image.height,
    children: [{ text: "" }],
  };
}

function mediaTokenOf(block: FeishuBlock): string | undefined {
  for (const key of ["video", "audio", "file", "media"]) {
    const value = block[key] as
      | { token?: string; file_token?: string; name?: string }
      | undefined;
    const token = value?.file_token ?? value?.token;
    if (token) return token;
  }
  return undefined;
}

function videoNode(block: FeishuBlock): EditorNode | undefined {
  const token = mediaTokenOf(block);
  const media = block["video"] as { name?: string } | undefined;
  if (!token) return undefined;
  return {
    id: newId(),
    type: "video",
    path: `feishu-video:${token}`,
    ...(media?.name ? { name: media.name } : {}),
    children: [{ text: "" }],
  };
}

function audioNode(block: FeishuBlock): EditorNode | undefined {
  const token = mediaTokenOf(block);
  if (!token) return undefined;
  return {
    id: newId(),
    type: "attachment",
    name: "音频",
    path: `feishu-file:${token}`,
    children: [{ text: "" }],
  };
}

function attachmentNode(block: FeishuBlock): EditorNode | undefined {
  const file = block["file"] as
    { token?: string; file_token?: string; name?: string } | undefined;
  const token = file?.file_token ?? file?.token;
  if (!token) return undefined;
  return {
    id: newId(),
    type: "attachment",
    name: file?.name ?? "附件",
    path: `feishu-file:${token}`,
    children: [{ text: "" }],
  };
}

function diagramSource(block: FeishuBlock): string | undefined {
  const addOns = block["add_ons"] as { record?: string } | undefined;
  if (!addOns?.record) return undefined;
  try {
    const record = JSON.parse(addOns.record) as { data?: unknown };
    const data = typeof record.data === "string" ? record.data : undefined;
    if (!data) return undefined;
    return /^(flowchart|sequenceDiagram|graph\s|gantt|classDiagram|stateDiagram|erDiagram|mindmap|timeline)/m.test(
      data.trim(),
    )
      ? data
      : undefined;
  } catch {
    return undefined;
  }
}

function alignOf(block: FeishuBlock): Record<string, unknown> {
  const text = block["text"] as { style?: { align?: number } } | undefined;
  const align = text?.style?.align;
  return align && ALIGN[align] ? { align: ALIGN[align] } : {};
}

function renderChildren(
  ids: readonly string[],
  blocks: ReadonlyMap<string, FeishuBlock>,
  depth: number,
): EditorNode[] {
  return ids.flatMap((id) => renderBlock(id, blocks, depth));
}

function renderBlock(
  blockId: string,
  blocks: ReadonlyMap<string, FeishuBlock>,
  depth: number,
): EditorNode[] {
  const block = blocks.get(blockId);
  if (!block) return [];
  const type = block.block_type;
  const text = textOf(block);
  const inline = inlineChildren(block);
  const hasText = inline.length > 0 && text.trim().length > 0;

  if (type === 2) {
    return hasText ? [paragraphNodes(inline, alignOf(block))] : [];
  }
  if (type >= 3 && type <= 11) {
    return hasText ? [headingNodes(type - 2, inline)] : [];
  }
  if (type === 12 || type === 13) {
    const nodes: EditorNode[] = [
      listParagraphNodes(inline, type === 12 ? "ul" : "ol", depth),
    ];
    for (const childId of block.children ?? []) {
      nodes.push(...renderBlock(childId, blocks, depth + 1));
    }
    return nodes;
  }
  if (type === 14) return [codeBlock("text", text)];
  if (type === 15 || type === 34) {
    return renderChildren(block.children ?? [], blocks, depth + 1).map(
      (node) => (node.type === "paragraph" ? { ...node, quote: true } : node),
    );
  }
  if (type === 17) {
    const todo = block["todo"] as { style?: { done?: boolean } } | undefined;
    return [
      listParagraphNodes(inline, "checkbox", depth, todo?.style?.done === true),
    ];
  }
  if (type === 19) {
    const children = renderChildren(block.children ?? [], blocks, depth + 1);
    if (hasText) children.unshift(paragraphNodes(inline, { quote: true }));
    return children.map((node) =>
      node.type === "paragraph" ? { ...node, quote: true } : node,
    );
  }
  if (type === 22)
    return [{ id: newId(), type: "divider", children: [{ text: "" }] }];
  if (type === 31) {
    const table = tableNode(block, blocks);
    return table ? [table] : [paragraph("（表格结构缺失，未迁移）")];
  }
  if (type === 27) {
    const image = imageNode(block);
    return image ? [image] : [paragraph("（图片缺少素材 token，未迁移）")];
  }
  if (type === 23) {
    const attachment = attachmentNode(block);
    return attachment
      ? [attachment]
      : [paragraph("（附件缺少素材 token，未迁移）")];
  }
  if (type === 40) {
    const source = diagramSource(block);
    return source
      ? [codeBlock("mermaid", source)]
      : [paragraph("（未识别扩展组件，未迁移）")];
  }
  if (type === 43) {
    const board = block["board"] as { token?: string } | undefined;
    return board?.token
      ? [
          {
            id: newId(),
            type: "image",
            path: `feishu-board:${board.token}`,
            alt: "画板",
            children: [{ text: "" }],
          },
        ]
      : [paragraph("（画板，未迁移）")];
  }
  if (type === 30) {
    const sheet = block["sheet"] as { token?: string } | undefined;
    if (!sheet?.token) return [paragraph("（内嵌电子表格，未迁移）")];
    // `link` is inline in Doca: keep the marker inside a paragraph so the
    // worker can replace it after exporting the spreadsheet.
    return [
      {
        id: newId(),
        type: "paragraph",
        children: [
          {
            id: newId(),
            type: "link",
            url: embeddedSheetMarker(sheet.token),
            children: [{ text: "内嵌电子表格（待迁移）" }],
          },
        ],
      },
    ];
  }
  if (type === 18) return [paragraph("（多维表格，未迁移）")];
  if (type === 24) {
    // block_type 24 is grid; some exports also carry an audio payload.
    if (block["audio"])
      return [audioNode(block) ?? paragraph("（音频缺少素材 token，未迁移）")];
    return renderChildren(block.children ?? [], blocks, depth);
  }
  if (type === 25) {
    // block_type 25 is grid_column; some exports also carry a video payload.
    if (block["video"])
      return [videoNode(block) ?? paragraph("（视频缺少素材 token，未迁移）")];
    return renderChildren(block.children ?? [], blocks, depth);
  }
  if (type === 33) {
    return renderChildren(block.children ?? [], blocks, depth);
  }

  const children = renderChildren(block.children ?? [], blocks, depth);
  if (children.length > 0) return children;
  return [paragraph(`（未迁移的块类型 ${type}）`)];
}

function collectById(blocks: readonly FeishuBlock[]): Map<string, FeishuBlock> {
  const map = new Map<string, FeishuBlock>();
  for (const block of blocks) {
    if (block?.block_id) map.set(block.block_id, block);
  }
  return map;
}

export function blocksToEditorDocument(
  blocks: readonly FeishuBlock[],
): EditorDocument {
  assertFeishuBlockIntegrity(blocks);
  const byId = collectById(blocks);
  const root = blocks.find((block) => block.block_type === 1);
  if (!root) throw new Error("飞书文档缺少根 block（page）");
  return {
    schemaVersion: 2,
    children: renderChildren(root.children ?? [], byId, 0),
  };
}

/** First heading/paragraph text, capped to the Doca title column (160). */
export function titleFromBlocks(
  blocks: readonly FeishuBlock[],
  fallback = "未命名",
): string {
  const byId = collectById(blocks);
  const root = blocks.find((block) => block.block_type === 1);
  const queue = [...(root?.children ?? [])];
  while (queue.length > 0) {
    const block = byId.get(queue.shift()!);
    if (!block) continue;
    const text = textOf(block).trim();
    if (text) return text.slice(0, 160);
    queue.push(...(block.children ?? []));
  }
  return fallback.slice(0, 160);
}



/** Injects resolved display names into mention_user elements before conversion. */
export function withMentionNames(
  blocks: readonly FeishuBlock[],
  names: Readonly<Record<string, string>>,
): FeishuBlock[] {
  return blocks.map((block) => {
    const copy = { ...block } as Record<string, unknown>;
    for (const key of TEXT_KEYS) {
      const value = copy[key] as { elements?: TextElement[] } | undefined;
      if (!value?.elements) continue;
      copy[key] = {
        ...value,
        elements: value.elements.map((element) => {
          const mention = element.mention_user;
          const id = mention?.user_id;
          if (!mention || mention.name || !id || !names[id]) return element;
          return { ...element, mention_user: { ...mention, name: names[id] } };
        }),
      };
    }
    return copy as FeishuBlock;
  });
}

export function mentionUserIds(blocks: readonly FeishuBlock[]): string[] {
  const ids = new Set<string>();
  for (const block of blocks) {
    for (const key of TEXT_KEYS) {
      const value = block[key] as { elements?: TextElement[] } | undefined;
      for (const element of value?.elements ?? []) {
        const id = element.mention_user?.user_id;
        if (id) ids.add(id);
      }
    }
  }
  return [...ids];
}
