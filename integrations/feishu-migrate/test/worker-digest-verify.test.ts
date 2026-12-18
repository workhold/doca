import { describe, expect, it } from "vitest";
import { MemoryDb } from "./helpers/memory-db.js";
import { MigrationJobStore } from "../src/jobs/store.js";
import { MigrationWorker, type MigrationAccount } from "../src/jobs/worker.js";
import type { MigrationMaterial } from "../src/jobs/contracts.js";

const content = {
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
          url: "https://example.feishu.cn/docx/t",
          children: [{ text: "文档" }],
        },
      ],
    },
    {
      id: "v",
      type: "video",
      path: "asset-video",
      name: "v.mp4",
      children: [{ text: "" }],
    },
    {
      id: "f",
      type: "paragraph",
      children: [
        { text: "本文档由飞书迁移工具自动迁移，迁移时间：2026-12-11 09:13" },
      ],
    },
  ],
};

function mergedReadback(value: unknown): unknown {
  const document = value as {
    children: {
      type?: string;
      children?: { text?: string; type?: string }[];
    }[];
  };
  return {
    ...document,
    children: document.children.map((node) => {
      if (node.type !== "paragraph") return node;
      const [first, second, ...rest] = node.children ?? [];
      if (
        typeof first?.text === "string" &&
        typeof second?.text === "string" &&
        !first.type &&
        !second.type
      )
        return {
          ...node,
          children: [{ text: `${first.text}${second.text}` }, ...rest],
        };
      return node;
    }),
  };
}

function fakeClient(mode: "merged" | "missing" | "restructured") {
  let imported: unknown;
  return {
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
    async createDocument() {
      return { resourceId: "res-1" };
    },
    async uploadAsset() {
      return { kind: "asset" as const, id: "asset-1" };
    },
    async importContent(_id: string, input: { content: unknown }) {
      imported = input.content;
    },
    async readBack() {
      if (mode === "missing")
        return { children: [{ type: "paragraph", children: [{ text: "" }] }] };
      const value = mergedReadback(imported);
      if (mode === "restructured") {
        const document = value as { children?: Record<string, unknown>[] };
        return {
          ...document,
          children: (document.children ?? []).map((node, index) =>
            index === 0 ? { ...node, title: "h1" } : node,
          ),
        };
      }
      return value;
    },
    async trashDocument() {},
  };
}

async function run(mode: "merged" | "missing" | "restructured") {
  const store = new MigrationJobStore(new MemoryDb() as never);
  const jobId = await store.createJobWithItems(
    {
      sourceObjectType: "node",
      sourceObjectToken: "node-1",
      sourceObjectTitle: "来源",
      targetLibraryId: "lib-1",
      option: { maxRetries: 3, actorId: "actor-1" },
      createdBy: "admin",
    },
    [
      {
        sourceObjectToken: "doc-1",
        sourceObjectType: "docx",
        sourceObjectTitle: "文档一",
      },
    ],
  );
  const material: MigrationMaterial = {
    title: "文档一",
    format: "rich_text",
    content,
    stats: { blockCnt: 2 },
  };
  const account: MigrationAccount = {
    actorId: "actor-1",
    client: fakeClient(mode) as unknown as MigrationAccount["client"],
    materialize: async () => material,
  };
  const worker = new MigrationWorker(
    store,
    async () => account,
    () => {},
  );
  const advance = (
    worker as unknown as { advance(id: string): Promise<void> }
  ).advance.bind(worker);
  for (let index = 0; index < 4; index += 1) {
    await advance(jobId);
    if ((await store.getJob(jobId))?.status !== "running") break;
  }
  return { store, jobId };
}

describe("worker read-back verification", () => {
  it("accepts host-normalized text runs and media path rewrites", async () => {
    const { store, jobId } = await run("merged");
    expect((await store.getJob(jobId))?.status).toBe("done");
    const [item] = await store.listItems(jobId);
    expect(item?.status).toBe("succeeded");
  });

  it("keeps a structural mismatch for review even when the text length is unchanged", async () => {
    const { store, jobId } = await run("restructured");
    const [item] = await store.listItems(jobId);
    expect(item).toMatchObject({ status: "failed", errorCode: "RECONCILIATION_REQUIRED" });
    expect(item?.resourceId).toBeDefined();
  });

  it("fails a read-back mismatch and keeps the imported target for review", async () => {
    const { store, jobId } = await run("missing");
    const [item] = await store.listItems(jobId);
    expect(item).toMatchObject({ status: "failed", errorCode: "RECONCILIATION_REQUIRED" });
    expect(item?.resourceId).toBeDefined();
  });
});
