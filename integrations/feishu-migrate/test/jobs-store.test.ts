import { describe, expect, it } from "vitest";
import { MemoryDb } from "./helpers/memory-db.js";
import { MigrationJobStore } from "../src/jobs/store.js";
import { writeKey } from "../src/jobs/state.js";

async function seeded() {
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
  return { db, store, jobId };
}

async function staleReservation() {
  const db = new MemoryDb();
  const store = new MigrationJobStore(db as never);
  const createJob = (sourceToken: string) =>
    store.createJobWithItems(
      {
        sourceObjectType: "node",
        sourceObjectToken: sourceToken,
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
  const ownerJobId = await createJob("node-owner");
  const jobId = await createJob("node-current");
  const [ownerItem] = await store.listItems(ownerJobId);
  const [item] = await store.listItems(jobId);
  const ownerLease = (await store.acquire(
    ownerJobId,
    ownerItem!.migrateItemId,
  ))!;
  const key = writeKey(ownerItem!, "lib-1");
  const reservation = await store.reserve(ownerLease, key);
  return {
    db,
    store,
    ownerJobId,
    jobId,
    ownerItem: ownerItem!,
    item: item!,
    ownerLease,
    key,
    reservation,
  };
}

async function failCurrent(store: MigrationJobStore, jobId: string, itemId: string) {
  const lease = await store.acquire(jobId, itemId);
  if (!lease) throw new Error("current item is not acquirable");
  await store.itemError(lease, "TARGET_RESERVED", "目标写入记录被占用", false);
}

describe("MigrationJobStore", () => {
  it("creates a job and its items atomically", async () => {
    const { store, jobId } = await seeded();
    expect((await store.getJob(jobId))?.status).toBe("running");
    expect(await store.listItems(jobId)).toHaveLength(1);
  });

  it("acquires and renews an item lease", async () => {
    const { store, jobId } = await seeded();
    const [item] = await store.listItems(jobId);
    const lease = await store.acquire(jobId, item!.migrateItemId);
    expect(lease).toBeDefined();
    await expect(store.keep(lease!)).resolves.toBeUndefined();
    expect(await store.acquire(jobId, item!.migrateItemId)).toBeUndefined();
  });

  it("tracks a checkpoint resource and clears it for retry", async () => {
    const { store, jobId } = await seeded();
    const [item] = await store.listItems(jobId);
    const lease = (await store.acquire(jobId, item!.migrateItemId))!;
    const key = writeKey(item!, "lib-1");
    const reserved = await store.reserve(lease, key);
    await store.checkpoint(lease, key, reserved, {
      ...reserved,
      stage: "created",
      resourceId: "res-1",
    });
    await store.release(lease);
    expect((await store.listItems(jobId))[0]?.resourceId).toBe("res-1");
    await expect(store.clearItemTarget(jobId, item!.migrateItemId, async (id, keep) => {
      expect(id).toBe("res-1");
      await keep();
    })).resolves.toBe("res-1");
    expect((await store.listItems(jobId))[0]?.resourceId).toBeUndefined();
    expect((await store.listItems(jobId))[0]?.status).toBe("queued");
  });

  it("re-attaches a confirmed target for reconciliation", async () => {
    const { store, jobId } = await seeded();
    const [item] = await store.listItems(jobId);
    await expect(
      store.confirmItemTarget(jobId, item!.migrateItemId, "res-9"),
    ).resolves.toBe(true);
    expect((await store.listItems(jobId))[0]).toMatchObject({ resourceId: "res-9", status: "skipped" });
    await expect(store.findMapping("doc-1", "docx", "lib-1")).resolves.toMatchObject({
      docaResourceId: "res-9",
    });
  });

  it("counts an explicitly accepted incomplete target as migrated", async () => {
    const { store, jobId } = await seeded();
    const [item] = await store.listItems(jobId);
    await expect(
      store.confirmItemTarget(jobId, item!.migrateItemId, "res-9", {
        incomplete: true,
      }),
    ).resolves.toBe(true);
    expect((await store.listItems(jobId))[0]).toMatchObject({
      resourceId: "res-9",
      status: "succeeded",
    });
    expect((await store.listItems(jobId))[0]?.notes).toEqual([
      { title: "管理员确认内容不完整，已计入成功" },
    ]);
  });

  it("refuses to rewrite a target while a fresh lease is active", async () => {
    const { store, jobId } = await seeded();
    const [item] = await store.listItems(jobId);
    await store.acquire(jobId, item!.migrateItemId);
    await expect(
      store.confirmItemTarget(jobId, item!.migrateItemId, "res-9"),
    ).resolves.toBe(false);
    await expect(
      store.clearItemTarget(jobId, item!.migrateItemId, async () => {}),
    ).resolves.toBeUndefined();
  });

  it("resumes a failed job when a target is confirmed", async () => {
    const { store, jobId } = await seeded();
    const [item] = await store.listItems(jobId);
    await store.publishStatus(
      jobId,
      "failed",
      "x",
      (await store.getJob(jobId))!.version,
    );
    await expect(
      store.confirmItemTarget(jobId, item!.migrateItemId, "res-9"),
    ).resolves.toBe(true);
    expect((await store.getJob(jobId))?.status).toBe("running");
    expect((await store.listItems(jobId))[0]?.status).toBe("skipped");
  });

  it("does not overwrite stats when a mapping is reused", async () => {
    const { db, store, jobId } = await seeded();
    const [item] = await store.listItems(jobId);
    await store.completeItem(item!.migrateItemId, "res-1", { blockCnt: 5 });
    await (
      store as unknown as {
        storage: {
          update: (t: string, v: unknown, w: unknown) => Promise<number>;
        };
      }
    ).storage.update("migrate_item", { migrate_item_status: "queued" }, [
      { column: "migrate_item_id", operator: "=", value: item!.migrateItemId },
    ]);
    const lease = (await store.acquire(jobId, item!.migrateItemId))!;
    await store.finish(
      lease,
      undefined,
      {
        sourceObjectToken: "doc-1",
        sourceObjectType: "docx",
        targetLibraryId: "lib-1",
        docaResourceId: "res-1",
      },
      {},
      [],
      true,
    );
    const [after] = await db.select("migrate_item", {
      where: [
        {
          column: "migrate_item_id",
          operator: "=",
          value: item!.migrateItemId,
        },
      ],
    });
    expect(after?.block_cnt).toBe(5);
  });

  it("reclaims a running item whose lock is missing", async () => {
    const { store, jobId } = await seeded();
    const [item] = await store.listItems(jobId);
    const lease = (await store.acquire(jobId, item!.migrateItemId))!;
    await store.release(lease);
    await (
      store as unknown as {
        storage: {
          update: (t: string, v: unknown, w: unknown) => Promise<number>;
        };
      }
    ).storage.update(
      "migrate_item",
      { migrate_item_status: "running", lock_time: null },
      [
        {
          column: "migrate_item_id",
          operator: "=",
          value: item!.migrateItemId,
        },
      ],
    );
    await expect(
      store.acquire(jobId, item!.migrateItemId),
    ).resolves.toBeDefined();
  });

  it("refuses recovery actions on a succeeded item", async () => {
    const { store, jobId } = await seeded();
    const [item] = await store.listItems(jobId);
    await store.completeItem(item!.migrateItemId, "res-1", { blockCnt: 1 });
    await expect(
      store.confirmItemTarget(jobId, item!.migrateItemId, "res-9"),
    ).resolves.toBe(false);
    await expect(
      store.clearItemTarget(jobId, item!.migrateItemId, async () => {}),
    ).resolves.toBeUndefined();
  });

  it("does not resume a paused job when confirming a target", async () => {
    const { store, jobId } = await seeded();
    const [item] = await store.listItems(jobId);
    await store.publishStatus(
      jobId,
      "paused",
      undefined,
      (await store.getJob(jobId))!.version,
    );
    await store.confirmItemTarget(jobId, item!.migrateItemId, "res-9");
    expect((await store.getJob(jobId))?.status).toBe("paused");
  });

  it("records the job id on a new mapping", async () => {
    const { db, store, jobId } = await seeded();
    const [item] = await store.listItems(jobId);
    const lease = (await store.acquire(jobId, item!.migrateItemId))!;
    await store.finish(
      lease,
      undefined,
      {
        sourceObjectToken: "doc-1",
        sourceObjectType: "docx",
        targetLibraryId: "lib-1",
        docaResourceId: "res-1",
        migrateJobId: jobId,
      },
      { blockCnt: 1 },
      [],
      false,
    );
    const [mapping] = await db.select("migrate_mapping", {
      where: [{ column: "source_object_token", operator: "=", value: "doc-1" }],
    });
    expect(mapping?.migrate_job_id).toBe(jobId);
  });

  it("writes the target id when a mapping is reused", async () => {
    const { store, jobId } = await seeded();
    const [item] = await store.listItems(jobId);
    const lease = (await store.acquire(jobId, item!.migrateItemId))!;
    await store.finish(
      lease,
      undefined,
      {
        sourceObjectToken: "doc-1",
        sourceObjectType: "docx",
        targetLibraryId: "lib-1",
        docaResourceId: "res-7",
      },
      {},
      [],
      true,
    );
    const rows = await store.listItems(jobId);
    expect(rows[0]?.resourceId).toBe("res-7");
  });

  it("publishes a terminal status with version CAS", async () => {
    const { store, jobId } = await seeded();
    const before = (await store.getJob(jobId))!.version!;
    await expect(
      store.publishStatus(jobId, "done", undefined, before),
    ).resolves.toBe(true);
    await expect(
      store.publishStatus(jobId, "partial", undefined, before),
    ).resolves.toBe(false);
  });
});

describe("MigrationJobStore item ordering and reset", () => {
  it("keeps sibling order stable within each level", async () => {
    const db = new MemoryDb();
    const store = new MigrationJobStore(db as never);
    const jobId = await store.createJobWithItems(
      {
        sourceObjectType: "node",
        sourceObjectToken: "node-order",
        sourceObjectTitle: "来源",
        targetLibraryId: "lib-1",
        option: { maxRetries: 3 },
        createdBy: "admin",
      },
      [
        { sourceObjectToken: "a", sourceObjectType: "docx", sourceObjectTitle: "A" },
        { sourceObjectToken: "b", sourceObjectType: "docx", sourceObjectTitle: "B" },
        {
          sourceObjectToken: "a1",
          sourceObjectType: "docx",
          sourceObjectTitle: "A1",
          parentToken: "a",
          level: 1,
        },
        {
          sourceObjectToken: "a2",
          sourceObjectType: "docx",
          sourceObjectTitle: "A2",
          parentToken: "a",
          level: 1,
        },
        { sourceObjectToken: "c", sourceObjectType: "docx", sourceObjectTitle: "C" },
      ],
    );
    const items = await store.listItems(jobId);
    expect(items.map((item) => item.sourceObjectToken)).toEqual([
      "a",
      "b",
      "c",
      "a1",
      "a2",
    ]);
    expect(items.map((item) => item.level)).toEqual([0, 0, 0, 1, 1]);
    expect(items[3]?.parentToken).toBe("a");
  });

  it("refuses to clear a target that already has a source mapping", async () => {
    const { store, jobId } = await seeded();
    const [item] = await store.listItems(jobId);
    const lease = (await store.acquire(jobId, item!.migrateItemId))!;
    const key = writeKey(item!, "lib-1");
    const reservation = await store.reserve(lease, key);
    await store.checkpoint(lease, key, reservation, { ...reservation, stage: "created", resourceId: "res-old" });
    await store.release(lease);
    await store.saveMapping({
      sourceObjectToken: "doc-1",
      sourceObjectType: "docx",
      targetLibraryId: "lib-1",
      docaResourceId: "res-old",
    });
    await expect(
      store.findMapping("doc-1", "docx", "lib-1"),
    ).resolves.toBeDefined();

    await expect(store.clearItemTarget(jobId, item!.migrateItemId, async () => {
      throw new Error("unexpected trash call");
    })).resolves.toBeUndefined();

    await expect(
      store.findMapping("doc-1", "docx", "lib-1"),
    ).resolves.toMatchObject({ docaResourceId: "res-old" });
  });
});

describe("releaseEmptyReservation", () => {
  async function failOwnerInStoppedJob(setup: Awaited<ReturnType<typeof staleReservation>>) {
    await setup.store.itemError(setup.ownerLease, "TARGET_RESERVED", "阻塞", false);
    await setup.store.publishStatus(
      setup.ownerJobId,
      "failed",
      "x",
      (await setup.store.getJob(setup.ownerJobId))!.version,
    );
  }

  function checkpointRows(setup: Awaited<ReturnType<typeof staleReservation>>) {
    return setup.db.select("migrate_setting", {
      where: [{ column: "setting_key", operator: "=", value: setup.key }],
    });
  }

  it("releases an empty stale reservation and resumes the job", async () => {
    const setup = await staleReservation();
    await failOwnerInStoppedJob(setup);
    await failCurrent(setup.store, setup.jobId, setup.item.migrateItemId);
    await setup.store.publishStatus(
      setup.jobId,
      "failed",
      "x",
      (await setup.store.getJob(setup.jobId))!.version,
    );

    await expect(
      setup.store.releaseEmptyReservation(setup.jobId, setup.item.migrateItemId),
    ).resolves.toBe(true);

    expect(await setup.store.getJob(setup.jobId)).toMatchObject({ status: "running" });
    expect((await setup.store.listItems(setup.jobId))[0]).toMatchObject({
      status: "queued",
      retryCnt: 0,
    });
    expect((await setup.store.listItems(setup.jobId))[0]?.errorCode).toBeUndefined();
    expect((await setup.store.getJobSummary(setup.jobId))?.failedItemCnt).toBe(0);
    expect(await setup.store.findMapping("doc-1", "docx", "lib-1")).toBeUndefined();
    expect(await checkpointRows(setup)).toHaveLength(0);
  });

  it("clears an inactive old owner's resource-bearing reservation from the current item", async () => {
    const setup = await staleReservation();
    await setup.store.checkpoint(setup.ownerLease, setup.key, setup.reservation, {
      ...setup.reservation,
      stage: "created",
      resourceId: "res-old",
    });
    await failOwnerInStoppedJob(setup);

    const trashed: string[] = [];
    await expect(
      setup.store.clearItemTarget(setup.jobId, setup.item.migrateItemId, async (id, keep) => {
        trashed.push(id);
        await keep();
      }),
    ).resolves.toBe("res-old");
    expect(trashed).toEqual(["res-old"]);
    expect(await checkpointRows(setup)).toHaveLength(0);
    expect((await setup.store.listItems(setup.jobId))[0]).toMatchObject({
      status: "queued",
    });
  });

  it("does not clear a resource-bearing reservation while the old owner has an active lease", async () => {
    const setup = await staleReservation();
    await setup.store.checkpoint(setup.ownerLease, setup.key, setup.reservation, {
      ...setup.reservation,
      stage: "created",
      resourceId: "res-old",
    });
    await failCurrent(setup.store, setup.jobId, setup.item.migrateItemId);

    await expect(
      setup.store.clearItemTarget(setup.jobId, setup.item.migrateItemId, async () => {}),
    ).resolves.toBeUndefined();
    expect(await checkpointRows(setup)).toHaveLength(1);
    expect((await setup.store.listItems(setup.jobId))[0]?.status).toBe("failed");
  });

  it("requeues TARGET_RESERVED when the old checkpoint is already gone", async () => {
    const { store, jobId } = await seeded();
    const [item] = await store.listItems(jobId);
    const lease = (await store.acquire(jobId, item!.migrateItemId))!;
    await store.itemError(lease, "TARGET_RESERVED", "旧占位已不存在", false);

    await expect(
      store.releaseEmptyReservation(jobId, item!.migrateItemId),
    ).resolves.toBe(true);
    expect((await store.listItems(jobId))[0]).toMatchObject({
      status: "queued",
      retryCnt: 0,
    });
  });

  it("releases the current item's own empty reservation", async () => {
    const db = new MemoryDb();
    const store = new MigrationJobStore(db as never);
    const jobId = await store.createJobWithItems(
      {
        sourceObjectType: "node",
        sourceObjectToken: "node-own",
        sourceObjectTitle: "来源",
        targetLibraryId: "lib-1",
        option: { maxRetries: 3 },
        createdBy: "admin",
      },
      [
        {
          sourceObjectToken: "doc-own",
          sourceObjectType: "docx",
          sourceObjectTitle: "自己的文档",
        },
      ],
    );
    const [item] = await store.listItems(jobId);
    const lease = (await store.acquire(jobId, item!.migrateItemId))!;
    await store.reserve(lease, writeKey(item!, "lib-1"));
    await store.itemError(lease, "TARGET_RESERVED", "目标写入记录被占用", false);

    await expect(
      store.releaseEmptyReservation(jobId, item!.migrateItemId),
    ).resolves.toBe(true);
    expect((await store.listItems(jobId))[0]).toMatchObject({
      status: "queued",
      retryCnt: 0,
    });
    expect(await db.select("migrate_setting", {})).toHaveLength(0);
  });

  it("keeps a reservation when a paused owner still has an active lease", async () => {
    const setup = await staleReservation();
    await setup.store.publishStatus(
      setup.ownerJobId,
      "paused",
      "",
      (await setup.store.getJob(setup.ownerJobId))!.version,
    );
    await failCurrent(setup.store, setup.jobId, setup.item.migrateItemId);

    await expect(
      setup.store.releaseEmptyReservation(setup.jobId, setup.item.migrateItemId),
    ).resolves.toBe(false);
    expect(await checkpointRows(setup)).toHaveLength(1);
    expect((await setup.store.listItems(setup.jobId))[0]?.status).toBe("failed");
  });

  it("keeps a checkpoint that points at a target document", async () => {
    const setup = await staleReservation();
    await setup.store.checkpoint(setup.ownerLease, setup.key, setup.reservation, {
      ...setup.reservation,
      stage: "created",
      resourceId: "res-old",
    });
    await failOwnerInStoppedJob(setup);
    await failCurrent(setup.store, setup.jobId, setup.item.migrateItemId);

    await expect(
      setup.store.releaseEmptyReservation(setup.jobId, setup.item.migrateItemId),
    ).resolves.toBe(false);

    expect(await checkpointRows(setup)).toHaveLength(1);
    expect((await setup.store.listItems(setup.jobId))[0]?.status).toBe("failed");
  });

  it.each(["running", "queued"] as const)(
    "keeps a reservation whose owner is %s in a running job",
    async (ownerState) => {
      const setup = await staleReservation();
      await failCurrent(setup.store, setup.jobId, setup.item.migrateItemId);
      if (ownerState === "queued") await setup.store.release(setup.ownerLease);

      await expect(
        setup.store.releaseEmptyReservation(setup.jobId, setup.item.migrateItemId),
      ).resolves.toBe(false);

      expect(await checkpointRows(setup)).toHaveLength(1);
      expect((await setup.store.listItems(setup.jobId))[0]?.status).toBe("failed");
    },
  );

  it("keeps an empty checkpoint when the source already has a mapping", async () => {
    const setup = await staleReservation();
    await failOwnerInStoppedJob(setup);
    await setup.store.saveMapping({
      sourceObjectToken: "doc-1",
      sourceObjectType: "docx",
      targetLibraryId: "lib-1",
      docaResourceId: "res-real",
    });
    await failCurrent(setup.store, setup.jobId, setup.item.migrateItemId);

    await expect(
      setup.store.releaseEmptyReservation(setup.jobId, setup.item.migrateItemId),
    ).resolves.toBe(false);

    expect(await checkpointRows(setup)).toHaveLength(1);
    expect(await setup.store.findMapping("doc-1", "docx", "lib-1")).toMatchObject({
      docaResourceId: "res-real",
    });
  });

  it("keeps an empty checkpoint when the current item already has a target", async () => {
    const setup = await staleReservation();
    await failOwnerInStoppedJob(setup);
    await setup.db.update(
      "migrate_item",
      { doca_resource_id: "res-current" },
      [{ column: "migrate_item_id", operator: "=", value: setup.item.migrateItemId }],
    );
    await failCurrent(setup.store, setup.jobId, setup.item.migrateItemId);

    await expect(
      setup.store.releaseEmptyReservation(setup.jobId, setup.item.migrateItemId),
    ).resolves.toBe(false);

    expect(await checkpointRows(setup)).toHaveLength(1);
    expect((await setup.store.listItems(setup.jobId))[0]?.status).toBe("failed");
  });
});

describe("resetFailedItems", () => {
  it("requeues retryable failures but leaves manual reconciliation alone", async () => {
    const { store, jobId } = await seeded();
    const [item] = await store.listItems(jobId);
    const lease = (await store.acquire(jobId, item!.migrateItemId))!;
    await store.itemError(lease, "HTTP_400", "飞书拒绝", false);
    expect(await store.resetFailedItems(jobId)).toBe(1);

    const again = (await store.acquire(jobId, item!.migrateItemId))!;
    await store.itemError(again, "RECONCILIATION_REQUIRED", "需人工核对", false);
    expect(await store.resetFailedItems(jobId)).toBe(0);
  });
});
