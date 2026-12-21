import { describe, expect, it } from "vitest";
import { commentsToNodes, countComments } from "../src/convert/comments.js";
import type { CommentBundle } from "../src/types.js";

const bundle: CommentBundle = {
  whole: [
    {
      comment_id: "7716379220613237758",
      user_id: "ou_author",
      create_time: 1795244134,
      is_whole: true,
      is_solved: true,
      solver_user_id: "ou_solver",
      reply_list: {
        replies: [
          {
            reply_id: "r1",
            user_id: "ou_solver",
            content: { elements: [{ text_run: { text: "已处理" } }] },
          },
        ],
      },
    },
  ],
  partial: [
    {
      comment_id: "7710514846940285961",
      user_id: "ou_author",
      create_time: 1795244000,
      is_whole: false,
      is_solved: false,
      quote: "服务认证的事件补读能力",
      reply_list: {
        replies: [
          {
            reply_id: "r2",
            user_id: "ou_unknown",
            content: { elements: [{ text_run: { text: "这是什么" } }] },
            extra: { image_list: ["img-token"] },
          },
        ],
      },
    },
  ],
};

const names = { ou_author: "袁秀磊", ou_solver: "侯志远" };

describe("commentsToNodes", () => {
  const rendered = commentsToNodes(bundle, names);
  const nodes = rendered.nodes;
  const text = JSON.stringify(nodes);

  it("renders whole and partial sections", () => {
    expect(text).toContain("历史评论（飞书迁移）");
    expect(text).toContain("局部评论（飞书迁移）");
    expect(text).toContain("讨论 1");
  });

  it("renders status, authors and quotes", () => {
    expect(text).toContain("状态：已解决");
    expect(text).toContain("状态：未解决");
    expect(text).toContain("袁秀磊");
    expect(text).toContain("侯志远");
    expect(text).toContain("关联原文：服务认证的事件补读能力");
  });

  it("does not expose the open_id when the name is unknown", () => {
    expect(text).toContain("未解析用户");
    expect(text).not.toContain("ou_unknown");
  });

  it("renders replies with image counts", () => {
    expect(text).toContain("已处理");
    expect(text).toContain("图片 1 张");
  });

  it("renders @mentions in replies", () => {
    const nodes = commentsToNodes(
      {
        whole: [],
        partial: [
          {
            comment_id: "c-mention",
            user_id: "ou_author",
            is_whole: false,
            reply_list: {
              replies: [
                {
                  reply_id: "r",
                  user_id: "ou_author",
                  content: {
                    elements: [
                      { mention_user: { name: "侯志远", user_id: "ou_b" } },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
      names,
    );
    expect(JSON.stringify(nodes)).toContain("@侯志远");
  });

  it("orders replies by time", () => {
    const ordered = commentsToNodes(
      {
        whole: [
          {
            comment_id: "c9",
            user_id: "ou_author",
            is_whole: true,
            reply_list: {
              replies: [
                {
                  reply_id: "late",
                  user_id: "ou_a",
                  create_time: 20,
                  content: { elements: [{ text_run: { text: "后" } }] },
                },
                {
                  reply_id: "early",
                  user_id: "ou_a",
                  create_time: 10,
                  content: { elements: [{ text_run: { text: "先" } }] },
                },
              ],
            },
          },
        ],
        partial: [],
      },
      names,
    );
    const json = JSON.stringify(ordered);
    expect(json.indexOf("先")).toBeLessThan(json.indexOf("后"));
  });

  it("never renders internal comment ids", () => {
    expect(JSON.stringify(nodes)).not.toContain("7716379220613237758");
    expect(JSON.stringify(nodes)).not.toContain("7710514846940285961");
  });

  it("counts both comment types", () => {
    expect(countComments(bundle)).toBe(2);
    expect(countComments({ whole: [], partial: [] })).toBe(0);
  });
});

describe("comment time display", () => {
  it("renders comment times in the configured local time zone", () => {
    const text = JSON.stringify(commentsToNodes(bundle, names).nodes);
    expect(text).toContain("时间：2026-11-21 14:55");
    expect(text).not.toContain("2026-11-21T06:55:34.000Z");
  });
});

describe("document links in comments", () => {
  it("keeps the target URL readable", () => {
    const local = {
      whole: [
        {
          comment_id: "c-doc",
          user_id: "ou_author",
          is_whole: true,
          is_solved: false,
          reply_list: {
            replies: [
              {
                reply_id: "r-doc",
                user_id: "ou_author",
                content: {
                  elements: [
                    {
                      docs_link: {
                        title: "经营损益报表",
                        url: "https://example.feishu.cn/docx/doc-token",
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
      partial: [],
    };
    const text = JSON.stringify(commentsToNodes(local, names).nodes);
    expect(text).toContain(
      "经营损益报表（https://example.feishu.cn/docx/doc-token）",
    );
  });
});
