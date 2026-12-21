import { describe, expect, it } from "vitest";
import { appendUnmigratedNotes } from "../src/convert/notes.js";
import type { EditorDocument, EditorNode } from "../src/types.js";

function paragraph(text: string, title?: string): EditorNode {
  return {
    id: crypto.randomUUID(),
    type: "paragraph",
    ...(title ? { title } : {}),
    children: [{ text }],
  };
}

function footer(): EditorNode[] {
  return [
    paragraph("本文档由飞书迁移工具自动迁移，迁移时间：2026-12-11 09:13"),
    paragraph("原文档："),
  ];
}

function comments(): EditorNode[] {
  return [paragraph("历史评论（飞书迁移）", "h2"), paragraph("讨论 1")];
}

function doc(children: EditorNode[]): EditorDocument {
  return { schemaVersion: 2, children };
}

function indexOf(document: EditorDocument, text: string): number {
  return document.children.findIndex((node) =>
    JSON.stringify(node).includes(text),
  );
}

describe("appendUnmigratedNotes", () => {
  it("inserts a new notes section before comments and the footer", () => {
    const document = doc([
      paragraph("正文"),
      ...comments(),
      ...footer(),
    ]);
    const result = appendUnmigratedNotes(document, [
      { title: "内嵌电子表格「明细」未迁移（导出失败）" },
    ]) as EditorDocument;

    expect(indexOf(result, "未迁移内容（飞书迁移）")).toBeGreaterThan(
      indexOf(result, "正文"),
    );
    expect(indexOf(result, "历史评论（飞书迁移）")).toBeGreaterThan(
      indexOf(result, "未迁移内容（飞书迁移）"),
    );
    expect(indexOf(result, "本文档由")).toBeGreaterThan(
      indexOf(result, "历史评论（飞书迁移）"),
    );
    expect(result.children.length).toBe(document.children.length + 2);
  });

  it("merges late notes into the existing section without duplicating it", () => {
    const document = doc([
      paragraph("正文"),
      paragraph("未迁移内容（飞书迁移）", "h2"),
      paragraph("- 文档内 多维表格 未迁移"),
      ...comments(),
      ...footer(),
    ]);
    const result = appendUnmigratedNotes(document, [
      { title: "内嵌电子表格「明细」未迁移" },
    ]) as EditorDocument;

    expect(
      result.children.filter((node) =>
        JSON.stringify(node).includes("未迁移内容（飞书迁移）"),
      ),
    ).toHaveLength(1);
    const late = indexOf(result, "内嵌电子表格「明细」未迁移");
    expect(late).toBeGreaterThan(indexOf(result, "文档内 多维表格 未迁移"));
    expect(late).toBeLessThan(indexOf(result, "历史评论（飞书迁移）"));
  });

  it("inserts before a partial-comments-only section", () => {
    const document = doc([
      paragraph("正文"),
      paragraph("局部评论（飞书迁移）", "h2"),
      paragraph("讨论 1"),
      ...footer(),
    ]);
    const result = appendUnmigratedNotes(document, [
      { title: "内嵌电子表格未迁移" },
    ]) as EditorDocument;
    expect(indexOf(result, "未迁移内容（飞书迁移）")).toBeLessThan(
      indexOf(result, "局部评论（飞书迁移）"),
    );
  });

  it("appends at the end when there is no comment section or footer", () => {
    const document = doc([paragraph("正文")]);
    const result = appendUnmigratedNotes(document, [
      { title: "内嵌电子表格未迁移" },
    ]) as EditorDocument;
    expect(indexOf(result, "未迁移内容（飞书迁移）")).toBe(1);
  });
});
