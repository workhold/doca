import { describe, expect, it, vi } from "vitest";
import { buildMigrationDocument, documentByteSize } from "../src/pipeline.js";
import type { FeishuBlock } from "../src/types.js";

const blocks: FeishuBlock[] = [
  { block_id: "page", block_type: 1, children: ["h", "p"] },
  {
    block_id: "h",
    block_type: 3,
    heading1: { elements: [{ text_run: { content: "周报" } }] },
  },
  {
    block_id: "p",
    block_type: 2,
    text: { elements: [{ text_run: { content: "正文" } }] },
  },
];

const comments = {
  whole: [
    {
      comment_id: "7710514846940285961",
      user_id: "ou_a",
      is_whole: true,
      is_solved: false,
      reply_list: {
        replies: [
          {
            reply_id: "r1",
            user_id: "ou_b",
            content: { elements: [{ text_run: { content: "收到" } }] },
          },
        ],
      },
    },
  ],
  partial: [],
};

describe("buildMigrationDocument", () => {
  it("prefers the source title over the first body heading", () => {
    const result = buildMigrationDocument({
      blocks,
      fallbackTitle: "资讯部周会2026W05",
    });
    expect(result.title).toBe("资讯部周会2026W05");
    expect(result.document.children[0]).toMatchObject({
      title: "h1",
      children: [{ text: "资讯部周会2026W05" }],
    });
  });

  it("puts unsupported source links at the top", () => {
    const result = buildMigrationDocument({
      blocks,
      notes: [
        {
          title: "需求表（bitable）",
          url: "https://example.feishu.cn/base/app-token",
        },
      ],
    });
    const json = JSON.stringify(result.document);
    expect(json).toContain("未迁移内容（飞书迁移）");
    expect(json).toContain("https://example.feishu.cn/base/app-token");
    const last = result.document.children.at(-1) as unknown as {
      type: string;
      children: { type?: string; url?: string; text?: string }[];
    };
    expect(last.type).toBe("paragraph");
    expect(
      last.children.find(
        (child) =>
          child.type === "link" &&
          child.url === "https://example.feishu.cn/base/app-token",
      ),
    ).toBeDefined();
    expect(
      result.document.children.every((node) => node.type !== "link"),
    ).toBe(true);
    expect(
      result.document.children.some(
        (node) => node.type === "paragraph" && node.title === "h2",
      ),
    ).toBe(true);
  });

  it("combines body and comments into one document", () => {
    const result = buildMigrationDocument({
      blocks,
      comments,
      names: { ou_a: "袁秀磊", ou_b: "侯志远" },
    });
    const json = JSON.stringify(result.document);
    expect(result.title).toBe("周报");
    expect(result.commentCount).toBe(1);
    expect(json).toContain("正文");
    expect(json).toContain("历史评论（飞书迁移）");
    expect(json).toContain("袁秀磊");
    expect(json).not.toContain("7710514846940285961");
    expect(result.comments).toHaveLength(1);
    expect(result.comments[0]).toMatchObject({ displayNo: 1, isWhole: true });

    // Comments are appended to the same document (not a new document) after
    // the body content.
    const children = result.document.children;
    const bodyIndex = children.findIndex((node) =>
      JSON.stringify(node).includes("正文"),
    );
    const commentIndex = children.findIndex((node) =>
      JSON.stringify(node).includes("历史评论（飞书迁移）"),
    );
    expect(commentIndex).toBeGreaterThan(bodyIndex);
    expect(
      children.filter((node) =>
        JSON.stringify(node).includes("历史评论（飞书迁移）"),
      ),
    ).toHaveLength(1);
  });

  it("keeps comments as the last content section after unsupported notes", () => {
    const result = buildMigrationDocument({
      blocks,
      comments,
      names: { ou_a: "袁秀磊", ou_b: "侯志远" },
      notes: [
        {
          title: "需求表（bitable）",
          url: "https://example.feishu.cn/base/app-token",
        },
      ],
    });
    const children = result.document.children;
    const indexOf = (text: string) =>
      children.findIndex((node) => JSON.stringify(node).includes(text));
    expect(indexOf("未迁移内容（飞书迁移）")).toBeGreaterThan(-1);
    expect(indexOf("历史评论（飞书迁移）")).toBeGreaterThan(
      indexOf("未迁移内容（飞书迁移）"),
    );
    expect(indexOf("正文")).toBeLessThan(indexOf("历史评论（飞书迁移）"));
  });

  it("keeps the document unchanged when there are no comments", () => {
    const result = buildMigrationDocument({ blocks });
    expect(result.commentCount).toBe(0);
    expect(JSON.stringify(result.document)).not.toContain("评论");
  });

  it("reports the serialized size", () => {
    const result = buildMigrationDocument({ blocks });
    expect(documentByteSize(result.document)).toBeGreaterThan(0);
  });

  it("fails when the document exceeds the one-shot import limit", async () => {
    vi.resetModules();
    const { buildMigrationDocument: buildWithSmallLimit } = await import("../src/pipeline.js");
    const big: FeishuBlock[] = [
      { block_id: "page", block_type: 1, children: ["p"] },
      {
        block_id: "p",
        block_type: 2,
        text: { elements: [{ text_run: { content: "长".repeat(12_000_000) } }] },
      },
    ];
    expect(() => buildWithSmallLimit({ blocks: big })).toThrow(/768 KB/);
  });
});
