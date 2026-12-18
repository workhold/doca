import { describe, expect, it } from "vitest";
import { documentDigest } from "../src/jobs/state.js";

function base() {
  return {
    schemaVersion: 2,
    children: [
      {
        id: "p",
        type: "paragraph",
        children: [
          { text: "a" },
          { text: "b" },
          {
            id: "l",
            type: "link",
            url: "https://example.feishu.cn/docx/token",
            children: [{ text: "文档" }],
          },
        ],
      },
      {
        id: "img",
        type: "image",
        path: "asset-image",
        alt: "图",
        width: 10,
        height: 10,
        children: [{ text: "" }],
      },
      {
        id: "vid",
        type: "video",
        path: "asset-video",
        name: "v.mp4",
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
        columns: [{ id: "c1", width: 100 }],
        merges: [],
        children: [
          {
            id: "r1",
            type: "table-row",
            children: [
              {
                id: "cell1",
                type: "table-cell",
                rowId: "r1",
                columnId: "c1",
                children: [
                  { id: "cp", type: "paragraph", children: [{ text: "A" }] },
                ],
              },
            ],
          },
        ],
      },
      {
        id: "f",
        type: "paragraph",
        children: [
          {
            text: "本文档由飞书迁移工具自动迁移，迁移时间：2026-12-11 09:13",
          },
        ],
      },
      {
        id: "ch",
        type: "paragraph",
        title: "h2",
        children: [{ text: "历史评论（飞书迁移）" }],
      },
      {
        id: "d1",
        type: "paragraph",
        title: "h3",
        children: [{ text: "讨论 1" }],
      },
      { id: "d1t", type: "paragraph", children: [{ text: "第一条" }] },
      {
        id: "d2",
        type: "paragraph",
        title: "h3",
        children: [{ text: "讨论 2" }],
      },
      { id: "d2t", type: "paragraph", children: [{ text: "第二条" }] },
    ],
  };
}

describe("documentDigest semantics", () => {
  it("ignores host normalization: ids, media paths, footer time, text runs, comment order", () => {
    const input = base();
    const readback = base();
    // host merges adjacent text leaves
    (readback.children[0] as { children: unknown[] }).children = [
      { text: "ab" },
      {
        id: "new-link-id",
        type: "link",
        url: "https://example.feishu.cn/docx/token",
        children: [{ text: "文档" }],
      },
    ];
    // host regenerates ids and rewrites media paths
    readback.children[1] = {
      ...readback.children[1]!,
      id: "new-img-id",
      path: "regenerated-asset-path",
    } as (typeof readback.children)[number];
    // footer time differs
    (readback.children[5] as { children: { text: string }[] }).children = [
      {
        text: "本文档由飞书迁移工具自动迁移，迁移时间：2026-12-11 10:00",
      },
    ];
    // comment groups reordered
    readback.children.splice(
      7,
      4,
      readback.children[9]!,
      readback.children[10]!,
      readback.children[7]!,
      readback.children[8]!,
    );
    expect(documentDigest(readback)).toBe(documentDigest(input));
  });

  it("detects real content differences", () => {
    const input = base();
    const variants = [
      (doc: ReturnType<typeof base>) => {
        (doc.children[0] as { children: { text: string }[] }).children[0] = {
          text: "changed",
        };
      },
      (doc: ReturnType<typeof base>) => {
        (
          (doc.children[0] as { children: { url?: string }[] }).children[2]!
        ).url = "https://example.feishu.cn/docx/other";
      },
      (doc: ReturnType<typeof base>) => {
        (doc.children[2] as { name: string }).name = "other.mp4";
      },
      (doc: ReturnType<typeof base>) => {
        delete (doc.children[2] as { path?: string }).path;
      },
      (doc: ReturnType<typeof base>) => {
        doc.children.splice(2, 1);
      },
      (doc: ReturnType<typeof base>) => {
        (
          (
            (
              (doc.children[4] as { children: { children: { children: { children: { text: string }[] }[] }[] }[] })
                .children[0]!
            ).children[0]!
          ).children[0]!
        ).children[0]!.text = "B";
      },
    ];
    for (const mutate of variants) {
      const changed = base();
      mutate(changed);
      expect(documentDigest(changed)).not.toBe(documentDigest(input));
    }
  });
});
