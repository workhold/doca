import { describe, expect, it } from "vitest";
import { feishuMaterializer } from "../src/feishu/materialize.js";
import { FeishuApiError, type FeishuClient } from "../src/feishu/client.js";
import type { MigrationItem } from "../src/jobs/contracts.js";

const item: MigrationItem = {
  migrateItemId: "item-1",
  migrateJobId: "job-1",
  sourceObjectToken: "doc-token",
  sourceObjectType: "docx",
  sourceObjectTitle: "文档",
  status: "queued",
  retryCnt: 0,
  sourceUrl: "https://example.feishu.cn/docx/doc-token",
};

function client(overrides: Partial<Record<keyof FeishuClient, unknown>> = {}) {
  const base = {
    listBlocks: async () => [
      { block_id: "page", block_type: 1, children: ["text", "file"] },
      {
        block_id: "text",
        block_type: 2,
        text: { elements: [{ text_run: { text: "正文" } }] },
      },
      { block_id: "file", block_type: 23, file: { file_token: "file-token" } },
    ],
    listComments: async () => ({ whole: [], partial: [] }),
    resolveNames: async () => ({}),
    resolveNamesDetailed: async () => ({ names: {}, missing: [] }),
    getFileNames: async () => ({ "file-token": "原文件.pdf" }),
    downloadMedia: async () => ({
      bytes: new Uint8Array([1, 2, 3]),
      contentType: "application/pdf",
    }),
  };
  return { ...base, ...overrides } as unknown as FeishuClient;
}

describe("feishuMaterializer", () => {
  it("uses the item title when the document has no content blocks", async () => {
    const material = await feishuMaterializer(
      client({ listBlocks: async () => [{ block_id: "page", block_type: 1, children: [] }] }),
      20 * 1024 * 1024,
    )({ ...item, sourceObjectTitle: "调研对标" });
    expect(material.title).toBe("调研对标");
    expect(JSON.stringify(material.content)).toContain("调研对标");
  });

  it("skips a 413 media asset and returns the rest of the document", async () => {
    const material = await feishuMaterializer(
      client({
        downloadMedia: async () => {
          throw new FeishuApiError(-1, "飞书素材超过大小限制", 413);
        },
      }),
      20 * 1024 * 1024,
    )(item);
    expect(material.assets).toHaveLength(0);
    expect(material.skippedAssets).toHaveLength(1);
    expect(material.skippedAssets?.[0]?.name).toBe("原文件.pdf");
  });

  it("uses the original attachment filename when metadata is available", async () => {
    const material = await feishuMaterializer(client(), 20 * 1024 * 1024)(item);
    expect(material.assets?.[0]?.name).toBe("原文件.pdf");
    expect(JSON.stringify(material.content)).toContain(
      "本文档由飞书迁移工具自动迁移",
    );
  });

  it("keeps the body and records unresolved user names", async () => {
    const material = await feishuMaterializer(
      client({
        listComments: async () => ({
          whole: [{ comment_id: "c1", user_id: "ou_missing" }],
          partial: [],
        }),
        resolveNamesDetailed: async () => ({
          names: {},
          missing: ["ou_missing"],
        }),
      }),
      20 * 1024 * 1024,
    )(item);
    expect(JSON.stringify(material.content)).toContain(
      "姓名未解析",
    );
  });

  it("keeps comments when name lookup is unauthorized", async () => {
    const material = await feishuMaterializer(
      client({
        listComments: async () => ({
          whole: [{ comment_id: "c1", user_id: "ou_missing" }],
          partial: [],
        }),
        resolveNamesDetailed: async () => {
          throw new FeishuApiError(-1, "invalid access token", 401);
        },
      }),
      20 * 1024 * 1024,
    )(item);
    expect(material.comments).toHaveLength(1);
    expect(JSON.stringify(material.content)).toContain("未解析用户");
  });

  it("continues the body when comments cannot be read", async () => {
    const material = await feishuMaterializer(
      client({
        listComments: async () => {
          throw new FeishuApiError(-1, "comment access denied", 403);
        },
      }),
      20 * 1024 * 1024,
    )(item);
    expect(material.comments).toHaveLength(0);
    expect(JSON.stringify(material.content)).toContain("飞书评论读取失败");
  });

  it("falls back to the token name when metadata lookup fails", async () => {
    const material = await feishuMaterializer(
      client({ getFileNames: async () => ({}) }),
      20 * 1024 * 1024,
    )(item);
    expect(material.assets?.[0]?.name).toContain("feishu-file-file-token");
  });
});
