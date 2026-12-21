import { describe, expect, it } from "vitest";
import { readEditorDocument } from "@smartdoca/slate/headless";
import { Doc, YjsDocument, applyUpdate, encodeStateAsUpdate } from "@smartdoca/slate/yjs";
import { documentDigest } from "../src/jobs/state.js";

function roundtrip(value: unknown): unknown {
  const parsed = readEditorDocument(value as never);
  const doc = new Doc();
  const runtime = new YjsDocument(doc);
  try {
    runtime.initialize(parsed.children);
    const update = encodeStateAsUpdate(doc);
    const restored = new Doc();
    const restoredRuntime = new YjsDocument(restored);
    try {
      applyUpdate(restored, update);
      return restoredRuntime.getValue();
    } finally {
      restoredRuntime.destroy();
      restored.destroy();
    }
  } finally {
    runtime.destroy();
    doc.destroy();
  }
}

function normalize(value: unknown): unknown {
  const root = Array.isArray(value)
    ? value
    : (value as { children?: unknown[] }).children ?? [];
  return JSON.parse(
    JSON.stringify(root, (key, child) =>
      key === "id" || key === "rowId" || key === "columnId" ? undefined : child,
    ),
  );
}

const cases: { name: string; children: unknown[] }[] = [
  {
    name: "empty paragraph",
    children: [{ id: "p", type: "paragraph", children: [{ text: "" }] }],
  },
  {
    name: "empty todo",
    children: [
      {
        id: "p",
        type: "paragraph",
        list: "checkbox",
        indentation: 0,
        checked: false,
        children: [],
      },
    ],
  },
  {
    name: "heading with link",
    children: [
      {
        id: "h",
        type: "paragraph",
        title: "h2",
        children: [
          { text: "标题 " },
          {
            id: "l",
            type: "link",
            url: "https://example.feishu.cn/docx/t",
            children: [{ text: "文档" }],
          },
        ],
      },
    ],
  },
  {
    name: "bullet with relative link",
    children: [
      {
        id: "p",
        type: "paragraph",
        list: "ul",
        indentation: 1,
        children: [
          {
            id: "l",
            type: "link",
            url: "#/r/00000000-0000-0000-0000-000000000000",
            children: [{ text: "内嵌电子表格：#/r/00000000-0000-0000-0000-000000000000" }],
          },
        ],
      },
    ],
  },
  {
    name: "divider",
    children: [{ id: "d", type: "divider", children: [{ text: "" }] }],
  },
  {
    name: "code block",
    children: [
      {
        id: "c",
        type: "code-block",
        language: "text",
        code: "const a = 1;",
        children: [{ text: "const a = 1;" }],
      },
    ],
  },
  {
    name: "empty table cell",
    children: [
      {
        id: "t",
        type: "table",
        columns: [{ id: "c1", width: 100 }],
        merges: [],
        children: [
          {
            id: "r",
            type: "table-row",
            children: [
              {
                id: "cell",
                type: "table-cell",
                rowId: "r",
                columnId: "c1",
                children: [
                  { id: "p", type: "paragraph", children: [{ text: "" }] },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  {
    name: "media",
    children: [
      {
        id: "i",
        type: "image",
        path: "asset-image",
        alt: "图",
        width: 10,
        height: 10,
        children: [{ text: "" }],
      },
      {
        id: "v",
        type: "video",
        path: "asset-video",
        name: "v.mp4",
        children: [{ text: "" }],
      },
      {
        id: "a",
        type: "attachment",
        path: "asset-file",
        name: "a.pdf",
        children: [{ text: "" }],
      },
    ],
  },
  {
    name: "empty bullet children",
    children: [
      {
        id: "p",
        type: "paragraph",
        list: "ul",
        indentation: 0,
        children: [],
      },
    ],
  },
  {
    name: "aligned paragraph and quote",
    children: [
      {
        id: "p",
        type: "paragraph",
        align: "center",
        children: [{ text: "居中" }],
      },
      {
        id: "q",
        type: "paragraph",
        quote: true,
        children: [{ text: "引用" }],
      },
    ],
  },
  {
    name: "table with merged cells",
    children: [
      {
        id: "t",
        type: "table",
        columns: [
          { id: "c1", width: 100 },
          { id: "c2", width: 200 },
        ],
        merges: [{ id: "m1", rowIds: ["r1"], columnIds: ["c1", "c2"] }],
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
                children: [{ id: "p1", type: "paragraph", children: [{ text: "A" }] }],
              },
              {
                id: "cell2",
                type: "table-cell",
                rowId: "r1",
                columnId: "c2",
                children: [{ id: "p2", type: "paragraph", children: [{ text: "B" }] }],
              },
            ],
          },
        ],
      },
    ],
  },
  {
    name: "empty table cell children",
    children: [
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
                children: [],
              },
            ],
          },
        ],
      },
    ],
  },
  {
    name: "comments heading and notes link",
    children: [
      {
        id: "n",
        type: "paragraph",
        children: [
          { text: "- 文档内 多维表格 未迁移 " },
          {
            id: "nl",
            type: "link",
            url: "https://example.feishu.cn/base/app",
            children: [{ text: "https://example.feishu.cn/base/app" }],
          },
        ],
      },
      {
        id: "ch",
        type: "paragraph",
        title: "h2",
        children: [{ text: "历史评论（飞书迁移）" }],
      },
    ],
  },
  {
    name: "adjacent text leaves",
    children: [
      {
        id: "p",
        type: "paragraph",
        children: [{ text: "a" }, { text: "b" }, { text: "c" }],
      },
    ],
  },
  {
    name: "adjacent styled text",
    children: [
      {
        id: "p",
        type: "paragraph",
        children: [
          { text: "a", bold: true },
          { text: "b", bold: true },
        ],
      },
    ],
  },
  {
    name: "footer",
    children: [
      {
        id: "f",
        type: "paragraph",
        children: [
          { text: "本文档由飞书迁移工具自动迁移，迁移时间：2026-12-11 09:13" },
        ],
      },
      {
        id: "f2",
        type: "paragraph",
        children: [
          { text: "原文档：" },
          {
            id: "fl",
            type: "link",
            url: "https://example.feishu.cn/wiki/n",
            children: [{ text: "https://example.feishu.cn/wiki/n" }],
          },
        ],
      },
    ],
  },
];

describe("digest roundtrip", () => {
  for (const test of cases) {
    it(test.name, () => {
      const input = { schemaVersion: 2, children: test.children };
      const out = roundtrip(input) as unknown[];
      if (documentDigest(out) !== documentDigest(input)) {
        console.log("INPUT", JSON.stringify(normalize(input), null, 1));
        console.log("OUTPUT", JSON.stringify(normalize(out), null, 1));
      }
      expect(documentDigest(out)).toBe(documentDigest(input));
    });
  }
});
