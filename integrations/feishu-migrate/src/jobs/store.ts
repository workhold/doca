import type {
  PluginDataFilter,
  PluginDataRow,
} from "@smartdoca/plugin-sdk/storage";
import {
  PluginDatabaseMigrationStore,
  type PluginDatabase,
} from "../store/plugin-db.js";
import type { CreateItemInput, CreateJobInput } from "../routes.js";
import { CONFIG } from "../config.js";
import type {
  MigrationCommentRecord,
  MigrationMapping,
  MigrationStats,
  UnsupportedNote,
} from "./contracts.js";
import {
  MigrationInterruption,
  writeKey,
  type Checkpoint,
  type JobLease,
} from "./state.js";

const eq = (
  column: string,
  value: string | number | null,
): PluginDataFilter => ({ column, operator: "=", value });
const LEASE_MS = CONFIG.itemLeaseMs;

function leaseActive(row: PluginDataRow): boolean {
  if (row.migrate_item_status !== "running") return false;
  const locked = row.lock_time ? Date.parse(String(row.lock_time)) : NaN;
  return Number.isFinite(locked) && locked + LEASE_MS > Date.now();
}
const now = () => new Date().toISOString();

function recoveryKey(item: PluginDataRow, job: PluginDataRow): string {
  return writeKey(
    {
      sourceObjectToken: String(item.source_object_token),
      sourceObjectType: String(item.source_object_type),
    },
    String(job.target_library_id),
  );
}

function sourceMapping(job: PluginDataRow, item: PluginDataRow) {
  return {
    sourceObjectToken: String(item.source_object_token),
    sourceObjectType: String(item.source_object_type),
    targetLibraryId: String(job.target_library_id),
  };
}

async function resumeInTransaction(
  db: PluginDatabase,
  job: PluginDataRow,
): Promise<void> {
  if (
    job.migrate_job_status !== "failed" &&
    job.migrate_job_status !== "partial" &&
    job.migrate_job_status !== "running" &&
    job.migrate_job_status !== "done"
  )
    return;
  await db.update(
    "migrate_job",
    {
      migrate_job_status: "running",
      version: Number(job.version) + 1,
      finish_time: null,
      error_code: null,
      error_message: null,
      update_time: now(),
    },
    [eq("migrate_job_id", String(job.migrate_job_id))],
  );
}

export class MigrationJobStore extends PluginDatabaseMigrationStore {
  constructor(
    private readonly storage: PluginDatabase &
      Required<Pick<PluginDatabase, "transaction">>,
  ) {
    super(storage);
  }

  override async createJobWithItems(
    input: CreateJobInput,
    items: readonly CreateItemInput[],
  ): Promise<string> {
    return this.storage.transaction(async (db) => {
      const store = new PluginDatabaseMigrationStore(db);
      const id = await store.createJob(input);
      await store.createItems(id, items);
      await store.setJobStatus(id, "running");
      return id;
    });
  }

  async activeJobs(): Promise<string[]> {
    const rows = await this.storage.select("migrate_job", {
      where: [eq("is_deleted", 0), eq("migrate_job_status", "running")],
      orderBy: [
        { column: "update_time", direction: "asc" },
        { column: "migrate_job_id", direction: "asc" },
      ],
      limit: CONFIG.activeJobsPerTick,
    });
    return rows.map((row) => String(row.migrate_job_id));
  }

  async yieldJob(job: { migrateJobId: string; version?: number }): Promise<void> {
    await this.storage.update("migrate_job", { update_time: now() }, [
      eq("migrate_job_id", job.migrateJobId),
      eq("migrate_job_status", "running"),
      eq("version", job.version ?? 1),
    ]);
  }

  private itemLease(lease: JobLease): PluginDataFilter[] {
    return [
      eq("migrate_item_id", lease.id),
      eq("version", lease.version),
      eq("migrate_item_status", "running"),
    ];
  }

  async acquire(jobId: string, itemId: string): Promise<JobLease | undefined> {
    return this.storage.transaction(async (db) => {
      const [job] = await db.select("migrate_job", {
        where: [eq("migrate_job_id", jobId)],
      });
      if (job?.migrate_job_status !== "running") return undefined;
      const [row] = await db.select("migrate_item", {
        where: [eq("migrate_item_id", itemId), eq("migrate_job_id", jobId)],
      });
      if (
        !row ||
        (row.migrate_item_status !== "queued" &&
          row.migrate_item_status !== "running")
      )
        return undefined;
      if (
        row.migrate_item_status === "queued" &&
        Number(row.retry_cnt) > 0 &&
        Date.parse(String(row.update_time)) +
          Math.min(120_000, 5000 * 2 ** Number(row.retry_cnt)) >
          Date.now()
      )
        return undefined;
      if (
        row.migrate_item_status === "running" &&
        row.lock_time &&
        Date.parse(String(row.lock_time)) + LEASE_MS > Date.now()
      )
        return undefined;
      const version = Number(row.version) + 1;
      const where = [
        eq("migrate_item_id", itemId),
        eq("version", Number(row.version)),
        eq("migrate_item_status", String(row.migrate_item_status)),
      ];
      if (row.migrate_item_status === "running" && row.lock_time)
        where.push(eq("lock_time", String(row.lock_time)));
      const changed = await db.update(
        "migrate_item",
        {
          version,
          migrate_item_status: "running",
          lock_time: now(),
          update_time: now(),
        },
        where,
      );
      return changed === 1 ? { id: itemId, version } : undefined;
    });
  }

  async keep(lease: JobLease): Promise<void> {
    const ok = await this.storage.update(
      "migrate_item",
      { lock_time: now() },
      this.itemLease(lease),
    );
    if (ok !== 1)
      throw new MigrationInterruption("LEASE_LOST", "条目执行权已失效");
  }

  private async withLease<T>(
    lease: JobLease,
    run: (db: PluginDatabase) => Promise<T>,
  ): Promise<T> {
    return this.storage.transaction(async (db) => {
      const changed = await db.update(
        "migrate_item",
        { lock_time: now() },
        this.itemLease(lease),
      );
      if (changed !== 1)
        throw new MigrationInterruption("LEASE_LOST", "条目执行权已失效");
      return run(db);
    });
  }

  async reserve(lease: JobLease, key: string): Promise<Checkpoint> {
    return this.withLease(lease, async (db) => {
      const [existing] = await db.select("migrate_setting", {
        where: [eq("setting_key", key)],
      });
      if (existing)
        return JSON.parse(String(existing.setting_value)) as Checkpoint;
      const record: Checkpoint = {
        itemId: lease.id,
        stage: "reserved",
        assets: {},
      };
      await db.insert("migrate_setting", [
        {
          migrate_setting_id: crypto.randomUUID(),
          setting_key: key,
          setting_value: JSON.stringify(record),
          create_time: now(),
          update_time: now(),
        },
      ]);
      return record;
    });
  }

  async checkpoint(
    lease: JobLease,
    key: string,
    previous: Checkpoint,
    next: Checkpoint,
  ): Promise<void> {
    await this.withLease(lease, async (db) => {
      if (previous.itemId !== lease.id || next.itemId !== lease.id)
        throw new Error("目标由另一个迁移条目持有");
      const changed = await db.update(
        "migrate_setting",
        {
          setting_value: JSON.stringify(next),
          update_time: now(),
        },
        [eq("setting_key", key), eq("setting_value", JSON.stringify(previous))],
      );
      if (changed !== 1)
        throw new MigrationInterruption("LEASE_LOST", "写入记录已经改变");
      if (next.resourceId && next.resourceId !== previous.resourceId) {
        await db.update(
          "migrate_item",
          { doca_resource_id: next.resourceId, update_time: now() },
          this.itemLease(lease),
        );
      }
    });
  }

  async finish(
    lease: JobLease,
    key: string | undefined,
    mapping: MigrationMapping,
    stats: MigrationStats,
    comments: readonly MigrationCommentRecord[],
    reused: boolean,
    notes?: readonly UnsupportedNote[],
  ): Promise<void> {
    await this.withLease(lease, async (db) => {
      const store = new PluginDatabaseMigrationStore(db);
      if (!reused) {
        const prior = await store.findMapping(
          mapping.sourceObjectToken,
          mapping.sourceObjectType,
          mapping.targetLibraryId,
        );
        if (prior && prior.docaResourceId !== mapping.docaResourceId)
          throw new MigrationInterruption(
            "TARGET_CHANGED",
            "迁移映射已指向另一篇文档",
          );
        await store.saveMapping(mapping);
        await store.saveComments(comments);
        if (key) await db.remove("migrate_setting", [eq("setting_key", key)]);
      }
      if (!reused)
        await store.completeItem(lease.id, mapping.docaResourceId, stats, notes);
      await db.update(
        "migrate_item",
        {
          ...(reused ? { migrate_item_status: "skipped" } : {}),
          doca_resource_id: mapping.docaResourceId,
          lock_time: null,
          error_code: null,
          error_message: null,
        },
        [eq("migrate_item_id", lease.id), eq("version", lease.version)],
      );
    });
  }

  /** Only this lease may drop a checkpoint that has no remote target. */
  async discardReservation(lease: JobLease, key: string): Promise<void> {
    await this.withLease(lease, async (db) => {
      const [row] = await db.select("migrate_setting", {
        where: [eq("setting_key", key)],
      });
      if (!row) return;
      const checkpoint = JSON.parse(String(row.setting_value)) as Checkpoint;
      if (checkpoint.itemId !== lease.id || checkpoint.resourceId || checkpoint.stage !== "reserved")
        return;
      await db.remove("migrate_setting", [eq("setting_key", key)]);
    });
  }

  /**
   * Records an administrator's confirmation of an existing target. A complete
   * target is reused as-is (skipped); an explicitly accepted incomplete target
   * counts as migrated so the operator can finish the remainder manually.
   */
  async confirmItemTarget(
    jobId: string,
    itemId: string,
    resourceId: string,
    options: { incomplete?: boolean } = {},
  ): Promise<boolean> {
    return this.storage.transaction(async (db) => {
      const [job] = await db.select("migrate_job", {
        where: [eq("migrate_job_id", jobId)],
      });
      const [item] = await db.select("migrate_item", {
        where: [eq("migrate_item_id", itemId), eq("migrate_job_id", jobId)],
      });
      if (!job || !item || (item.migrate_item_status !== "failed" && item.migrate_item_status !== "queued"))
        return false;
      const key = recoveryKey(item, job);
      const [row] = await db.select("migrate_setting", { where: [eq("setting_key", key)] });
      const checkpoint = row ? JSON.parse(String(row.setting_value)) as Checkpoint : undefined;
      if (
        (checkpoint && checkpoint.itemId !== itemId) ||
        (checkpoint?.resourceId && checkpoint.resourceId !== resourceId) ||
        (item.doca_resource_id && item.doca_resource_id !== resourceId)
      ) return false;
      const store = new PluginDatabaseMigrationStore(db);
      const mapping = sourceMapping(job, item);
      const existing = await store.findMapping(mapping.sourceObjectToken, mapping.sourceObjectType, mapping.targetLibraryId);
      if (existing && existing.docaResourceId !== resourceId) return false;
      const notes = options.incomplete
        ? [
            ...(item.notes
              ? (JSON.parse(String(item.notes)) as { title: string; url?: string }[])
              : []),
            { title: "管理员确认内容不完整，已计入成功" },
          ]
        : undefined;
      const changed = await db.update(
        "migrate_item",
        {
          migrate_item_status: options.incomplete ? "succeeded" : "skipped",
          doca_resource_id: resourceId,
          ...(notes ? { notes: JSON.stringify(notes) } : {}),
          error_code: null,
          error_message: null,
          lock_time: null,
          finish_time: now(),
          update_time: now(),
          version: Number(item.version) + 1,
        },
        [eq("migrate_item_id", itemId), eq("version", Number(item.version)), eq("migrate_item_status", String(item.migrate_item_status))],
      );
      if (changed !== 1) return false;
      await store.saveMapping({ ...mapping, docaResourceId: resourceId, migrateJobId: jobId });
      if (row) await db.remove("migrate_setting", [eq("setting_key", key)]);
      await store.refreshCounts(jobId);
      await resumeInTransaction(db, job);
      return true;
    });
  }

  /** Claims the item before touching the remote resource, then clears only that checkpoint. */
  async clearItemTarget(
    jobId: string,
    itemId: string,
    trash: (resourceId: string, keep: () => Promise<void>) => Promise<void>,
    resume = true,
  ): Promise<string | undefined> {
    const claim = await this.storage.transaction(async (db) => {
      const [job] = await db.select("migrate_job", { where: [eq("migrate_job_id", jobId)] });
      const [item] = await db.select("migrate_item", {
        where: [eq("migrate_item_id", itemId), eq("migrate_job_id", jobId)],
      });
      const status = String(item?.migrate_item_status ?? "");
      const skipped = status === "skipped";
      if (
        !job ||
        !item ||
        leaseActive(item) ||
        !["failed", "queued", "running", "skipped"].includes(status)
      )
        return undefined;
      const key = recoveryKey(item, job);
      const [row] = await db.select("migrate_setting", { where: [eq("setting_key", key)] });
      const value = row ? String(row.setting_value) : undefined;
      const checkpoint = value ? (JSON.parse(value) as Checkpoint) : undefined;
      const resourceId: string | undefined =
        checkpoint?.resourceId ??
        (skipped && item.doca_resource_id !== null && item.doca_resource_id !== undefined
          ? String(item.doca_resource_id)
          : undefined);
      if (
        !resourceId ||
        (item.doca_resource_id && item.doca_resource_id !== resourceId)
      )
        return undefined;
      if (checkpoint && checkpoint.itemId !== itemId) {
        // A new item may hit a checkpoint created by an earlier item/job.
        // Allow explicit cleanup only for a non-running current item and
        // only when the old owner is no longer active.
        if (!["failed", "queued"].includes(status) || item.doca_resource_id)
          return undefined;
        const [owner] = await db.select("migrate_item", {
          where: [eq("migrate_item_id", checkpoint.itemId)],
        });
        if (owner) {
          if (leaseActive(owner)) return undefined;
          const [ownerJob] = await db.select("migrate_job", {
            where: [eq("migrate_job_id", String(owner.migrate_job_id))],
          });
          const ownerStatus = String(owner.migrate_item_status);
          if (
            ownerJob &&
            String(ownerJob.migrate_job_status) === "running" &&
            (ownerStatus === "running" || ownerStatus === "queued")
          )
            return undefined;
        }
      }
      if (skipped) {
        const [otherReference] = await db.select("migrate_item", {
          where: [
            eq("migrate_job_id", jobId),
            eq("doca_resource_id", resourceId),
            eq("is_deleted", 0),
            { column: "migrate_item_id", operator: "!=", value: itemId },
          ],
          limit: 1,
        });
        // A skipped item may reuse a document produced by another row in the
        // same job (for example if a caller submitted the same token twice).
        // Never trash a target while another job row still points at it.
        if (otherReference) return undefined;
      }
      const mapping = sourceMapping(job, item);
      const store = new PluginDatabaseMigrationStore(db);
      const existing = await store.findMapping(
        mapping.sourceObjectToken,
        mapping.sourceObjectType,
        mapping.targetLibraryId,
      );
      if (existing && (!skipped || existing.migrateJobId !== jobId || existing.docaResourceId !== resourceId))
        return undefined;
      const [mappedTarget] = await db.select("migrate_mapping", {
        where: [eq("doca_resource_id", resourceId)],
        limit: 1,
      });
      if (
        mappedTarget &&
        (!skipped ||
          String(mappedTarget.source_object_token) !== item.source_object_token ||
          String(mappedTarget.source_object_type) !== item.source_object_type)
      )
        return undefined;
      const lease = { id: itemId, version: Number(item.version) + 1 };
      const changed = await db.update(
        "migrate_item",
        { migrate_item_status: "running", lock_time: now(), version: lease.version },
        [eq("migrate_item_id", itemId), eq("version", Number(item.version)), eq("migrate_item_status", String(item.migrate_item_status))],
      );
      return changed === 1
        ? { key, value, resourceId, lease, skipped, mapping: existing }
        : undefined;
    });
    if (!claim) return undefined;
    const keep = () => this.keep(claim.lease);
    const heartbeat = setInterval(() => { void keep().catch(() => {}); }, CONFIG.heartbeatMs);
    heartbeat.unref();
    try {
      await trash(claim.resourceId, keep);
      await this.withLease(claim.lease, async (db) => {
        if (claim.key && claim.value) {
          const removed = await db.remove("migrate_setting", [
            eq("setting_key", claim.key),
            eq("setting_value", claim.value),
          ]);
          if (removed !== 1)
            throw new MigrationInterruption("LEASE_LOST", "清理期间条目写入记录已经改变");
        }
        if (claim.skipped && claim.mapping) {
          await new PluginDatabaseMigrationStore(db).removeMapping(
            claim.mapping.sourceObjectToken,
            claim.mapping.sourceObjectType,
            claim.mapping.targetLibraryId,
            claim.resourceId,
          );
        }
        await db.update(
          "migrate_item",
          {
            migrate_item_status: "queued",
            doca_resource_id: null,
            error_code: null,
            error_message: null,
            retry_cnt: 0,
            lock_time: null,
            update_time: now(),
          },
          this.itemLease(claim.lease),
        );
        const [job] = await db.select("migrate_job", { where: [eq("migrate_job_id", jobId)] });
        if (job) {
          await new PluginDatabaseMigrationStore(db).refreshCounts(jobId);
          if (resume) await resumeInTransaction(db, job);
        }
      });
      return claim.resourceId;
    } catch (error) {
      await this.itemError(claim.lease, "RECONCILIATION_REQUIRED", "未能确认目标已清理，请核对文档后重试", false);
      throw error;
    } finally {
      clearInterval(heartbeat);
    }
  }

  /**
   * Releases a stale reservation left by another item/job. Only a reservation
   * that never produced a target resource is released automatically; a
   * checkpoint pointing at a real target still requires explicit cleanup.
   */
  async releaseEmptyReservation(
    jobId: string,
    itemId: string,
    resume = true,
  ): Promise<boolean> {
    return this.storage.transaction(async (db) => {
      const [job] = await db.select("migrate_job", {
        where: [eq("migrate_job_id", jobId)],
      });
      const [item] = await db.select("migrate_item", {
        where: [eq("migrate_item_id", itemId), eq("migrate_job_id", jobId)],
      });
      if (
        !job ||
        !item ||
        !["failed", "queued"].includes(String(item.migrate_item_status)) ||
        item.doca_resource_id
      )
        return false;
      const key = recoveryKey(item, job);
      const [row] = await db.select("migrate_setting", {
        where: [eq("setting_key", key)],
      });
      if (!row) {
        // TARGET_RESERVED can be left behind after the old checkpoint was
        // already removed. With no checkpoint, target, or mapping left to
        // resolve, safe cleanup is just to requeue this item.
        if (String(item.error_code ?? "") !== "TARGET_RESERVED") return false;
        const changed = await db.update(
          "migrate_item",
          {
            migrate_item_status: "queued",
            error_code: null,
            error_message: null,
            lock_time: null,
            retry_cnt: 0,
            update_time: now(),
            version: Number(item.version) + 1,
          },
          [
            eq("migrate_item_id", itemId),
            eq("version", Number(item.version)),
            eq("migrate_item_status", String(item.migrate_item_status)),
          ],
        );
        if (changed !== 1) return false;
        await new PluginDatabaseMigrationStore(db).refreshCounts(jobId);
        if (resume) await resumeInTransaction(db, job);
        return true;
      }
      let checkpoint: Checkpoint;
      try {
        checkpoint = JSON.parse(String(row.setting_value)) as Checkpoint;
      } catch {
        return false;
      }
      if (
        !checkpoint ||
        !checkpoint.itemId ||
        checkpoint.stage !== "reserved" ||
        checkpoint.resourceId
      )
        return false;
      const store = new PluginDatabaseMigrationStore(db);
      const mapping = await store.findMapping(
        String(item.source_object_token),
        String(item.source_object_type),
        String(job.target_library_id),
      );
      if (mapping) return false;
      const [owner] = await db.select("migrate_item", {
        where: [eq("migrate_item_id", checkpoint.itemId)],
      });
      if (owner) {
        // A paused/blocked job can still have an in-flight item with an active
        // lease. Never release its reservation while that lease is alive.
        if (leaseActive(owner)) return false;
        const [ownerJob] = await db.select("migrate_job", {
          where: [eq("migrate_job_id", String(owner.migrate_job_id))],
        });
        const ownerStatus = String(owner.migrate_item_status);
        if (
          ownerJob &&
          String(ownerJob.migrate_job_status) === "running" &&
          (ownerStatus === "running" || ownerStatus === "queued")
        )
          return false;
      }
      const changed = await db.update(
        "migrate_item",
        {
          migrate_item_status: "queued",
          error_code: null,
          error_message: null,
          lock_time: null,
          finish_time: null,
          retry_cnt: 0,
          update_time: now(),
          version: Number(item.version) + 1,
        },
        [
          eq("migrate_item_id", itemId),
          eq("version", Number(item.version)),
          eq("migrate_item_status", String(item.migrate_item_status)),
        ],
      );
      if (changed !== 1) return false;
      const removed = await db.remove("migrate_setting", [
        eq("setting_key", key),
        eq("setting_value", String(row.setting_value)),
      ]);
      if (removed !== 1)
        throw new MigrationInterruption(
          "LEASE_LOST",
          "清理期间条目写入记录已经改变",
        );
      await store.refreshCounts(jobId);
      if (resume) await resumeInTransaction(db, job);
      return true;
    });
  }

  async release(lease: JobLease): Promise<void> {
    const released = await this.storage.update(
      "migrate_item",
      { migrate_item_status: "queued", lock_time: null, update_time: now() },
      this.itemLease(lease),
    );
    if (released !== 1) return;
  }

  async itemError(
    lease: JobLease,
    code: string,
    message: string,
    retry: boolean,
  ): Promise<void> {
    await this.withLease(lease, async (db) => {
      const [row] = await db.select("migrate_item", {
        where: [eq("migrate_item_id", lease.id)],
      });
      await db.update(
        "migrate_item",
        {
          migrate_item_status: retry ? "queued" : "failed",
          lock_time: null,
          retry_cnt: Number(row?.retry_cnt ?? 0) + 1,
          error_code: code,
          error_message: message.slice(0, 500),
          update_time: now(),
        },
        this.itemLease(lease),
      );
    });
  }

  override async resetFailedItems(jobId: string): Promise<number> {
    return this.storage.transaction((db) => this.requeueFailures(db, jobId));
  }

  async restartJob(jobId: string, version: number, retryFailed: boolean): Promise<number | undefined> {
    return this.storage.transaction(async (db) => {
      const [current] = await db.select("migrate_job", {
        where: [eq("migrate_job_id", jobId)],
      });
      if (!current || String(current.migrate_job_status) === "superseded")
        return undefined;
      const changed = await db.update(
        "migrate_job",
        {
          migrate_job_status: "running", version: version + 1, finish_time: null,
          error_code: null, error_message: null, update_time: now(),
        },
        [eq("migrate_job_id", jobId), eq("version", version)],
      );
      if (changed !== 1) return undefined;
      if (!retryFailed) return 0;
      const reset = await this.requeueFailures(db, jobId);
      await new PluginDatabaseMigrationStore(db).refreshCounts(jobId);
      return reset;
    });
  }

  private async requeueFailures(db: PluginDatabase, jobId: string): Promise<number> {
    const store = new PluginDatabaseMigrationStore(db);
    const job = await store.getJob(jobId);
    if (!job) return 0;
    const rows = await store.listItems(jobId);
    let reset = 0;
    for (const row of rows) {
      if (row.status !== "failed" || row.errorCode === "RECONCILIATION_REQUIRED")
        continue;
      if (row.errorCode === "TARGET_RESERVED") {
        const [reservation] = await db.select("migrate_setting", {
          where: [eq("setting_key", writeKey(row, job.targetLibraryId))],
        });
        const checkpoint = reservation
          ? JSON.parse(String(reservation.setting_value)) as Checkpoint
          : undefined;
        if (checkpoint && checkpoint.itemId !== row.migrateItemId) {
          const mapping = await store.findMapping(
            row.sourceObjectToken, row.sourceObjectType, job.targetLibraryId,
          );
          if (!mapping) continue;
        }
      }
      reset += await db.update(
        "migrate_item",
        {
          migrate_item_status: "queued",
          retry_cnt: 0,
          error_code: null,
          error_message: null,
          lock_time: null,
          finish_time: null,
          update_time: now(),
        },
        [
          eq("migrate_item_id", row.migrateItemId),
          eq("migrate_item_status", "failed"),
        ],
      );
    }
    return reset;
  }

  async getSetting(key: string): Promise<string | undefined> {
    const [row] = await this.storage.select("migrate_setting", {
      where: [eq("setting_key", key)],
    });
    return row?.setting_value === undefined || row.setting_value === null
      ? undefined
      : String(row.setting_value);
  }

  async claimSourceNote(key: string, claim: string): Promise<boolean> {
    try {
      return await this.storage.transaction(async (db) => {
        if ((await db.select("migrate_setting", { where: [eq("setting_key", key)], limit: 1 })).length ||
            (await db.select("migrate_setting", { where: [eq("setting_key", claim)], limit: 1 })).length)
          return false;
        const time = now();
        await db.insert("migrate_setting", [{
          migrate_setting_id: crypto.randomUUID(), setting_key: claim,
          setting_value: "creating", create_time: time, update_time: time,
        }]);
        return true;
      });
    } catch (error) {
      if ((error as { code?: string } | undefined)?.code === "conflict") return false;
      throw error;
    }
  }

  async releaseSourceNote(claim: string): Promise<void> {
    await this.storage.remove("migrate_setting", [eq("setting_key", claim)]);
  }

  async finishSourceNote(key: string, claim: string, resourceId: string): Promise<void> {
    const changed = await this.storage.update("migrate_setting", {
      setting_key: key,
      setting_value: resourceId,
      update_time: now(),
    }, [eq("setting_key", claim), eq("setting_value", "creating")]);
    if (changed !== 1)
      throw new MigrationInterruption("LEASE_LOST", "表格出处创建记录已变化，请核对目标知识库");
  }

  async publishStatus(
    jobId: string,
    status: string,
    error?: string,
    expectedVersion?: number,
  ): Promise<boolean> {
    const version = Number(expectedVersion ?? 0);
    const values: PluginDataRow = {
      migrate_job_status: status,
      update_time: now(),
      error_message: error ?? null,
      finish_time: ["done", "partial", "failed"].includes(status)
        ? now()
        : null,
      ...(version > 0 ? { version: version + 1 } : {}),
    };
    const where = [
      eq("migrate_job_id", jobId),
      eq("migrate_job_status", "running"),
      ...(version > 0 ? [eq("version", version)] : []),
    ];
    const changed = await this.storage.update("migrate_job", values, where);
    return changed === 1;
  }
}
