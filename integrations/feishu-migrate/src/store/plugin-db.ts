import type {
  MigrationItem,
  MigrationItemStatus,
  MigrationJob,
  MigrationMapping,
  MigrationCommentRecord,
  MigrationStats,
  MigrationStore,
  UnsupportedNote,
} from "../jobs/contracts.js";
import type {
  CreateItemInput,
  CreateJobInput,
  JobSummary,
  JobScope,
} from "../routes.js";

export type PluginDataValue = string | number | null;
export type PluginDataRow = Readonly<Record<string, PluginDataValue>>;
export interface PluginDataFilter {
  readonly column: string;
  readonly operator: "=" | "!=" | "<" | "<=" | ">" | ">=";
  readonly value: PluginDataValue;
}
export interface PluginDataQuery {
  readonly where?: readonly PluginDataFilter[];
  readonly orderBy?: readonly { column: string; direction: "asc" | "desc" }[];
  readonly limit?: number;
}
export interface PluginDatabase {
  transaction?<T>(run: (db: PluginDatabase) => Promise<T>): Promise<T>;
  select(
    table: string,
    query?: PluginDataQuery,
  ): Promise<readonly PluginDataRow[]>;
  insert(table: string, rows: readonly PluginDataRow[]): Promise<void>;
  update(
    table: string,
    values: PluginDataRow,
    where: readonly PluginDataFilter[],
  ): Promise<number>;
  remove(table: string, where: readonly PluginDataFilter[]): Promise<number>;
}

function eq(column: string, value: PluginDataValue): PluginDataFilter {
  return { column, operator: "=", value };
}

function jobScope(scope?: JobScope): PluginDataFilter[] {
  return scope ? [eq("create_by", scope.creatorId), eq("target_library_id", scope.libraryId)] : [];
}

function maxRetriesOf(option: string): number {
  try {
    const parsed = JSON.parse(option) as { maxRetries?: unknown };
    return typeof parsed.maxRetries === "number" && parsed.maxRetries >= 0
      ? parsed.maxRetries
      : 3;
  } catch {
    return 3;
  }
}

function scanWasTruncated(value: PluginDataValue | undefined): boolean {
  if (typeof value !== "string") return false;
  try { return JSON.parse(value)?.truncated === true; }
  catch { return false; }
}

function personalCredentialsOf(option: string): boolean {
  try {
    return (JSON.parse(option) as { personalCredentials?: unknown }).personalCredentials === true;
  } catch {
    return false;
  }
}

function sessionCredentialOf(option: string): string | undefined {
  try {
    const value = JSON.parse(option) as { sessionCredentialId?: string };
    return typeof value.sessionCredentialId === "string"
      ? value.sessionCredentialId
      : undefined;
  } catch {
    return undefined;
  }
}

function credentialScopeOf(option: string): string | undefined {
  try {
    const value = JSON.parse(option) as { credentialScope?: unknown };
    return typeof value.credentialScope === "string"
      ? value.credentialScope
      : undefined;
  } catch {
    return undefined;
  }
}

function actorOf(option: string): string | undefined {
  try {
    const value = JSON.parse(option) as { docaActorId?: string };
    return typeof value.docaActorId === "string"
      ? value.docaActorId
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * MigrationStore backed by the host plugin database service.
 * The host API is query-based (no SQL), so atomic claim is expressed as a
 * conditional update and the affected-row count is the lock result.
 */
export class PluginDatabaseMigrationStore
  implements MigrationStore
{
  constructor(private readonly db: PluginDatabase) {}

  async getJob(migrateJobId: string): Promise<MigrationJob | undefined> {
    const row = (
      await this.db.select("migrate_job", {
        where: [eq("migrate_job_id", migrateJobId)],
      })
    )[0];
    if (!row) return undefined;
    return {
      migrateJobId: String(row.migrate_job_id),
      ...(row.create_by ? { createdBy: String(row.create_by) } : {}),
      targetLibraryId: String(row.target_library_id),
      ...(row.target_parent_id
        ? { targetParentId: String(row.target_parent_id) }
        : {}),
      maxRetries: maxRetriesOf(String(row.migrate_option)),
      actorId: actorOf(String(row.migrate_option)),
      sessionCredentialId: sessionCredentialOf(String(row.migrate_option)),
      personalCredentials: personalCredentialsOf(String(row.migrate_option)),
      credentialScope: credentialScopeOf(String(row.migrate_option)),
      ...(scanWasTruncated(row.scan_summary) ? { scanTruncated: true } : {}),
      status: String(row.migrate_job_status),
      version: Number(row.version ?? 1),
    };
  }

  async listItems(migrateJobId: string): Promise<MigrationItem[]> {
    // Host selects are capped at 1000 rows. Read the whole job in id order and
    // restore the dependency order (level, creation time, id) afterwards.
    const rows: PluginDataRow[] = [];
    let after: string | undefined;
    for (;;) {
      const page = await this.db.select("migrate_item", {
        where: [
          eq("migrate_job_id", migrateJobId),
          eq("is_deleted", 0),
          ...(after
            ? [{ column: "migrate_item_id", operator: ">" as const, value: after }]
            : []),
        ],
        orderBy: [{ column: "migrate_item_id", direction: "asc" }],
        limit: 1000,
      });
      rows.push(...page);
      if (page.length < 1000) break;
      const next = String(page[page.length - 1]?.migrate_item_id ?? "");
      if (!next || next === after) break;
      after = next;
    }
    rows.sort((a, b) =>
      Number(a.level ?? 0) - Number(b.level ?? 0) ||
      String(a.create_time).localeCompare(String(b.create_time)) ||
      String(a.migrate_item_id).localeCompare(String(b.migrate_item_id)),
    );
    return rows.map((row) => ({
      migrateItemId: String(row.migrate_item_id),
      migrateJobId: String(row.migrate_job_id),
      sourceObjectToken: String(row.source_object_token),
      sourceObjectType: String(row.source_object_type),
      sourceObjectTitle: String(row.source_object_title),
      ...(row.source_url ? { sourceUrl: String(row.source_url) } : {}),
      ...(row.parent_token ? { parentToken: String(row.parent_token) } : {}),
      level: Number(row.level ?? 0),
      ...(row.item_type ? { itemType: String(row.item_type) } : {}),
      ...(row.notes
        ? { notes: JSON.parse(String(row.notes)) as { title: string; url?: string }[] }
        : {}),
      status: String(row.migrate_item_status) as MigrationItemStatus,
      retryCnt: Number(row.retry_cnt ?? 0),
      ...(row.lock_time ? { lockTime: String(row.lock_time) } : {}),
      ...(row.doca_resource_id
        ? { resourceId: String(row.doca_resource_id) }
        : {}),
      ...(row.error_code ? { errorCode: String(row.error_code) } : {}),
      ...(row.error_message ? { errorMessage: String(row.error_message) } : {}),
      updateTime: String(row.update_time),
      stats: {
        blockCnt: Number(row.block_cnt ?? 0),
        tableCnt: Number(row.table_cnt ?? 0),
        imageCnt: Number(row.image_cnt ?? 0),
        attachmentCnt: Number(row.attachment_cnt ?? 0),
        commentCnt: Number(row.comment_cnt ?? 0),
        contentSize: Number(row.content_size ?? 0),
      },
      ...(row.error_code ? { errorCode: String(row.error_code) } : {}),
      ...(row.error_message ? { errorMessage: String(row.error_message) } : {}),
    }));
  }

  async listMappings(targetLibraryId: string): Promise<MigrationMapping[]> {
    // Host selects return at most 100 rows unless a limit is supplied. Page by
    // the mapping primary key so legacy scans do not silently stop at 100.
    const rows: PluginDataRow[] = [];
    let after: string | undefined;
    for (;;) {
      const page = await this.db.select("migrate_mapping", {
        where: [
          eq("target_library_id", targetLibraryId),
          ...(after
            ? [{ column: "migrate_mapping_id", operator: ">" as const, value: after }]
            : []),
        ],
        orderBy: [{ column: "migrate_mapping_id", direction: "asc" }],
        limit: 1000,
      });
      rows.push(...page);
      if (page.length < 1000) break;
      const next = String(page[page.length - 1]?.migrate_mapping_id ?? "");
      if (!next || next === after) break;
      after = next;
    }
    return rows.map((row) => ({
      sourceObjectToken: String(row.source_object_token),
      sourceObjectType: String(row.source_object_type),
      targetLibraryId: String(row.target_library_id),
      docaResourceId: String(row.doca_resource_id),
      ...(row.migrate_job_id
        ? { migrateJobId: String(row.migrate_job_id) }
        : {}),
    }));
  }

  async findMapping(
    sourceObjectToken: string,
    sourceObjectType: string,
    targetLibraryId: string,
  ): Promise<MigrationMapping | undefined> {
    const row = (
      await this.db.select("migrate_mapping", {
        where: [
          eq("source_object_token", sourceObjectToken),
          eq("source_object_type", sourceObjectType),
          eq("target_library_id", targetLibraryId),
        ],
      })
    )[0];
    return row
      ? {
          sourceObjectToken: String(row.source_object_token),
          sourceObjectType: String(row.source_object_type),
          targetLibraryId: String(row.target_library_id),
          docaResourceId: String(row.doca_resource_id),
          ...(row.migrate_job_id
            ? { migrateJobId: String(row.migrate_job_id) }
            : {}),
        }
      : undefined;
  }

  async removeMapping(
    sourceObjectToken: string,
    sourceObjectType: string,
    targetLibraryId: string,
    resourceId: string,
  ): Promise<void> {
    await this.db.remove("migrate_mapping", [
      eq("source_object_token", sourceObjectToken),
      eq("source_object_type", sourceObjectType),
      eq("target_library_id", targetLibraryId),
      eq("doca_resource_id", resourceId),
    ]);
  }

  async saveMapping(mapping: MigrationMapping): Promise<void> {
    const existing = await this.findMapping(
      mapping.sourceObjectToken,
      mapping.sourceObjectType,
      mapping.targetLibraryId,
    );
    if (existing) return;
    await this.db.insert("migrate_mapping", [
      {
        migrate_mapping_id: crypto.randomUUID(),
        source_object_token: mapping.sourceObjectToken,
        source_object_type: mapping.sourceObjectType,
        target_library_id: mapping.targetLibraryId,
        doca_resource_id: mapping.docaResourceId,
        migrate_job_id: mapping.migrateJobId ?? "",
        create_time: new Date().toISOString(),
      },
    ]);
  }

  async claimItem(
    migrateItemId: string,
    lockTime: string,
    lockTimeoutMs: number,
  ): Promise<boolean> {
    const now = new Date().toISOString();
    const claimed = await this.db.update(
      "migrate_item",
      { migrate_item_status: "running", lock_time: lockTime, update_time: now },
      [
        eq("migrate_item_id", migrateItemId),
        eq("migrate_item_status", "queued"),
      ],
    );
    if (claimed === 1) return true;
    const staleBefore = new Date(
      Date.parse(lockTime) - lockTimeoutMs,
    ).toISOString();
    const reclaimed = await this.db.update(
      "migrate_item",
      { migrate_item_status: "running", lock_time: lockTime, update_time: now },
      [
        eq("migrate_item_id", migrateItemId),
        eq("migrate_item_status", "running"),
        { column: "lock_time", operator: "<", value: staleBefore },
      ],
    );
    return reclaimed === 1;
  }

  async renewLock(
    migrateItemId: string,
    previousLockTime: string,
  ): Promise<boolean> {
    const changed = await this.db.update(
      "migrate_item",
      { lock_time: new Date().toISOString() },
      [
        eq("migrate_item_id", migrateItemId),
        eq("migrate_item_status", "running"),
        eq("lock_time", previousLockTime),
      ],
    );
    return changed === 1;
  }

  async listComments(jobId: string) {
    const rows: PluginDataRow[] = [];
    let after: string | undefined;
    for (;;) {
      const where: PluginDataFilter[] = [eq("migrate_job_id", jobId)];
      if (after !== undefined)
        where.push({ column: "migrate_comment_id", operator: ">", value: after });
      const batch = await this.db.select("migrate_comment", {
        where,
        orderBy: [{ column: "migrate_comment_id", direction: "asc" }],
        limit: 500,
      });
      rows.push(...batch);
      if (batch.length < 500) break;
      const next = String(batch[batch.length - 1]!.migrate_comment_id);
      if (!next || next === after) throw new Error("评论报告分页未能继续");
      after = next;
    }
    rows.sort((a, b) => Number(a.display_no) - Number(b.display_no) ||
      String(a.source_comment_id).localeCompare(String(b.source_comment_id)));
    return rows.map((row) => ({
      sourceCommentId: String(row.source_comment_id),
      displayNo: Number(row.display_no),
      isWhole: Number(row.is_whole) === 1,
      isSolved: Number(row.is_solved) === 1,
      ...(row.author_name ? { authorName: String(row.author_name) } : {}),
      ...(row.comment_time ? { commentTime: String(row.comment_time) } : {}),
      ...(row.author_open_id
        ? { authorOpenId: String(row.author_open_id) }
        : {}),
      ...(row.solver_open_id
        ? { solverOpenId: String(row.solver_open_id) }
        : {}),
      ...(row.quote_content ? { quoteContent: String(row.quote_content) } : {}),
      replyCnt: Number(row.reply_cnt ?? 0),
    }));
  }

  async completeItem(
    migrateItemId: string,
    docaResourceId: string,
    stats: MigrationStats,
    notes?: readonly UnsupportedNote[],
  ): Promise<void> {
    const now = new Date().toISOString();
    const [row] = await this.db.select("migrate_item", {
      where: [eq("migrate_item_id", migrateItemId)],
    });
    const existingNotes = row?.notes
      ? (JSON.parse(String(row.notes)) as UnsupportedNote[])
      : [];
    const mergedNotes = [...existingNotes, ...(notes ?? [])];
    await this.db.update(
      "migrate_item",
      {
        migrate_item_status: "succeeded",
        doca_resource_id: docaResourceId,
        block_cnt: stats.blockCnt ?? 0,
        table_cnt: stats.tableCnt ?? 0,
        image_cnt: stats.imageCnt ?? 0,
        attachment_cnt: stats.attachmentCnt ?? 0,
        comment_cnt: stats.commentCnt ?? 0,
        content_size: stats.contentSize ?? 0,
        notes: mergedNotes.length > 0 ? JSON.stringify(mergedNotes) : null,
        finish_time: now,
        update_time: now,
      },
      [eq("migrate_item_id", migrateItemId)],
    );
  }

  async failItem(
    migrateItemId: string,
    errorCode: string,
    errorMessage: string,
    retryable: boolean,
    maxRetries: number,
  ): Promise<void> {
    const rows = await this.db.select("migrate_item", {
      where: [eq("migrate_item_id", migrateItemId)],
    });
    const current = Number(rows[0]?.retry_cnt ?? 0) + 1;
    const status = retryable && current < maxRetries ? "queued" : "failed";
    await this.db.update(
      "migrate_item",
      {
        retry_cnt: current,
        migrate_item_status: status,
        error_code: errorCode,
        error_message: errorMessage,
        update_time: new Date().toISOString(),
      },
      [eq("migrate_item_id", migrateItemId)],
    );
  }

  async saveComments(
    comments: readonly MigrationCommentRecord[],
  ): Promise<void> {
    for (const comment of comments) {
      const existing = await this.db.select("migrate_comment", {
        where: [
          eq("source_comment_id", comment.sourceCommentId),
          eq("migrate_job_id", comment.migrateJobId),
        ],
      });
      if (existing.length > 0) continue;
      await this.db.insert("migrate_comment", [
        {
          migrate_comment_id: crypto.randomUUID(),
          source_comment_id: comment.sourceCommentId,
          migrate_job_id: comment.migrateJobId,
          source_object_token: comment.sourceObjectToken,
          display_no: comment.displayNo,
          is_whole: comment.isWhole ? 1 : 0,
          is_solved: comment.isSolved ? 1 : 0,
          solver_open_id: comment.solverOpenId ?? null,
          author_open_id: comment.authorOpenId,
          author_name: comment.authorName ?? null,
          quote_content: comment.quoteContent ?? null,
          reply_cnt: comment.replyCnt,
          comment_time: comment.commentTime ?? null,
          create_time: new Date().toISOString(),
        },
      ]);
    }
  }

  async createJobWithItems(
    input: CreateJobInput,
    items: readonly CreateItemInput[],
  ): Promise<string> {
    if (!this.db.transaction) {
      const id = await this.createJob(input);
      await this.createItems(id, items);
      return id;
    }
    return this.db.transaction(async (tx) => {
      const scoped = new PluginDatabaseMigrationStore(tx);
      const id = await scoped.createJob(input);
      await scoped.createItems(id, items);
      return id;
    });
  }

  async createJob(input: CreateJobInput): Promise<string> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.db.insert("migrate_job", [
      {
        migrate_job_id: id,
        source_object_type: input.sourceObjectType,
        source_object_token: input.sourceObjectToken,
        source_object_title: input.sourceObjectTitle,
        source_url: input.sourceUrl ?? null,
        source_mode: input.sourceMode ?? "single",
        include_children: input.includeChildren ? 1 : 0,
        target_library_id: input.targetLibraryId,
        target_parent_id: input.targetParentId ?? null,
        scan_summary: input.scanSummary
          ? JSON.stringify(input.scanSummary)
          : null,
        migrate_option: JSON.stringify(input.option),
        migrate_job_status: "pending",
        total_item_cnt: 0,
        succeeded_item_cnt: 0,
        failed_item_cnt: 0,
        skipped_item_cnt: 0,
        error_code: null,
        error_message: null,
        start_time: null,
        finish_time: null,
        create_by: input.createdBy,
        create_time: now,
        update_time: now,
        is_deleted: 0,
        version: 1,
      },
    ]);
    return id;
  }

  async createItems(
    migrateJobId: string,
    items: readonly CreateItemInput[],
  ): Promise<void> {
    const base = Date.now();
    const now = new Date().toISOString();
    // Plugin storage rejects one insert with over 1000 rows. Split a large
    // source tree into chunks; createJobWithItems still wraps this in one
    // transaction.
    const rows = items.map((item, index) => ({
      // Preserve the caller's source order for siblings; listItems sorts by
      // level then create_time, so a shared timestamp would randomize them.
      migrate_item_id: crypto.randomUUID(),
      migrate_job_id: migrateJobId,
      source_object_token: item.sourceObjectToken,
      source_object_type: item.sourceObjectType,
      source_object_title: item.sourceObjectTitle,
      source_url: item.sourceUrl ?? null,
      parent_token: item.parentToken ?? null,
      level: item.level ?? 0,
      item_type: item.itemType ?? item.sourceObjectType,
      notes: item.notes?.length ? JSON.stringify(item.notes) : null,
      migrate_item_status: "queued",
      doca_resource_id: null,
      resource_format: null,
      block_cnt: 0,
      table_cnt: 0,
      image_cnt: 0,
      attachment_cnt: 0,
      comment_cnt: 0,
      content_size: 0,
      retry_cnt: 0,
      error_code: null,
      error_message: null,
      lock_time: null,
      start_time: null,
      finish_time: null,
      create_time: new Date(base + index).toISOString(),
      update_time: new Date(base + index).toISOString(),
      is_deleted: 0,
      version: 1,
    }));
    for (let offset = 0; offset < rows.length; offset += 500)
      await this.db.insert("migrate_item", rows.slice(offset, offset + 500));
    await this.db.update(
      "migrate_job",
      { total_item_cnt: items.length, update_time: now },
      [eq("migrate_job_id", migrateJobId)],
    );
  }

  async listJobs(limit = 50, scope?: JobScope): Promise<JobSummary[]> {
    const rows = await this.db.select("migrate_job", {
      where: [eq("is_deleted", 0), ...jobScope(scope)],
      orderBy: [{ column: "create_time", direction: "desc" }],
      limit,
    });
    return rows.map((row) => this.toSummary(row));
  }

  async getJobSummary(id: string, scope?: JobScope): Promise<JobSummary | undefined> {
    const row = (
      await this.db.select("migrate_job", {
        where: [eq("migrate_job_id", id), eq("is_deleted", 0), ...jobScope(scope)],
      })
    )[0];
    return row ? this.toSummary(row) : undefined;
  }

  async setJobStatus(migrateJobId: string, status: string): Promise<void> {
    await this.db.update(
      "migrate_job",
      { migrate_job_status: status, update_time: new Date().toISOString() },
      [eq("migrate_job_id", migrateJobId)],
    );
  }

  async compareAndSetJobStatus(
    migrateJobId: string,
    expectedVersion: number,
    status: string,
  ): Promise<boolean> {
    const changed = await this.db.update(
      "migrate_job",
      {
        migrate_job_status: status,
        version: expectedVersion + 1,
        update_time: new Date().toISOString(),
      },
      [eq("migrate_job_id", migrateJobId), eq("version", expectedVersion)],
    );
    return changed === 1;
  }

  async resetFailedItems(migrateJobId: string): Promise<number> {
    return this.db.update(
      "migrate_item",
      {
        migrate_item_status: "queued",
        retry_cnt: 0,
        error_code: null,
        error_message: null,
        lock_time: null,
        finish_time: null,
        update_time: new Date().toISOString(),
      },
      [eq("migrate_job_id", migrateJobId), eq("migrate_item_status", "failed")],
    );
  }

  async refreshCounts(migrateJobId: string): Promise<void> {
    const items = await this.listItems(migrateJobId);
    const count = (status: MigrationItemStatus) =>
      items.filter((item) => item.status === status).length;
    await this.db.update(
      "migrate_job",
      {
        succeeded_item_cnt: count("succeeded"),
        failed_item_cnt: count("failed"),
        skipped_item_cnt: count("skipped"),
        update_time: new Date().toISOString(),
      },
      [eq("migrate_job_id", migrateJobId)],
    );
  }

  private toSummary(row: PluginDataRow): JobSummary {
    return {
      migrateJobId: String(row.migrate_job_id),
      sourceObjectType: String(row.source_object_type),
      sourceObjectToken: String(row.source_object_token),
      sourceObjectTitle: String(row.source_object_title),
      targetLibraryId: String(row.target_library_id),
      migrateJobStatus: String(row.migrate_job_status),
      totalItemCnt: Number(row.total_item_cnt ?? 0),
      succeededItemCnt: Number(row.succeeded_item_cnt ?? 0),
      failedItemCnt: Number(row.failed_item_cnt ?? 0),
      skippedItemCnt: Number(row.skipped_item_cnt ?? 0),
      createTime: String(row.create_time),
      version: Number(row.version ?? 1),
      ...(row.error_message ? { errorMessage: String(row.error_message) } : {}),
      ...(scanWasTruncated(row.scan_summary) ? { scanTruncated: true } : {}),
    };
  }
}
