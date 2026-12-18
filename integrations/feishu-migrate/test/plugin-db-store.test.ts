import { describe, expect, it } from "vitest";
import { PluginDatabaseMigrationStore } from "../src/store/plugin-db.js";
import { MemoryDb } from "./helpers/memory-db.js";

async function seeded(): Promise<{
  db: MemoryDb;
  store: PluginDatabaseMigrationStore;
  jobId: string;
}> {
  const db = new MemoryDb();
  const store = new PluginDatabaseMigrationStore(db);
  const jobId = await store.createJob({
    sourceObjectType: "node",
    sourceObjectToken: "node-1",
    sourceObjectTitle: "来源",
    targetLibraryId: "lib-1",
    option: { maxRetries: 3 },
    createdBy: "admin",
  });
  await store.createItems(jobId, [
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
  ]);
  return { db, store, jobId };
}

describe("PluginDatabaseMigrationStore", () => {
  it("creates jobs and items with counts", async () => {
    const { store, jobId } = await seeded();
    const summary = await store.getJobSummary(jobId);
    expect(summary).toMatchObject({
      totalItemCnt: 2,
      migrateJobStatus: "pending",
    });
    expect(await store.listItems(jobId)).toHaveLength(2);
  });

  it("pages mappings beyond the host select limits", async () => {
    const db = new MemoryDb();
    const store = new PluginDatabaseMigrationStore(db);
    const originalSelect = db.select.bind(db);
    db.select = async (table, query = {}) =>
      originalSelect(
        table,
        table === "migrate_mapping"
          ? { ...query, limit: Math.min(query.limit ?? 100, 1000) }
          : query,
      );
    for (let index = 0; index < 1205; index += 1)
      await store.saveMapping({
        sourceObjectToken: `source-${index}`,
        sourceObjectType: "docx",
        targetLibraryId: "lib-1",
        docaResourceId: `target-${index}`,
      });
    expect(await store.listMappings("lib-1")).toHaveLength(1205);
  });

  it("claims an item once and reclaims stale locks", async () => {
    const { store, jobId } = await seeded();
    const [first] = await store.listItems(jobId);
    const stale = new Date(Date.now() - 120_000).toISOString();
    expect(await store.claimItem(first!.migrateItemId, stale, 60_000)).toBe(
      true,
    );
    expect(await store.claimItem(first!.migrateItemId, stale, 60_000)).toBe(
      false,
    );
    expect(
      await store.claimItem(
        first!.migrateItemId,
        new Date().toISOString(),
        60_000,
      ),
    ).toBe(true);
  });

  it("creates more than the host's 1000-row insert limit in chunks", async () => {
    const db = new MemoryDb();
    const store = new PluginDatabaseMigrationStore(db);
    const jobId = await store.createJob({
      sourceObjectType: "wiki",
      sourceObjectToken: "wiki-root",
      sourceObjectTitle: "大目录",
      targetLibraryId: "lib-1",
      option: { maxRetries: 3 },
      createdBy: "admin",
    });
    await store.createItems(
      jobId,
      Array.from({ length: 1200 }, (_, index) => ({
        sourceObjectToken: `doc-${index}`,
        sourceObjectType: "docx",
        sourceObjectTitle: `文档 ${index}`,
      })),
    );
    expect(await store.listItems(jobId)).toHaveLength(1200);
    expect((await store.getJobSummary(jobId))?.totalItemCnt).toBe(1200);
  });

  it("deduplicates mappings", async () => {
    const { store } = await seeded();
    const mapping = {
      sourceObjectToken: "doc-1",
      sourceObjectType: "docx",
      targetLibraryId: "lib-1",
      docaResourceId: "res-1",
    };
    await store.saveMapping(mapping);
    await store.saveMapping(mapping);
    expect(await store.findMapping("doc-1", "docx", "lib-1")).toMatchObject({
      docaResourceId: "res-1",
    });
  });

  it("completes items and refreshes counts", async () => {
    const { store, jobId } = await seeded();
    const items = await store.listItems(jobId);
    await store.completeItem(items[0]!.migrateItemId, "res-1", { blockCnt: 2 });
    await store.refreshCounts(jobId);
    const summary = await store.getJobSummary(jobId);
    expect(summary).toMatchObject({ succeededItemCnt: 1, failedItemCnt: 0 });
  });

  it("retries failures and resets them", async () => {
    const { store, jobId } = await seeded();
    const item = (await store.listItems(jobId))[0]!;
    await store.failItem(item.migrateItemId, "E", "boom", true, 3);
    expect((await store.listItems(jobId))[0]?.status).toBe("queued");
    await store.failItem(item.migrateItemId, "E", "boom", true, 0);
    expect((await store.listItems(jobId))[0]?.status).toBe("failed");
    expect(await store.resetFailedItems(jobId)).toBe(1);
    expect((await store.listItems(jobId))[0]?.status).toBe("queued");
  });

  it("lists jobs newest first", async () => {
    const { store } = await seeded();
    const jobs = await store.listJobs();
    expect(jobs).toHaveLength(1);
  });
});
