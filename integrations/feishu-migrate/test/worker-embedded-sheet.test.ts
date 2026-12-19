import { describe, expect, it, vi } from "vitest";

const SNAPSHOT = {
  id: "workbook-1",
  name: "测试工作簿",
  appVersion: "0.2.0",
  locale: "zhCN",
  styles: {},
  sheetOrder: ["s1"],
  sheets: { s1: { id: "s1", name: "Sheet1", rowCount: 10, columnCount: 10 } },
};

vi.mock("../src/feishu/xlsx.js", () => ({
  sheetBytesToSnapshot: async () => ({ snapshot: SNAPSHOT, warnings: [] }),
}));

import { MemoryDb } from "./helpers/memory-db.js";
import { MigrationJobStore } from "../src/jobs/store.js";
import {
  MigrationWorker,
  sourceDigest,
  type MigrationAccount,
} from "../src/jobs/worker.js";
import { FeishuSheetExportError } from "../src/feishu/client.js";
import type { FeishuClient } from "../src/feishu/client.js";
import {
  DocaImportError,
  type CreateDocumentInput,
  type ImportContentInput,
} from "../src/doca/import-port.js";
import type { MigrationMaterial } from "../src/jobs/contracts.js";
import { writeKey } from "../src/jobs/state.js";

function fakeClient(options: { importError?: () => Error } = {}) {
  const imported = new Map<string, unknown>();
  const creates: CreateDocumentInput[] = [];
  const imports: { id: string; input: ImportContentInput }[] = [];
  const trashed: string[] = [];
  const client = {
    async getResource(id: string) {
      if (id === "lib-1")
        return {
          kind: "library",
          accessState: "private",
          visibility: "invited",
          role: "owner",
        };
      return {
        kind: "document",
        libraryId: "lib-1",
        ownerId: "actor-1",
        accessState: "private",
        version: 1,
      };
    },
    async createDocument(input: CreateDocumentInput) {
      creates.push(input);
      return {
        resourceId:
          input.format === "spreadsheet"
            ? "res-sheet"
            : input.title.startsWith("出处：")
              ? "res-note"
              : "res-main",
      };
    },
    async uploadAsset() {
      return { kind: "asset" as const, id: "asset-1" };
    },
    async importContent(id: string, input: ImportContentInput) {
      if (options.importError && id === "res-sheet") throw options.importError();
      imports.push({ id, input });
      imported.set(id, input.content);
    },
    async readBack(id: string) {
      return (
        imported.get(id) ?? {
          children: [{ type: "paragraph", children: [{ text: "" }] }],
        }
      );
    },
    async readSpreadsheetBack(id: string) {
      return imported.get(id);
    },
    async trashDocument(id: string) {
      trashed.push(id);
    },
  };
  return { client, creates, imports, trashed, imported };
}

async function seededJob() {
  const db = new MemoryDb();
  const store = new MigrationJobStore(db as never);
  const jobId = await store.createJobWithItems(
    {
      sourceObjectType: "node",
      sourceObjectToken: "node-1",
      sourceObjectTitle: "来源",
      targetLibraryId: "lib-1",
      targetParentId: "parent-1",
      option: { maxRetries: 3, actorId: "actor-1" },
      createdBy: "admin",
    },
    [
      {
        sourceObjectToken: "doc-1",
        sourceObjectType: "sheet",
        sourceObjectTitle: "表格一",
        sourceUrl: "https://example.feishu.cn/wiki/WikiNodeToken123",
      },
    ],
  );
  return { store, jobId };
}

async function runWorker(
  store: MigrationJobStore,
  jobId: string,
  account: MigrationAccount,
) {
  const worker = new MigrationWorker(
    store,
    async () => account,
    () => {},
  );
  const advance = (
    worker as unknown as { advance(id: string): Promise<void> }
  ).advance.bind(worker);
  for (let i = 0; i < 5; i += 1) {
    await advance(jobId);
    if ((await store.getJob(jobId))?.status === "done") break;
  }
}

const embeddedContent = {
  schemaVersion: 2,
  children: [
    {
      id: "n1",
      type: "paragraph",
      children: [{ text: "正文" }],
    },
    {
      id: "n2",
      type: "paragraph",
      children: [
        {
          id: "n3",
          type: "link",
          url: "feishu-sheet:sheet-token-1",
          children: [{ text: "内嵌电子表格（待迁移）" }],
        },
      ],
    },
    {
      id: "f1",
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
          id: "f3",
          type: "link",
          url: "https://example.feishu.cn/wiki/WikiNodeToken123",
          children: [{ text: "https://example.feishu.cn/wiki/WikiNodeToken123" }],
        },
      ],
    },
  ],
};

function embeddedMaterial(): MigrationMaterial {
  return {
    title: "文档一",
    format: "rich_text",
    content: embeddedContent,
    embeddedSheets: [
      {
        marker: "feishu-sheet:sheet-token-1",
        token: "sheet-token-1",
        title: "明细表",
      },
    ],
    stats: { blockCnt: 2, tableCnt: 1 },
  };
}

function feishu(exportSheet: (token: string) => Promise<Uint8Array>) {
  return {
    getEmbeddedSheet: async () => ({ workbookToken: "workbook-token", title: "Sheet1" }),
    exportSheet,
  } as unknown as FeishuClient;
}

describe("worker embedded sheets", () => {
  it("creates a child spreadsheet and replaces the marker with a link", async () => {
    const { store, jobId } = await seededJob();
    const doca = fakeClient();
    const exported: string[] = [];
    await runWorker(store, jobId, {
      actorId: "actor-1",
      client: doca.client as unknown as MigrationAccount["client"],
      materialize: async () => embeddedMaterial(),
      feishu: feishu(async (token) => {
        exported.push(token);
        return new Uint8Array([1]);
      }),
    });

    const [item] = await store.listItems(jobId);
    expect(item?.status).toBe("succeeded");
    expect(exported).toEqual(["workbook-token"]);
    const childCreate = doca.creates.find(
      (create) => create.format === "spreadsheet",
    );
    expect(childCreate).toMatchObject({
      title: "明细表",
      libraryId: "lib-1",
      parentId: "parent-1",
    });
    const childImport = doca.imports.find(
      (entry) => entry.id === "res-sheet",
    );
    expect(childImport?.input).toEqual({
      format: "spreadsheet",
      content: SNAPSHOT,
    });

    const mainContent = doca.imported.get("res-main") as {
      children: {
        type?: string;
        url?: string;
        children?: {
          id?: string;
          type?: string;
          url?: string;
          children?: { text?: string }[];
        }[];
      }[];
    };
    expect(mainContent.children.every((node) => node.type !== "link")).toBe(
      true,
    );
    const paragraph = mainContent.children.find(
      (node) =>
        node.type === "paragraph" &&
        node.children?.some((child) => child.url === "#/r/res-sheet"),
    );
    expect(paragraph).toBeDefined();
    const link = paragraph!.children!.find(
      (child) => child.url === "#/r/res-sheet",
    );
    expect(link).toMatchObject({
      type: "link",
      children: [{ text: "内嵌电子表格：#/r/res-sheet" }],
    });
    expect(link?.id).toBeTruthy();
    expect(JSON.stringify(mainContent)).not.toContain("未迁移内容");
  });

  it("does not import the parent when the embedded sheet export fails", async () => {
    const { store, jobId } = await seededJob();
    const doca = fakeClient();
    await runWorker(store, jobId, {
      actorId: "actor-1",
      client: doca.client as unknown as MigrationAccount["client"],
      materialize: async () => embeddedMaterial(),
      feishu: feishu(async () => {
        throw new FeishuSheetExportError(
          "EXPORT_TASK_FAILED",
          "飞书导出任务失败",
          {
            code: "EXPORT_TASK_FAILED",
            tokenPrefix: "sheet-",
            tokenLength: 14,
            httpStatus: 502,
          },
          502,
        );
      }),
    });

    const [item] = await store.listItems(jobId);
    // EXPORT_TASK_FAILED is transient and is queued for retry.
    expect(item?.status).toBe("queued");
    expect(item?.errorCode).toBe("EXPORT_TASK_FAILED");
    expect(item?.retryCnt).toBe(1);
    expect(doca.creates.filter((create) => create.format === "spreadsheet")).toHaveLength(0);
    expect(doca.imported.has("res-main")).toBe(false);
  });
});

describe("worker standalone spreadsheet", () => {
  it("creates and imports a spreadsheet material instead of rejecting it", async () => {
    const { store, jobId } = await seededJob();
    const doca = fakeClient();
    await runWorker(store, jobId, {
      actorId: "actor-1",
      client: doca.client as unknown as MigrationAccount["client"],
      materialize: async () => ({
        title: "表格",
        format: "spreadsheet",
        content: SNAPSHOT,
        stats: { tableCnt: 1 },
      }),
    });

    const [item] = await store.listItems(jobId);
    expect(item?.status).toBe("succeeded");
    expect(doca.creates[0]).toMatchObject({
      format: "spreadsheet",
      title: "表格",
      parentId: "parent-1",
    });
    expect(doca.imports[0]?.input).toEqual({
      format: "spreadsheet",
      content: SNAPSHOT,
    });
  });

  it("fails without retrying when the token is not a spreadsheet", async () => {
    const { store, jobId } = await seededJob();
    const doca = fakeClient();
    await runWorker(store, jobId, {
      actorId: "actor-1",
      client: doca.client as unknown as MigrationAccount["client"],
      materialize: async () => {
        throw new FeishuSheetExportError(
          "TOKEN_TYPE_INVALID",
          "飞书对象不是独立电子表格（实际类型 wiki）",
          {
            code: "TOKEN_TYPE_INVALID",
            tokenPrefix: "WikiNo",
            tokenLength: 20,
            httpStatus: 404,
            detectedType: "wiki",
          },
          404,
        );
      },
    });

    const [item] = await store.listItems(jobId);
    expect(item?.status).toBe("failed");
    expect(item?.errorCode).toBe("TOKEN_TYPE_INVALID");
    expect(item?.retryCnt).toBe(1);
    expect(item?.errorMessage).toContain("wiki");
    expect((await store.getJob(jobId))?.status).toBe("failed");
  });

  it("blocks the job when the child spreadsheet import loses credentials", async () => {
    const { store, jobId } = await seededJob();
    const doca = fakeClient({
      importError: () => new DocaImportError("会话已失效", 401),
    });
    await runWorker(store, jobId, {
      actorId: "actor-1",
      client: doca.client as unknown as MigrationAccount["client"],
      materialize: async () => embeddedMaterial(),
      feishu: feishu(async () => new Uint8Array([1])),
    });

    const job = await store.getJob(jobId);
    expect(job?.status).toBe("blocked");
    const [item] = await store.listItems(jobId);
    expect(item?.status).toBe("queued");
  });

  it("resumes an imported spreadsheet without replaying the write", async () => {
    const { store, jobId } = await seededJob();
    const [item] = await store.listItems(jobId);
    const lease = (await store.acquire(jobId, item!.migrateItemId))!;
    const key = writeKey(item!, "lib-1");
    const reserved = await store.reserve(lease, key);
    await store.checkpoint(lease, key, reserved, {
      ...reserved,
      stage: "imported",
      resourceId: "res-main",
      format: "spreadsheet",
      sourceDigest: sourceDigest({
        title: "表格",
        format: "spreadsheet",
        content: SNAPSHOT,
      }),
    });
    await store.release(lease);

    const doca = fakeClient();
    doca.imported.set("res-main", SNAPSHOT);
    await runWorker(store, jobId, {
      actorId: "actor-1",
      client: doca.client as unknown as MigrationAccount["client"],
      materialize: async () => ({
        title: "表格",
        format: "spreadsheet",
        content: SNAPSHOT,
      }),
    });

    const [done] = await store.listItems(jobId);
    expect(done?.status).toBe("succeeded");
    expect(done?.errorCode).toBeUndefined();
    expect(doca.imports).toHaveLength(0);
    expect(doca.creates).toEqual([expect.objectContaining({ title: expect.stringContaining("出处："), initialContent: expect.any(Object) })]);
  });
});
