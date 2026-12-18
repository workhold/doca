import { describe, expect, it } from "vitest";
import { contentIssues } from "../src/convert/preflight.js";

const valid = {
  schemaVersion: 2,
  children: [
    {
      id: "p",
      type: "paragraph",
      children: [
        { text: "正文 " },
        {
          id: "l",
          type: "link",
          url: "https://example.feishu.cn/docx/t",
          children: [{ text: "文档" }],
        },
      ],
    },
    {
      id: "img",
      type: "image",
      path: "asset-image",
      children: [{ text: "" }],
    },
    {
      id: "vid",
      type: "video",
      path: "asset-video",
      children: [{ text: "" }],
    },
    {
      id: "att",
      type: "attachment",
      path: "asset-file",
      name: "a.pdf",
      children: [{ text: "" }],
    },
    {
      id: "t",
      type: "table",
      columns: [{ id: "c", width: 100 }],
      children: [],
    },
  ],
};

describe("contentIssues", () => {
  it("accepts a document with links, media and tables", () => {
    expect(contentIssues(valid)).toEqual([]);
  });

  it("rejects media that still carries a Feishu marker", () => {
    const content = {
      schemaVersion: 2,
      children: [
        {
          id: "v",
          type: "video",
          path: "feishu-video:token",
          children: [{ text: "" }],
        },
      ],
    };
    expect(contentIssues(content)).toEqual([
      "video 素材尚未落盘（path 为空或仍是飞书 token）",
    ]);
  });

  it("rejects unknown node types and malformed links", () => {
    const content = {
      schemaVersion: 2,
      children: [
        { id: "x", type: "mystery", children: [] },
        { id: "l", type: "link", children: [] },
      ],
    };
    expect(contentIssues(content)).toEqual(
      expect.arrayContaining([
        "不支持的节点类型 mystery",
        "link 缺少 url",
      ]),
    );
  });
});
