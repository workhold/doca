import { describe, expect, it } from "vitest";
import { readEditorDocument } from "@smartdoca/slate/headless";
import { Doc, YjsDocument } from "@smartdoca/slate/yjs";
import { feishuMaterializer } from "../src/feishu/materialize.js";
import { documentDigest } from "../src/jobs/state.js";
import type { FeishuBlock } from "../src/types.js";
import type { FeishuClient } from "../src/feishu/client.js";
import type { MigrationItem } from "../src/jobs/contracts.js";

function roundtrip(value: unknown): unknown {
  const parsed = readEditorDocument(value as never);
  const doc = new Doc();
  const runtime = new YjsDocument(doc);
  try {
    runtime.initialize(parsed.children);
    return runtime.getValue();
  } finally {
    runtime.destroy();
    doc.destroy();
  }
}

const blocks: FeishuBlock[] = [
  { block_id: "page", block_type: 1, children: ["h", "p", "todo", "list", "code", "quote", "img", "file", "table", "sheet"] },
  { block_id: "h", block_type: 3, heading1: { elements: [{ text_run: { content: "周报" } }] } },
  {
    block_id: "p",
    block_type: 2,
    text: {
      elements: [
        { text_run: { text: "需求文档：", text_element_style: { link: { url: "https://example.feishu.cn/docx/abc" } } } },
        { mention_doc: { title: "经营损益报表", url: "https://example.feishu.cn/docx/def" } },
      ],
    },
  },
  { block_id: "todo", block_type: 17, todo: { style: { done: false } }, children: [] },
  { block_id: "list", block_type: 12, bullet: { elements: [{ text_run: { content: "要点" } }] } },
  { block_id: "code", block_type: 14, code: { elements: [{ text_run: { content: "const a = 1;" } }] } },
  { block_id: "quote", block_type: 15, children: ["quote-text"] },
  { block_id: "quote-text", block_type: 2, text: { elements: [{ text_run: { content: "引用" } }] } },
  { block_id: "img", block_type: 27, image: { token: "img-token" } },
  { block_id: "file", block_type: 23, file: { file_token: "file-token", name: "a.pdf" } },
  {
    block_id: "table",
    block_type: 31,
    table: { cells: ["c1", "c2"], property: { column_size: 2, column_width: [100, 200] } },
  },
  { block_id: "c1", block_type: 32, children: ["cp1"] },
  { block_id: "c2", block_type: 32, children: ["cp2"] },
  { block_id: "cp1", block_type: 2, text: { elements: [{ text_run: { content: "A" } }] } },
  { block_id: "cp2", block_type: 2, text: { elements: [{ text_run: { content: "B" } }] } },
  { block_id: "sheet", block_type: 30, sheet: { token: "sheet-token", title: "明细" } },
];

const item: MigrationItem = {
  migrateItemId: "i1",
  migrateJobId: "j1",
  sourceObjectToken: "doc-token",
  sourceObjectType: "docx",
  sourceObjectTitle: "文档",
  status: "queued",
  retryCnt: 0,
  sourceUrl: "https://example.feishu.cn/wiki/node",
};

function client(): FeishuClient {
  return {
    listBlocks: async () => blocks,
    listComments: async () => ({
      whole: [
        {
          comment_id: "c1",
          user_id: "ou_a",
          create_time: 1795244134,
          is_whole: true,
          is_solved: false,
          reply_list: { replies: [{ reply_id: "r1", user_id: "ou_b", content: { elements: [{ text_run: { text: "收到" } }] } }] },
        },
      ],
      partial: [],
    }),
    resolveNames: async () => ({ ou_a: "张三", ou_b: "李四" }),
    resolveNamesDetailed: async () => ({
      names: { ou_a: "张三", ou_b: "李四" },
      missing: [],
    }),
    getFileNames: async () => ({}),
    downloadMedia: async () => ({ bytes: new Uint8Array([1]), contentType: "image/png" }),
    downloadBoard: async () => ({ bytes: new Uint8Array([1]), contentType: "image/png" }),
  } as unknown as FeishuClient;
}

describe("materialized document digest roundtrip", () => {
  it("survives Doca normalization", async () => {
    const material = await feishuMaterializer(client(), 20 * 1024 * 1024)(item);
    const out = roundtrip(material.content);
    if (documentDigest(out) !== documentDigest(material.content)) {
      console.log("INPUT", JSON.stringify(material.content, null, 1));
      console.log("OUTPUT", JSON.stringify(out, null, 1));
    }
    expect(documentDigest(out)).toBe(documentDigest(material.content));
  });
});
