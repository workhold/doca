import { describe, expect, it } from "vitest";
import { MemoryDb } from "./helpers/memory-db.js";
import { MigrationJobStore } from "../src/jobs/store.js";
import { MigrationWorker, type MigrationAccount } from "../src/jobs/worker.js";
import { DocaImportError } from "../src/doca/import-port.js";

const content = {
  schemaVersion: 2,
  children: [{ id: "p", type: "paragraph", children: [{ text: "正文" }] }],
};

describe("MigrationWorker import recovery", () => {
  it("retries import-initial on the same target when the first write is ambiguous and no state exists", async () => {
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
      ],
    );
    let imported: unknown;
    let importCalls = 0;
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
        return { resourceId: "res-1" };
      },
      async uploadAsset() {
        return { kind: "asset" as const, id: "asset-1" };
      },
      async importContent(_id: string, input: { content: unknown }) {
        importCalls += 1;
        if (importCalls === 1) throw new DocaImportError("临时失败", 500);
        imported = input.content;
      },
      async readBack() {
        if (!imported) throw new DocaImportError("Doca请求失败（HTTP 409）", 409);
        return imported;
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
      materialize: async () => ({
        title: "文档一",
        format: "rich_text",
        content,
        comments: [],
        stats: { blockCnt: 1 },
      }),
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
    expect(importCalls).toBe(2);
    expect((await store.listItems(jobId))[0]).toMatchObject({
      status: "succeeded",
      resourceId: "res-1",
    });
  });
});
