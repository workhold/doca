import { describe, expect, it } from "vitest";
import { MemoryDb } from "./helpers/memory-db.js";
import { MigrationJobStore } from "../src/jobs/store.js";
import { MigrationWorker, type MigrationAccount } from "../src/jobs/worker.js";

const content = {
  schemaVersion: 2,
  children: [{ id: "p", type: "paragraph", children: [{ text: "正文" }] }],
};

describe("MigrationWorker item concurrency", () => {
  it("runs independent siblings concurrently while keeping each item isolated", async () => {
    const db = new MemoryDb();
    const store = new MigrationJobStore(db as never);
    const jobId = await store.createJobWithItems(
      {
        sourceObjectType: "node",
        sourceObjectToken: "node-1",
        sourceObjectTitle: "来源",
        targetLibraryId: "lib-1",
        option: { maxRetries: 3 },
        createdBy: "admin",
      },
      [
        {
          sourceObjectToken: "doc-1",
          sourceObjectType: "docx",
          sourceObjectTitle: "文档一",
        },
        {
          sourceObjectToken: "doc-2",
          sourceObjectType: "docx",
          sourceObjectTitle: "文档二",
        },
      ],
    );
    let active = 0;
    let peak = 0;
    const imported = new Map<string, unknown>();
    let next = 0;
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
          format: "rich_text",
        };
      },
      async createDocument() {
        return { resourceId: `res-${++next}` };
      },
      async uploadAsset() {
        return { kind: "asset" as const, id: "asset-1" };
      },
      async importContent(id: string, input: { content: unknown }) {
        imported.set(id, input.content);
      },
      async readBack(id: string) {
        return imported.get(id);
      },
      async trashDocument() {},
      async migrationActor() {
        return "actor-1";
      },
      async sessionValid() {
        return true;
      },
    };
    const account: MigrationAccount = {
      actorId: "actor-1",
      client: client as never,
      materialize: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 40));
        active -= 1;
        return {
          title: "文档",
          format: "rich_text",
          content,
          comments: [],
          stats: { blockCnt: 1 },
        };
      },
    };
    const worker = new MigrationWorker(
      store,
      async () => account,
      () => {},
    );
    const advance = (
      worker as unknown as { advance(id: string): Promise<boolean> }
    ).advance.bind(worker);
    await advance(jobId);
    expect(peak).toBe(2);
    const items = await store.listItems(jobId);
    expect(items.map((item) => item.status)).toEqual(["succeeded", "succeeded"]);
    expect(new Set(items.map((item) => item.resourceId)).size).toBe(2);
  });
});
