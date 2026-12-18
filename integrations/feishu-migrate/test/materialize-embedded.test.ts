import { describe, expect, it } from "vitest";
import { feishuMaterializer } from "../src/feishu/materialize.js";
import type { FeishuClient } from "../src/feishu/client.js";
import type { MigrationItem } from "../src/jobs/contracts.js";

const item: MigrationItem = {
  migrateItemId: "i1",
  migrateJobId: "j1",
  sourceObjectToken: "doc-token",
  sourceObjectType: "docx",
  sourceObjectTitle: "文档",
  status: "queued",
  retryCnt: 0,
  sourceUrl: "https://example.feishu.cn/wiki/WikiNodeToken123",
};

function client(tokenless = false) {
  const base = {
    listBlocks: async () => [
      { block_id: "page", block_type: 1, children: ["t", "s1", "b", ...(tokenless ? ["s2"] : [])] },
      {
        block_id: "t",
        block_type: 2,
        text: { elements: [{ text_run: { content: "正文" } }] },
      },
      {
        block_id: "s1",
        block_type: 30,
        sheet: { token: "sheet-token-1", title: "明细表" },
      },
      ...(tokenless ? [{ block_id: "s2", block_type: 30, sheet: {} }] : []),
      { block_id: "b", block_type: 18, bitable: { token: "base-token" } },
    ],
    listComments: async () => ({ whole: [], partial: [] }),
    resolveNames: async () => ({}),
    resolveNamesDetailed: async () => ({ names: {}, missing: [] }),
    getFileNames: async () => ({}),
    getEmbeddedSheetTable: async () => ({
      title: "明细表",
      values: [
        ["编号", "内容"],
        ["1", "正文"],
      ],
      merges: [],
    }),
  };
  return base as unknown as FeishuClient;
}

describe("feishuMaterializer embedded sheets", () => {
  it("converts an embedded spreadsheet into an inline table", async () => {
    const material = await feishuMaterializer(client(), 20 * 1024 * 1024)(item);
    expect(material.embeddedSheets).toBeUndefined();
    expect(material.stats?.tableCnt).toBe(1);
    const serialized = JSON.stringify(material.content);
    expect(serialized).toContain('"type":"table"');
    expect(serialized).not.toContain("feishu-sheet:sheet-token-1");
  });

  it("rejects tokenless embedded sheets and keeps notes for unsupported Base", async () => {
    const material = await feishuMaterializer(client(), 20 * 1024 * 1024)(item);
    expect(JSON.stringify(material.content)).toContain("https://example.feishu.cn/base/base-token");
    await expect(feishuMaterializer(client(true), 20 * 1024 * 1024)(item)).rejects.toMatchObject({
      code: "FEISHU_BLOCKS_INCOMPLETE",
    });
  });
});
