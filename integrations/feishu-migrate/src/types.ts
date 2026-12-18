/** Minimal Feishu docx block model needed by the converter. */
export interface FeishuBlock {
  block_id: string;
  block_type: number;
  parent_id?: string;
  children?: string[];
  [key: string]: unknown;
}

export interface TextRun {
  text_run?: { content?: string; text?: string };
  person?: { name?: string; user_id?: string };
  mention_user?: { name?: string; user_id?: string };
  mention_doc?: { title?: string };
  docs_link?: { title?: string; url?: string };
  equation?: { content?: string };
}

export interface TextElements {
  elements?: TextRun[];
}

/** Slate-like editor document accepted by Doca rich_text import. */
export interface EditorDocument {
  schemaVersion: 2;
  children: EditorNode[];
}

export type EditorNode = Record<string, unknown> & {
  id: string;
  type: string;
  children: unknown[];
};

export interface FeishuCommentReply {
  reply_id: string;
  user_id: string;
  create_time?: number;
  content?: TextElements;
  extra?: { image_list?: string[] };
}

export interface FeishuComment {
  comment_id: string;
  user_id: string;
  create_time?: number;
  update_time?: number;
  is_whole?: boolean;
  is_solved?: boolean;
  solver_user_id?: string;
  quote?: string;
  reply_list?: {
    replies?: FeishuCommentReply[];
    has_more?: boolean;
    page_token?: string;
  };
}

export interface CommentBundle {
  whole: FeishuComment[];
  partial: FeishuComment[];
  incompleteReplyThreads?: number;
}

export type NameMap = Readonly<Record<string, string>>;
