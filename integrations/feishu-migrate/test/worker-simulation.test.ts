import { describe, expect, it } from "vitest";
import { MemoryDb } from "./helpers/memory-db.js";
import { MigrationJobStore } from "../src/jobs/store.js";
import { MigrationWorker, type MigrationAccount } from "../src/jobs/worker.js";
import type { MigrationMaterial } from "../src/jobs/contracts.js";

const content = {
  schemaVersion: 2,
  children: [
    {
      id: "n1",
      type: "paragraph",
      children: [{ text: "正文" }],
    },
    {
      id: "n2",
      type: "image",
      path: "feishu-media:token-1",
      children: [{ text: "" }],
    },
  ],
};

function fakeClient() {
  let imported: unknown;
  const created: string[] = [];
  return {
    created,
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
      created.push("res-1");
      return { resourceId: "res-1" };
    },
    async uploadAsset() {
      return { kind: "asset" as const, id: "asset-1" };
    },
    async importContent(_id: string, input: { content: unknown }) {
      imported = input.content;
    },
    async readBack() {
      return (
        imported ?? {
          children: [{ type: "paragraph", children: [{ text: "" }] }],
        }
      );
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

describe("MigrationWorker simulation", () => {
  it("migrates one document to done without manual steps", async () => {
    const db = new MemoryDb();
    const store = new MigrationJobStore(db as never);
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
          sourceUrl: "https://example.feishu.cn/docx/doc-1",
        },
      ],
    );
    const material: MigrationMaterial = {
      title: "文档一",
      format: "rich_text",
      content,
      assets: [
        {
          marker: "feishu-media:token-1",
          name: "a.png",
          mimeType: "image/png",
          bytes: new Uint8Array([1, 2, 3]),
        },
      ],
      comments: [
        {
          sourceCommentId: "c1",
          displayNo: 1,
          isWhole: true,
          isSolved: false,
          authorOpenId: "ou_a",
          authorName: "袁秀磊",
          replyCnt: 1,
        },
      ],
      stats: { blockCnt: 2, imageCnt: 1, commentCnt: 1 },
    };
    const doca = fakeClient();
    const account: MigrationAccount = {
      actorId: "actor-1",
      client: doca as unknown as MigrationAccount["client"],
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
    for (let i = 0; i < 5; i += 1) {
      await advance(jobId);
      if ((await store.getJob(jobId))?.status === "done") break;
    }

    expect((await store.getJob(jobId))?.status).toBe("done");
    expect(doca.created).toHaveLength(1);
    const [item] = await store.listItems(jobId);
    expect(item?.status).toBe("succeeded");
    expect(item?.resourceId).toBe("res-1");
    const mapping = await store.findMapping("doc-1", "docx", "lib-1");
    expect(mapping?.docaResourceId).toBe("res-1");
    expect(mapping?.migrateJobId).toBe(jobId);
    const comments = await store.listComments(jobId);
    expect(comments).toHaveLength(1);
  });
});
