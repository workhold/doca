import { describe, expect, it } from "vitest";
import { MemoryDb } from "./helpers/memory-db.js";
import { MigrationJobStore } from "../src/jobs/store.js";
import { MigrationWorker, type MigrationAccount } from "../src/jobs/worker.js";
import type {
  MigrationItem,
  MigrationMaterial,
} from "../src/jobs/contracts.js";

const content = {
  schemaVersion: 2,
  children: [{ id: "n1", type: "paragraph", children: [{ text: "正文" }] }],
};

function client(created: { title: string; parentId?: string | null }[]) {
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
        role: "owner",
        format: "rich_text",
        libraryId: "lib-1",
        ownerId: "actor-1",
        accessState: "private",
        version: 1,
      };
    },
    async createDocument(input: { title: string; parentId?: string | null }) {
      created.push(input);
      return { resourceId: `res-${created.length}` };
    },
    async uploadAsset() {
      return { kind: "asset" as const, id: "asset-1" };
    },
    async importContent(_id: string, input: { content: unknown }) {
      imported = input.content;
    },
    async readBack() {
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
}

describe("MigrationWorker hierarchy", () => {
  it("creates parent first and children under the parent resource", async () => {
    const db = new MemoryDb();
    const store = new MigrationJobStore(db as never);
    const created: { title: string; parentId?: string | null }[] = [];
    const jobId = await store.createJobWithItems(
      {
        sourceObjectType: "node",
        sourceObjectToken: "root",
        sourceObjectTitle: "根",
        targetLibraryId: "lib-1",
        targetParentId: "target-parent",
        option: { maxRetries: 3, actorId: "actor-1" },
        createdBy: "admin",
      },
      [
        {
          sourceObjectToken: "doc-parent",
          sourceObjectType: "docx",
          sourceObjectTitle: "父",
          level: 0,
        },
        {
          sourceObjectToken: "doc-child",
          sourceObjectType: "docx",
          sourceObjectTitle: "子",
          parentToken: "doc-parent",
          level: 1,
        },
      ],
    );
    const items = await store.listItems(jobId);
    const materialize = async (
      item: MigrationItem,
    ): Promise<MigrationMaterial> => ({
      title: item.sourceObjectTitle,
      format: "rich_text",
      content,
      assets: [],
      comments: [],
      stats: { blockCnt: 1 },
    });
    const account: MigrationAccount = {
      actorId: "actor-1",
      client: client(created) as unknown as MigrationAccount["client"],
      materialize,
    };
    const worker = new MigrationWorker(
      store,
      async () => account,
      () => {},
    );
    const advance = (
      worker as unknown as { advance(id: string): Promise<void> }
    ).advance.bind(worker);
    for (let i = 0; i < 8; i += 1) {
      await advance(jobId);
      const current = await store.getJob(jobId);
      if (
        current?.status === "done" ||
        current?.status === "partial" ||
        current?.status === "failed"
      )
        break;
    }
    expect(created.map((entry) => entry.title)).toEqual(["父", "子"]);
    expect(created[0]?.parentId).toBe("target-parent");
    expect(created[1]?.parentId).toBe("res-1");
    const rows = await store.listItems(jobId);
    expect(rows.every((row) => row.status === "succeeded")).toBe(true);
    expect(
      rows.find((row) => row.sourceObjectToken === "doc-child")?.level,
    ).toBe(1);
  });
});
