import { expect, it, vi } from "vitest";
import Fastify from "fastify";
import {
  searchResultLayout,
  titleMatchTier,
} from "@core/modules/discovery/search-intent.js";
import { textMentionsTopic } from "@core/modules/discovery/search-excerpts.js";
import { registerSearch } from "@server/routes/search.js";
import { openTestDatabase } from "./database.js";
import { createChunkMeili } from "./fixtures/chunk-meili.js";
import { addSearchUsers } from "./fixtures/chunk-sources.js";

it("passes complete input through both retrieval paths, including standalone format words", async () => {
  const queries = [
    "profile",
    "customer profiles",
    "Password vault",
    "keywords",
    "excellent",
    "documentation",
    "Photoshop",
    "photography",
    "afterimages",
    "picturesque",
    "spreadsheeting",
    "myPPTX",
    "PowerPointer",
    "markdownlint",
    "xlsxwriter",
    "docsify",
    "canvasboard",
    "sales_xls",
    "word2vec",
    "préWord",
    "cafe\u0301file",
    "notebook.docstring",
    "notes.docxbackup",
    "chapter.mdx",
    "release.pptxbackup",
    "dev.image003",
    "budget.xlsxwriter",
    "user_profile",
    "WordPress",

    "Password Word",
    "excellent Excel",
    "预算Excel表格",
    "预算XLSX",
    "budget.xlsx",
    "budget spreadsheets",
    "预算PPTX",
    "pitch.pptx",
    "PowerPoint 预算",
    "文案Markdown",
    "notes.md",
    "draft.docx",
    "设计Canvas",
    "team files",
    "team photos",
    "team pictures",
    "team images",
    "Photoshop documents",
    "包含Photoshop的文档",
    "帮我找一下doca问题记录文档",
    "请帮我找一下 doca 问题记录文档",
    "包含猫猫图片的excel",
    "猫猫图片",
    "关于合同的表格",
  ];
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  const app = Fastify();
  const actor = { id: "u", display_name: "U", admin: 1 };
  const endpoint = "http://127.0.0.1:7700";
  const engine = createChunkMeili();
  try {
    await addSearchUsers(db);

    const service = await registerSearch(app, db, () => actor, {
      allowedOrigins: [endpoint],
      fetch: engine.fetch,
    });
    const saved = await app.inject({
      method: "PUT",
      url: "/api/v1/admin/search",
      payload: {
        enabled: true,
        endpoint,
        indexName: "literal",
        imageRecognitionEnabled: false,
        reconcileIntervalHours: 6,
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    await vi.waitFor(async () =>
      expect(
        (await app.inject({ url: "/api/v1/admin/search" })).json(),
      ).toMatchObject({ indexing: false, chunk_index_version: "v2-keyword" }),
    );
    for (const q of queries) {
      engine.calls.length = 0;
      await service.search(actor, { q, mode: "keyword" });
      await service.searchFileChunks(actor, q, "keyword");
      const sent = engine.calls
        .filter((c) => c.path.endsWith("/search"))
        .map((c) => c.body.q);
      expect(sent, q).toEqual([q, q]);
    }
  } finally {
    await app.close();
    await db.destroy();
  }
});

it("lets only the user control the source and document format", () => {
  expect(searchResultLayout("all")).toMatchObject({
    showDocuments: true,
    showFileHits: true,
    nestFiles: true,
    format: undefined,
  });
  expect(searchResultLayout("documents", "rich_text")).toMatchObject({
    showDocuments: true,
    showFileHits: false,
    nestFiles: false,
    format: "rich_text",
  });
  expect(searchResultLayout("all", "markdown")).toMatchObject({
    showDocuments: true,
    showFileHits: false,
    format: "markdown",
  });
  expect(searchResultLayout("files", "spreadsheet")).toMatchObject({
    showDocuments: false,
    showFileHits: true,
    nestFiles: false,
    format: undefined,
  });
});

it("prioritizes exact then containing titles and keeps literal topic evidence", () => {
  expect(titleMatchTier("🎯 DOCA 问题记录", "doca问题记录")).toBe(2);
  expect(titleMatchTier("🎯 doca问题记录2.0", "doca问题记录")).toBe(1);
  expect(titleMatchTier("绘本项目说明 DOCA", "doca问题记录")).toBe(0);
  expect(textMentionsTopic("橘猫趴在窗边", "猫猫")).toBe(true);
  expect(textMentionsTopic("橘猫趴在窗边", "狗狗")).toBe(false);
  expect(textMentionsTopic("英国短毛猫（蓝猫）", "狗狗")).toBe(false);
});
