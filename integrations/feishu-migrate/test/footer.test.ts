import { describe, expect, it } from "vitest";
import { appendMigrationFooter } from "../src/convert/footer.js";
import type { EditorDocument } from "../src/types.js";

function document(): EditorDocument {
  return { schemaVersion: 2, children: [] };
}

interface InlineText {
  text?: string;
  type?: string;
  id?: string;
  url?: string;
  children?: InlineText[];
}

describe("appendMigrationFooter", () => {
  it("renders migration time in Asia/Shanghai by default, not ISO UTC", () => {
    const doc = document();
    appendMigrationFooter(doc, {
      sourceToken: "doc-token",
      sourceUrl: "https://example.feishu.cn/docx/doc-token",
      migratedAt: "2026-12-11T01:13:16.938Z",
    });
    const json = JSON.stringify(doc);
    expect(json).toContain("迁移时间：2026-12-11 09:13");
    expect(json).not.toContain("2026-12-11T01:13:16.938Z");
  });

  it("puts a readable URL inside the 原文档 paragraph as an inline link", () => {
    const doc = document();
    appendMigrationFooter(doc, {
      sourceToken: "doc-token",
      sourceUrl: "https://example.feishu.cn/docx/doc-token",
      migratedAt: "2026-12-10T09:00:00.000Z",
    });

    // No block-level links: Doca ignores them.
    expect(doc.children.every((node) => node.type !== "link")).toBe(true);
    const paragraph = doc.children.find(
      (node) =>
        node.type === "paragraph" &&
        (node.children as InlineText[]).some(
          (child) => typeof child.text === "string" && child.text === "原文档：",
        ),
    );
    expect(paragraph).toBeDefined();
    const inline = (paragraph!.children as InlineText[]).find(
      (child) => child.type === "link",
    );
    expect(inline).toMatchObject({
      type: "link",
      url: "https://example.feishu.cn/docx/doc-token",
      children: [{ text: "https://example.feishu.cn/docx/doc-token" }],
    });
    expect(inline?.id).toBeTruthy();
    expect(JSON.stringify(paragraph)).toContain("原文档：");
    expect(JSON.stringify(paragraph)).toContain(
      "https://example.feishu.cn/docx/doc-token",
    );
  });

  it("falls back to the token when no URL is provided", () => {
    const doc = document();
    appendMigrationFooter(doc, {
      sourceToken: "doc-token",
      migratedAt: "2026-12-10T09:00:00.000Z",
    });
    const json = JSON.stringify(doc);
    expect(json).toContain("原文档：飞书 token doc-token");
    expect(json).not.toContain('"type":"link"');
  });
});
