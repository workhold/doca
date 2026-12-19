import { formatLocalTime } from "./time.js";
import type {
  CommentBundle,
  EditorNode,
  FeishuComment,
  FeishuCommentReply,
  NameMap,
} from "../types.js";

function newId(): string {
  return crypto.randomUUID();
}

function paragraph(
  text: string,
  extra: Record<string, unknown> = {},
): EditorNode {
  return { id: newId(), type: "paragraph", children: [{ text }], ...extra };
}

function heading(level: number, text: string): EditorNode {
  return paragraph(text, { title: `h${level}` });
}

function nameOf(openId: string | undefined, names: NameMap): string {
  if (!openId) return "未知用户";
  return names[openId]?.trim() || "未解析用户";
}

type CommentElement = {
  text_run?: { content?: string; text?: string };
  person?: { name?: string; user_id?: string };
  docs_link?: { title?: string; url?: string };
  mention_doc?: { title?: string; url?: string };
  mention_user?: { name?: string; user_id?: string };
};

function elementText(element: CommentElement): string {
  if (element.text_run)
    return element.text_run.text ?? element.text_run.content ?? "";
  if (element.person) {
    const name = element.person.name?.trim();
    return name ? `@${name}` : "@";
  }
  if (element.mention_user) {
    const name = element.mention_user.name?.trim();
    return name ? `@${name}` : "@";
  }
  const link = element.docs_link ?? element.mention_doc;
  if (link) {
    const title = link.title?.trim() || link.url || "文档";
    // Comments are plain text; keep the target URL readable instead of
    // dropping it behind the document title.
    return link.url && link.url !== title ? `${title}（${link.url}）` : title;
  }
  return "";
}

function replyText(reply: FeishuCommentReply): string {
  const text = ((reply.content?.elements as CommentElement[] | undefined) ?? [])
    .map(elementText)
    .join("")
    .trim();
  const images = reply.extra?.image_list ?? [];
  if (images.length > 0) {
    return `${text ? `${text}；` : ""}图片 ${images.length} 张`;
  }
  return text || "（空）";
}

function byTime(a: FeishuComment, b: FeishuComment): number {
  return (a.create_time ?? 0) - (b.create_time ?? 0);
}

function commentNodes(
  comment: FeishuComment,
  displayNo: number,
  names: NameMap,
  withQuote: boolean,
): EditorNode[] {
  const nodes: EditorNode[] = [heading(3, `讨论 ${displayNo}`)];
  if (withQuote && comment.quote?.trim()) {
    nodes.push(paragraph(`关联原文：${comment.quote.trim()}`, { quote: true }));
  }
  nodes.push(paragraph(`发起人：${nameOf(comment.user_id, names)}`));
  nodes.push(paragraph(`状态：${comment.is_solved ? "已解决" : "未解决"}`));
  if (comment.create_time) {
    nodes.push(
      paragraph(
        `时间：${formatLocalTime(new Date(comment.create_time * 1000))}`,
      ),
    );
  }
  const replies = [...(comment.reply_list?.replies ?? [])].sort(
    (a, b) => (a.create_time ?? 0) - (b.create_time ?? 0),
  );
  for (const reply of replies) {
    nodes.push(
      paragraph(`${nameOf(reply.user_id, names)}：${replyText(reply)}`, {
        indentation: 1,
      }),
    );
  }
  return nodes;
}

/**
 * Build the "historical comments" section. Comment ids stay in the mapping
 * table; unresolved authors are shown without exposing open_ids.
 */
export interface CommentRecord {
  sourceCommentId: string;
  displayNo: number;
  isWhole: boolean;
  isSolved: boolean;
  solverOpenId?: string;
  authorOpenId: string;
  authorName?: string;
  quoteContent?: string;
  replyCnt: number;
  commentTime?: string;
}

export interface CommentRenderResult {
  nodes: EditorNode[];
  records: CommentRecord[];
}

export function commentsToNodes(
  bundle: CommentBundle,
  names: NameMap,
): CommentRenderResult {
  const nodes: EditorNode[] = [];
  const records: CommentRecord[] = [];
  const whole = [...bundle.whole].sort(byTime);
  const partial = [...bundle.partial].sort(byTime);
  let displayNo = 0;

  const record = (
    comment: FeishuComment,
    no: number,
    wholeComment: boolean,
  ) => {
    records.push({
      sourceCommentId: comment.comment_id,
      displayNo: no,
      isWhole: wholeComment,
      isSolved: comment.is_solved === true,
      ...(comment.solver_user_id
        ? { solverOpenId: comment.solver_user_id }
        : {}),
      authorOpenId: comment.user_id,
      ...(names[comment.user_id] ? { authorName: names[comment.user_id] } : {}),
      ...(comment.quote ? { quoteContent: comment.quote } : {}),
      replyCnt: comment.reply_list?.replies?.length ?? 0,
      ...(comment.create_time
        ? { commentTime: new Date(comment.create_time * 1000).toISOString() }
        : {}),
    });
  };

  if (whole.length > 0) {
    nodes.push(heading(2, "历史评论（飞书迁移）"));
    for (const comment of whole) {
      const no = ++displayNo;
      record(comment, no, true);
      nodes.push(...commentNodes(comment, no, names, false));
    }
  }
  if (partial.length > 0) {
    nodes.push(heading(2, "局部评论（飞书迁移）"));
    for (const comment of partial) {
      const no = ++displayNo;
      record(comment, no, false);
      nodes.push(...commentNodes(comment, no, names, true));
    }
  }
  return { nodes, records };
}

export function countComments(bundle: CommentBundle): number {
  return bundle.whole.length + bundle.partial.length;
}
