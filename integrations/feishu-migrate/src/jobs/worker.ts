import { createHash } from "node:crypto";
import { CONFIG } from "../config.js";
import type { DocaHttpClient } from "../doca/http-client.js";
import {
  DocaImportError,
  linkifyFileItems,
  type UploadedAsset,
} from "../doca/import-port.js";
import {
  requireRestrictedDocument,
  requireRestrictedLibrary,
} from "../doca/target.js";
import { FeishuApiError, FeishuSheetExportError } from "../feishu/client.js";
import type { FeishuClient } from "../feishu/client.js";
import { sheetBytesToSnapshot } from "../feishu/xlsx.js";
import {
  expectedSpreadsheetDigest,
  spreadsheetContentDigest,
} from "../doca/spreadsheet-verification.js";
import type {
  Materialize,
  MigrationItem,
  MigrationJob,
  MigrationMaterial,
} from "./contracts.js";
import { replaceMediaReferences, replaceSkippedMedia } from "../convert/media.js";
import { contentIssues } from "../convert/preflight.js";
import { degradeVideos } from "../convert/video.js";
import {
  replaceEmbeddedSheetLinks,
  type EmbeddedSheetLink,
} from "../convert/embedded.js";
import {
  documentDigest,
  documentMarks,
  firstMarkDifference,
  MigrationInterruption,
  writeKey,
  type Checkpoint,
  type EmbeddedSheetCheckpoint,
  type JobItem,
  type JobLease,
} from "./state.js";
import type { MigrationJobStore } from "./store.js";
import { sourceIndexDocument } from "./source-note.js";

export interface MigrationAccount {
  actorId: string;
  client: DocaHttpClient;
  materialize: Materialize;
  /** Needed to export embedded sheet blocks after the parent document exists. */
  feishu?: FeishuClient;
}

function asSheetExportError(error: unknown): FeishuSheetExportError | undefined {
  if (error instanceof FeishuSheetExportError) return error;
  if (
    error instanceof Error &&
    error.name === "FeishuSheetExportError" &&
    "exportCode" in error
  )
    return error as FeishuSheetExportError;
  return undefined;
}

function spreadsheetLink(resourceId: string): EmbeddedSheetLink {
  const url = `#/r/${encodeURIComponent(resourceId)}`;
  return { url, text: `内嵌电子表格：${url}` };
}

function unambiguousRejection(error: unknown): boolean {
  return (
    error instanceof DocaImportError &&
    [400, 401, 403, 404, 413, 415, 422, 429].includes(error.status)
  );
}

function stableSnapshotValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableSnapshotValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => key !== "id")
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, child]) => [key, stableSnapshotValue(child)]),
  );
}

/**
 * xlsx conversion assigns fresh workbook/sheet ids on every run; the digest
 * must ignore them so resuming an already materialized spreadsheet does not
 * look like a changed source.
 */
export function spreadsheetDigest(content: unknown): string {
  const snapshot = content as
    | { sheets?: Record<string, unknown> }
    | undefined;
  const sheets =
    snapshot?.sheets && typeof snapshot.sheets === "object"
      ? Object.values(snapshot.sheets)
          .map(stableSnapshotValue)
          .sort((a, b) =>
            JSON.stringify(a).localeCompare(JSON.stringify(b)),
          )
      : [stableSnapshotValue(content)];
  return createHash("sha256").update(JSON.stringify(sheets)).digest("hex");
}

export function sourceDigest(input: MigrationMaterial): string {
  const hash = createHash("sha256").update(
    input.format === "rich_text"
      ? documentDigest(input.content)
      : spreadsheetDigest(input.content),
  );
  for (const asset of [...(input.assets ?? [])].sort((a, b) =>
    a.marker.localeCompare(b.marker),
  )) {
    hash
      .update(JSON.stringify([asset.marker, asset.bytes.byteLength]))
      .update(asset.bytes);
  }
  return hash.digest("hex");
}

function reconcile(message: string): MigrationInterruption {
  return new MigrationInterruption("RECONCILIATION_REQUIRED", message);
}
function isBodyInitializationPending(error: unknown): boolean {
  return (
    error instanceof MigrationInterruption &&
    error.code === "RECONCILIATION_REQUIRED" &&
    error.message === "宿主未确认正文初始化，请检查目标文档"
  );
}


/** Runs `work` over `items` with a bounded number of concurrent tasks. */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      for (;;) {
        const index = next++;
        if (index >= items.length) return;
        results[index] = await work(items[index]!);
      }
    },
  );
  await Promise.all(runners);
  return results;
}

function retryBackoffMs(retryCnt: number): number {
  return Math.min(60_000, 5_000 * 2 ** Math.max(0, retryCnt - 1));
}

export class MigrationWorker {
  private timer?: ReturnType<typeof setInterval>;
  private stopper?: () => Promise<void>;
  private current?: Promise<void>;
  private stopping = false;
  private readonly retryAfter = new Map<string, number>();

  constructor(
    private readonly store: MigrationJobStore,
    private readonly accountFor: (
      job: MigrationJob,
    ) => Promise<MigrationAccount>,
    private readonly onError: (error: unknown) => void,
  ) {}

  start(): () => Promise<void> {
    if (this.stopper) return this.stopper;
    this.stopping = false;
    this.timer = setInterval(() => this.wake(), 5000);
    this.timer.unref();
    this.stopper = async () => {
      this.stopping = true;
      clearInterval(this.timer);
      this.timer = undefined;
      this.stopper = undefined;
      await this.current;
    };
    this.wake();
    return this.stopper;
  }

  wake(): void {
    if (this.current || this.stopping) return;
    this.current = this.tick()
      .catch(this.onError)
      .finally(() => {
        this.current = undefined;
      });
  }

  private async tick(): Promise<void> {
    let worked = false;
    for (const id of await this.store.activeJobs()) {
      if (this.stopping) break;
      try {
        if (await this.advance(id)) worked = true;
      } catch (error) {
        this.onError(error);
      }
    }
    // Resume at once while items remain; the fixed timer is only a fallback.
    if (worked && !this.stopping) setTimeout(() => this.wake(), 0);
  }

  private async advance(id: string): Promise<boolean> {
    const job = await this.store.getJob(id);
    if (job?.status !== "running") return false;
    const items = await this.store.listItems(id);
    if (
      !items.some(({ status }) => status === "queued" || status === "running")
    ) {
      const warnings: string[] = [];
      if (job.scanTruncated) warnings.push("来源扫描不完整，仅处理了扫描到并选中的条目");
      if (items.some((item) => item.status === "succeeded" && item.notes?.length))
        warnings.push("有内容未迁移或已降级，请查看条目说明");
      try {
        if (items.some((item) => item.status === "succeeded" && item.sourceObjectType === "sheet")) {
          const account = await this.accountFor(job);
          await requireRestrictedLibrary(account.client, job.targetLibraryId);
          await this.ensureSourceNotes(job, items, account);
        }
      } catch (error) {
        this.onError(error);
        warnings.push("表格出处未创建或结果待核对，请检查目标知识库");
      }
      await this.store.refreshCounts(id);
      const failures = items.filter(({ status }) => status === "failed");
      const skipped = items.filter(({ status }) => status === "skipped");
      if (skipped.length) warnings.push(`有 ${skipped.length} 个条目跳过或复用`);
      const result = failures.length === items.length
        ? "failed"
        : failures.length || warnings.length ? "partial" : "done";
      await this.store.publishStatus(
        id,
        result,
        warnings.length ? warnings.join("；") : undefined,
        job.version,
      );
      return false;
    }
    let account: MigrationAccount;
    try {
      account = await this.accountFor(job);
      await requireRestrictedLibrary(account.client, job.targetLibraryId);
    } catch (error) {
      // Credential/service failures must not leave the job running forever.
      await this.store.publishStatus(
        id,
        "blocked",
        error instanceof Error ? error.message : "无法以迁移账号检查目标知识库",
        job.version,
      );
      return false;
    }
    const pendingLevels = new Map<string, number>();
    for (const { status, sourceObjectToken, level = 0 } of items) {
      if (status !== "queued" && status !== "running") continue;
      pendingLevels.set(
        sourceObjectToken,
        Math.min(level, pendingLevels.get(sourceObjectToken) ?? level),
      );
    }
    const startedAt = Date.now();
    let processed = 0;
    let abort = false;
    const runnable = items.filter((item) => {
      if (this.stopping || abort) return false;
      if (item.status !== "queued" && item.status !== "running") return false;
      const parentLevel = item.parentToken
        ? pendingLevels.get(item.parentToken)
        : undefined;
      return !(parentLevel !== undefined && parentLevel < (item.level ?? 0));
    });
    const processItem = async (item: MigrationItem) => {
      if (this.stopping || abort) return;
      if (processed > 0 && Date.now() - startedAt >= CONFIG.passBudgetMs)
        return;
      const retryAt = this.retryAfter.get(item.migrateItemId);
      if (retryAt !== undefined && Date.now() < retryAt) return;
      // A retryable failure is requeued with a newer update_time. Do not spin
      // immediately on the same item; let the worker timer retry after backoff.
      if (item.retryCnt > 0 && item.updateTime) {
        const updated = Date.parse(item.updateTime);
        if (
          Number.isFinite(updated) &&
          Date.now() < updated + retryBackoffMs(item.retryCnt)
        )
          return;
      }
      const lease = await this.store.acquire(id, item.migrateItemId);
      if (!lease) return;
      const heartbeat = setInterval(() => {
        void this.store.keep(lease).catch(this.onError);
      }, CONFIG.heartbeatMs);
      heartbeat.unref();
      try {
        await this.migrate(job, item, lease, account);
        this.retryAfter.delete(item.migrateItemId);
      } catch (error) {
        if (
          error instanceof MigrationInterruption &&
          error.code === "LEASE_LOST"
        ) {
          abort = true;
          return;
        }
        if (
          error instanceof MigrationInterruption &&
          (error.code === "WORKER_STOPPED" || error.code === "WORKER_PAUSED")
        ) {
          await this.store.release(lease);
          abort = true;
          return;
        }
        if (
          (error instanceof DocaImportError ||
            error instanceof FeishuApiError) &&
          error.status === 401
        ) {
          await this.store.release(lease);
          await this.store.publishStatus(
            id,
            "blocked",
            "迁移凭证已失效，更新后请继续任务",
            job.version,
          );
          abort = true;
          return;
        }
        const sheetExport = asSheetExportError(error);
        const status =
          error instanceof DocaImportError || error instanceof FeishuApiError
            ? error.status
            : undefined;
        const code =
          sheetExport?.exportCode ??
          (error instanceof MigrationInterruption
            ? error.code
            : status
              ? `HTTP_${status}`
              : "MIGRATION_FAILED");
        const retry =
          !(error instanceof MigrationInterruption) &&
          !(
            sheetExport !== undefined &&
            sheetExport.exportCode !== "EXPORT_TASK_FAILED"
          ) &&
          (status === undefined ||
            status === 408 ||
            status === 429 ||
            status >= 500) &&
          item.retryCnt + 1 < Math.min(5, job.maxRetries);
        if (!retry)
          await this.store.discardReservation(
            lease,
            writeKey(item, job.targetLibraryId),
          );
        const message =
          sheetExport?.message ??
          (error instanceof MigrationInterruption || error instanceof DocaImportError
            ? error.message
            : error instanceof FeishuApiError
              ? `读取飞书失败（${error.status ?? error.code}）：${error.message}`
              : "迁移未完成，请重试或检查插件日志");
        await this.store.itemError(lease, code, message, retry);
        if (
          retry &&
          error instanceof FeishuApiError &&
          error.retryAfterMs
        )
          this.retryAfter.set(
            item.migrateItemId,
            Date.now() + error.retryAfterMs,
          );
        else if (!retry) this.retryAfter.delete(item.migrateItemId);
        if (
          !(
            error instanceof MigrationInterruption ||
            error instanceof FeishuApiError ||
            error instanceof DocaImportError
          )
        )
          this.onError(error);
      } finally {
        clearInterval(heartbeat);
      }
      processed += 1;
    };
    await mapLimit(runnable, CONFIG.itemConcurrency, processItem);
    if (processed > 0) await this.store.refreshCounts(id);
    else if (!this.stopping) await this.store.yieldJob(job);
    return processed > 0;
  }

  private async ensureSourceNotes(
    job: MigrationJob,
    items: readonly MigrationItem[],
    account: MigrationAccount,
  ): Promise<void> {
    const groups = new Map<string, MigrationItem[]>();
    const sheets = items.filter(
      (item) =>
        item.status === "succeeded" &&
        item.sourceObjectType === "sheet" &&
        !!item.resourceId,
    );
    const located = await mapLimit(sheets, 4, async (item) => {
      const target = await account.client.getResource(item.resourceId!);
      return { item, parent: target.parentId ?? job.targetParentId ?? "" };
    });
    for (const { item, parent } of located) {
      const group = groups.get(parent) ?? [];
      group.push(item);
      groups.set(parent, group);
    }
    for (const [parentId, group] of groups) {
      if (this.stopping || (await this.store.getJob(job.migrateJobId))?.status !== "running") return;
      const key = `source-note:v1:${job.migrateJobId}:${parentId || "root"}`;
      if (await this.store.getSetting(key)) continue;
      const claim = `${key}:creating`;
      if (!(await this.store.claimSourceNote(key, claim))) {
        if (await this.store.getSetting(key)) continue;
        throw reconcile("表格出处上次创建结果未知，请核对目标知识库");
      }
      const first = group[0]?.sourceObjectTitle ?? "表格迁移";
      const title = `出处：${first}${group.length > 1 ? `等${group.length}个表格` : ""}`.slice(0, 160);
      let resourceId: string;
      try {
        ({ resourceId } = await account.client.createDocument({
          title,
          libraryId: job.targetLibraryId,
          parentId: parentId || null,
          format: "rich_text",
          initialContent: sourceIndexDocument(first, group),
        }));
      } catch (error) {
        if (unambiguousRejection(error)) await this.store.releaseSourceNote(claim);
        throw error;
      }
      await this.store.finishSourceNote(key, claim, resourceId);
    }
  }

  private async prepareSpreadsheet(content: unknown, description: string): Promise<string> {
    try {
      return await expectedSpreadsheetDigest(content);
    } catch (error) {
      const missingSheet = error instanceof Error && error.message.includes("UNKNOWN_FORMULA_WORKSHEET");
      throw new MigrationInterruption(
        "XLSX_CONTENT_INCOMPATIBLE",
        missingSheet
          ? `${description}的公式引用了未包含的工作表，请迁移完整工作簿`
          : `${description}含有当前Doca不能导入的单元格、公式或表格结构`,
      );
    }
  }

  private async verifySpreadsheet(client: DocaHttpClient, id: string, expectedDigest: string) {
    try {
      const actual = await client.readSpreadsheetBack(id);
      if (spreadsheetContentDigest(actual) === expectedDigest) return;
    } catch (error) {
      if (error instanceof DocaImportError) {
        if (error.status === 401 || error.status === 429 || error.status >= 500) throw error;
        throw reconcile("表格已写入，但无法读取目标版本，请核对目标表格");
      }
      throw reconcile("表格已写入，但目标快照无法核验，请核对目标表格");
    }
    throw reconcile("读回工作表顺序、单元格、公式或合并范围与迁移内容不一致");
  }

  /** A parent is complete only once all referenced worksheets are verified. */
  private async syncEmbeddedSheets(input: {
    account: MigrationAccount;
    job: MigrationJob;
    material: MigrationMaterial;
    record: Checkpoint;
    write: (changes: Partial<Checkpoint>) => Promise<void>;
    parentId: string | null;
    boundary: () => Promise<void>;
  }): Promise<Map<string, EmbeddedSheetLink>> {
    const links = new Map<string, EmbeddedSheetLink>();
    const sheets = input.material.embeddedSheets ?? [];
    const state: Record<string, EmbeddedSheetCheckpoint> = {
      ...(input.record.embeddedSheets ?? {}),
    };
    const { client, feishu, actorId } = input.account;
    const { targetLibraryId } = input.job;

    for (const sheet of sheets) {
      const saved = state[sheet.marker];
      if (saved && !saved.imported)
        throw reconcile(`内嵌电子表格「${sheet.title}」未确认导入完成，请核对已创建的表格`);
      await input.boundary();
      if (!feishu)
        throw new MigrationInterruption("EMBEDDED_SHEET_UNAVAILABLE", "运行环境缺少飞书客户端");
      const { workbookToken, title } = await feishu.getEmbeddedSheet(sheet.token);
      const bytes = await feishu.exportSheet(workbookToken);
      let snapshot: unknown;
      try {
        ({ snapshot } = await sheetBytesToSnapshot(bytes, title));
      } catch (error) {
        const detail = error instanceof MigrationInterruption ? `：${error.message}` : "";
        throw new MigrationInterruption(
          error instanceof MigrationInterruption ? error.code : "XLSX_INVALID",
          `内嵌电子表格「${sheet.title}」无法转换${detail}`,
        );
      }
      const size = Buffer.byteLength(JSON.stringify(snapshot), "utf8");
      const limit = Math.min(CONFIG.maxInitialImportBytes, CONFIG.maxImportBodyBytes);
      if (size > limit)
        throw new MigrationInterruption("BODY_TOO_LARGE", `内嵌电子表格「${sheet.title}」超过导入上限（${size}/${limit} 字节）`);
      const expectedDigest = await this.prepareSpreadsheet(snapshot, `内嵌电子表格「${sheet.title}」`);
      if (saved?.imported) {
        await input.boundary();
        await requireRestrictedDocument(client, saved.resourceId, targetLibraryId, actorId);
        await this.verifySpreadsheet(client, saved.resourceId, expectedDigest);
        links.set(sheet.marker, spreadsheetLink(saved.resourceId));
        continue;
      }

      await input.boundary();
      await input.write({ stage: "creating" });
      let resourceId: string;
      try {
        ({ resourceId } = await client.createDocument({
          title: sheet.title.slice(0, 160),
          libraryId: targetLibraryId,
          parentId: input.parentId,
          format: "spreadsheet",
        }));
      } catch (error) {
        if (!unambiguousRejection(error))
          throw reconcile("创建内嵌电子表格未收到明确结果，请核对目标库，插件未重新创建");
        await input.write({ stage: "created" });
        throw error;
      }
      state[sheet.marker] = { resourceId, imported: false };
      await input.write({ stage: "created", embeddedSheets: { ...state } });

      await input.boundary();
      await requireRestrictedDocument(client, resourceId, targetLibraryId, actorId);
      try {
        await client.importContent(resourceId, { format: "spreadsheet", content: snapshot });
      } catch (error) {
        if (error instanceof DocaImportError && error.status === 401) throw error;
        throw reconcile(`内嵌电子表格「${sheet.title}」未完成写入，请核对已创建的表格`);
      }

      // Preserve the known import response before verification; a failed read
      // can then be retried without creating or re-importing the worksheet.
      state[sheet.marker] = { resourceId, imported: true };
      await input.write({ embeddedSheets: { ...state } });
      await input.boundary();
      await requireRestrictedDocument(client, resourceId, targetLibraryId, actorId);
      await this.verifySpreadsheet(client, resourceId, expectedDigest);
      links.set(sheet.marker, spreadsheetLink(resourceId));
    }
    return links;
  }

  private async migrate(
    job: MigrationJob,
    item: JobItem,
    lease: JobLease,
    account: MigrationAccount,
  ): Promise<void> {
    const { client, actorId, materialize } = account;
    const mappingKey = {
      sourceObjectToken: item.sourceObjectToken,
      sourceObjectType: item.sourceObjectType,
      targetLibraryId: job.targetLibraryId,
    };
    const lookup = () =>
      this.store.findMapping(
        item.sourceObjectToken,
        item.sourceObjectType,
        job.targetLibraryId,
      );
    const access = {
      // advance() checked the target library immediately before this item.
      libraryAt: Date.now(),
      documentId: undefined as string | undefined,
      documentAt: 0,
    };
    const ensureLibrary = async () => {
      if (Date.now() - access.libraryAt < CONFIG.permissionCacheMs) return;
      await requireRestrictedLibrary(client, job.targetLibraryId);
      access.libraryAt = Date.now();
    };
    const ensureDocument = async (id: string, force = false) => {
      if (
        !force &&
        access.documentId === id &&
        Date.now() - access.documentAt < CONFIG.permissionCacheMs
      )
        return;
      await requireRestrictedDocument(client, id, job.targetLibraryId, actorId);
      access.documentId = id;
      access.documentAt = Date.now();
    };
    const boundary = async () => {
      if (this.stopping)
        throw new MigrationInterruption("WORKER_STOPPED", "迁移服务正在停止");
      const current = await this.store.getJob(job.migrateJobId);
      if (current?.status !== "running")
        throw new MigrationInterruption(
          "WORKER_PAUSED",
          "任务已暂停或状态改变，当前条目回到队列",
        );
      await this.store.keep(lease);
      await ensureLibrary();
    };
    const useMapping = async (id: string, known?: Awaited<ReturnType<DocaHttpClient["getResource"]>>) => {
      await boundary();
      const resource = known ?? await client.getResource(id);
      const expected = item.sourceObjectType === "sheet" ? "spreadsheet" : "rich_text";
      if (resource.kind !== "document" || resource.libraryId !== job.targetLibraryId ||
          !["private", "collaborative"].includes(resource.accessState ?? "") ||
          !resource.role || resource.role === "none" || resource.format !== expected)
        throw reconcile("目标库已有迁移记录，但当前账号不能安全复用，请联系管理员核对");
      await this.store.finish(
        lease,
        undefined,
        { ...mappingKey, docaResourceId: id, migrateJobId: job.migrateJobId },
        {},
        [],
        true,
      );
    };
    let existing = await lookup();
    if (existing) {
      let stale = false;
      let target: Awaited<ReturnType<DocaHttpClient["getResource"]>> | undefined;
      try {
        target = await client.getResource(existing.docaResourceId);
      } catch (error) {
        if (!(error instanceof DocaImportError) || error.status !== 404) throw error;
        stale = await client.confirmsTrashedDocument(
          existing.docaResourceId, job.targetLibraryId, actorId,
        );
        if (!stale)
          throw reconcile("已迁移目标不存在或无权访问，保留原映射，请人工核对");
      }
      if (stale) {
        await this.store.removeMapping(
          item.sourceObjectToken,
          item.sourceObjectType,
          job.targetLibraryId,
          existing.docaResourceId,
        );
        existing = await lookup();
      }
      if (existing) {
        await useMapping(existing.docaResourceId, stale ? undefined : target);
        return;
      }
    }
    const key = writeKey(item, job.targetLibraryId);
    let record = await this.store.reserve(lease, key);
    const concurrentMapping = await lookup();
    if (concurrentMapping) {
      await this.store.discardReservation(lease, key);
      await useMapping(concurrentMapping.docaResourceId);
      return;
    }
    if (record.itemId !== item.migrateItemId)
      throw new MigrationInterruption(
        "TARGET_RESERVED",
        "同一来源与目标已有其他迁移条目，请先处理原条目再重试",
      );
    const write = async (changes: Partial<Checkpoint>) => {
      const next = { ...record, ...changes };
      // Keep large diagnostic marks off the host value limit. A new host keeps
      // them up to 32M characters; an older host (2M) gets one safe retry
      // without expectedMarks instead of failing the item on every attempt.
      if (next.expectedMarks && JSON.stringify(next).length > 30_000_000)
        delete next.expectedMarks;
      try {
        await this.store.checkpoint(lease, key, record, next);
      } catch (error) {
        if (
          next.expectedMarks &&
          error instanceof Error &&
          error.name === "PluginStorageError" &&
          /Invalid plugin storage input/i.test(error.message)
        ) {
          delete next.expectedMarks;
          await this.store.checkpoint(lease, key, record, next);
        } else throw error;
      }
      record = next;
    };
    if (record.stage === "creating" || record.stage === "uploading")
      throw reconcile(
        "上一次创建或上传未收到结果。请先核对目标知识库，插件未自动重发请求。",
      );

    const newDocumentParentId = async (): Promise<string | null> => {
      if ((item.level ?? 0) <= 0) return job.targetParentId ?? null;
      if (!item.parentToken)
        throw new MigrationInterruption(
          "PARENT_NOT_MIGRATED",
          "子文档缺少父节点 token",
        );
      for (const type of ["docx", "sheet"]) {
        const parent = await this.store.findMapping(
          item.parentToken,
          type,
          job.targetLibraryId,
        );
        if (parent) {
          const target = await client.getResource(parent.docaResourceId);
          const expected = type === "sheet" ? "spreadsheet" : "rich_text";
          if (target.kind !== "document" || target.libraryId !== job.targetLibraryId ||
              target.format !== expected || !["private", "collaborative"].includes(target.accessState ?? "") ||
              !["owner", "manager", "editor"].includes(target.role ?? ""))
            throw new MigrationInterruption("PARENT_NOT_MIGRATED", "已迁入的父文档不可作为目标目录");
          return parent.docaResourceId;
        }
      }
      throw new MigrationInterruption(
        "PARENT_NOT_MIGRATED",
        "父文档尚未成功迁移，子文档暂不创建",
      );
    };

    const verify = async () => {
      const id = record.resourceId;
      if (!id || !record.expectedDigest)
        throw reconcile("缺少目标文档或正文校验记录");
      await boundary();
      await ensureDocument(id);
      try {
        const readBack = await client.readBack(id);
        if (documentDigest(readBack) !== record.expectedDigest) {
          const difference = record.expectedMarks?.length
            ? firstMarkDifference(record.expectedMarks, documentMarks(readBack))
            : undefined;
          throw reconcile(difference ?? "读回正文与迁移内容不一致，请检查目标文档");
        }
      } catch (error) {
        if (error instanceof DocaImportError && error.status === 409)
          throw reconcile("宿主未确认正文初始化，请检查目标文档");
        if (error instanceof MigrationInterruption && error.code === "BODY_UNREADABLE")
          throw reconcile("未能读回完整正文，请检查目标文档");
        throw error;
      }
      await write({ stage: "verified", verification: "exact" });
    };

    // A timed-out import has a known target and fingerprint. Verify it without replaying the write.
    // Spreadsheet snapshots are not comparable through documentDigest; old
    // checkpoints without `format` were all rich_text.
    if (
      (record.format ?? "rich_text") === "rich_text" &&
      (record.stage === "importing" || record.stage === "imported" ||
        record.stage === "verified")
    ) {
      try {
        await verify();
      } catch (error) {
        if (record.stage === "importing" && isBodyInitializationPending(error)) {
          // The previous import response was ambiguous and the target has no
          // content state. Re-enter the normal import branch on the same
          // target instead of requiring manual cleanup/recreation.
          await write({ stage: "created" });
        } else throw error;
      }
    }
    const material = await materialize(item);
    if (!["rich_text", "spreadsheet"].includes(material.format))
      throw new MigrationInterruption("UNSUPPORTED", "当前只支持富文本和表格");
    if (
      material.format === "spreadsheet" &&
      record.stage === "importing" &&
      record.resourceId
    )
      throw reconcile(
        "上一次表格导入未收到明确结果，请先核对目标表格内容，插件未重新导入",
      );
    const spreadsheetExpectedDigest = material.format === "spreadsheet"
      ? await this.prepareSpreadsheet(material.content, "飞书电子表格")
      : undefined;
    const fingerprint = sourceDigest(material);
    if (record.sourceDigest && record.sourceDigest !== fingerprint)
      throw reconcile("源文档或素材在迁移期间发生变化，请对照已导入内容核对");
    const assets = material.assets ?? [];
    if (!record.resourceId && record.stage === "reserved") {
      const parentResourceId = await newDocumentParentId();
      await boundary();
      await write({
        stage: "creating",
        sourceDigest: fingerprint,
        format: material.format === "spreadsheet" ? "spreadsheet" : "rich_text",
      });
      let resourceId: string;
      try {
        ({ resourceId } = await client.createDocument({
          title: material.title.slice(0, 160),
          libraryId: job.targetLibraryId,
          parentId: parentResourceId,
          format: material.format,
        }));
      } catch (error) {
        if (!unambiguousRejection(error))
          throw reconcile(
            "创建文档未收到明确结果，请核对目标库，插件未重新创建",
          );
        await write({ stage: "reserved" });
        throw error;
      }
      await write({ resourceId, stage: "created" });
    }
    const id = record.resourceId;
    if (!id) throw reconcile("缺少目标文档 ID");
    const embeddedSheets = material.embeddedSheets ?? [];
    if (record.stage === "verified" && embeddedSheets.length > 0 &&
        embeddedSheets.some((sheet) => !record.embeddedSheets?.[sheet.marker]?.imported))
      throw reconcile("已写入的正文缺少内嵌表格导入记录，请核对目标文档");
    const embedded = embeddedSheets.length > 0 &&
      (record.stage === "created" || record.stage === "verified")
      ? await this.syncEmbeddedSheets({
          account,
          job,
          material,
          record,
          write,
          parentId: record.stage === "created" ? await newDocumentParentId() : null,
          boundary,
        })
      : new Map<string, EmbeddedSheetLink>();
    if (record.stage === "created") {
      for (const asset of assets) {
        if (record.assets[asset.marker]) continue;
        await boundary();
        await ensureDocument(id);
        await write({ stage: "uploading" });
        let uploaded: UploadedAsset;
        try {
          uploaded = await client.uploadAsset(id, asset);
        } catch (error) {
          if (!unambiguousRejection(error))
            throw reconcile("上传素材未收到明确结果，请核对目标文档附件");
          await write({ stage: "created" });
          throw error;
        }
        await write({
          stage: "created",
          assets: { ...record.assets, [asset.marker]: uploaded },
        });
      }
      const handles = new Map<string, string>();
      const files = new Map<string, { url: string; label: string }>();
      for (const asset of assets) {
        const uploaded = record.assets[asset.marker];
        if (!uploaded) throw new Error("素材上传记录不完整");
        if (uploaded.kind === "asset") handles.set(asset.marker, uploaded.id);
        else
          files.set(asset.marker, {
            url: `/api/v1/files/items/${encodeURIComponent(uploaded.id)}/content`,
            label: asset.name,
          });
      }
      let content = material.content;
      if (material.skippedAssets?.length) {
        const skippedMessages = new Map(
          material.skippedAssets.map((asset) => [
            asset.marker,
            `【素材未迁移：${asset.name}（${asset.reason}）】`,
          ]),
        );
        content = replaceSkippedMedia(content, skippedMessages);
      }
      content = replaceEmbeddedSheetLinks(
        replaceMediaReferences(linkifyFileItems(content, files), handles),
        embedded,
      );
      if (material.format === "rich_text" && CONFIG.videoMode === "attachment")
        content = degradeVideos(content).content;
      const contentBytes = Buffer.byteLength(
        JSON.stringify(content),
        "utf8",
      );
      if (contentBytes > CONFIG.maxInitialImportBytes)
        throw new MigrationInterruption(
          "BODY_TOO_LARGE",
          `导入正文 ${contentBytes} 字节，超过 Doca 的初始导入上限 ${CONFIG.maxInitialImportBytes} 字节；请拆分飞书文档后重试`,
        );
      if (contentBytes > CONFIG.maxImportBodyBytes)
        throw new MigrationInterruption(
          "BODY_TOO_LARGE",
          `导入正文 ${contentBytes} 字节，超过 Doca 的请求体上限 ${CONFIG.maxImportBodyBytes} 字节；请拆分飞书文档后重试`,
        );
      if (material.format === "rich_text") {
        const issues = contentIssues(content);
        if (issues.length > 0)
          throw new MigrationInterruption(
            "UNSUPPORTED_CONTENT",
            `导入前内容检查失败：${issues.slice(0, 5).join("；")}`,
          );
      }
      await boundary();
      await ensureDocument(id);
      const richText = material.format === "rich_text";
      await write({
        stage: "importing",
        ...(richText
          ? {
              expectedDigest: documentDigest(content),
              expectedMarks: documentMarks(content),
            }
          : {}),
      });
      let accepted = false;
      let recoveredImport = false;
      for (;;) {
        try {
          await client.importContent(id, {
            format: material.format,
            content,
          });
          accepted = true;
          break;
        } catch (error) {
          if (unambiguousRejection(error)) {
            await write({ stage: "created" });
            if (
              material.format === "spreadsheet" &&
              error instanceof DocaImportError &&
              error.status === 413
            )
              throw new MigrationInterruption(
                "BODY_TOO_LARGE",
                "目标表格超出 Doca 当前的导入大小或结构限制；请拆分飞书表格后重试",
              );
            throw error;
          }
          if (!richText)
            throw reconcile("表格导入未得到成功确认，请核对目标表格，插件未重发请求");
          try {
            await verify();
            break;
          } catch (verifyError) {
            if (!recoveredImport && isBodyInitializationPending(verifyError)) {
              // Ambiguous import + no document state: one safe retry on the
              // same target. If the state exists, import-initial will reject
              // and the normal reconciliation error remains.
              recoveredImport = true;
              await write({ stage: "created" });
              continue;
            }
            throw verifyError;
          }
        }
      }
      if (accepted) await write({ stage: "imported" });
    }
    if (record.stage === "imported" && material.format === "rich_text")
      await verify();
    if (
      material.format === "rich_text"
        ? record.stage !== "verified"
        : record.stage !== "imported"
    )
      throw reconcile("正文仍未完成校验");
    await boundary();
    await ensureDocument(id);
    if (spreadsheetExpectedDigest) {
      await this.verifySpreadsheet(client, id, spreadsheetExpectedDigest);
      await boundary();
      await ensureDocument(id);
    }
    await this.store.finish(
      lease,
      key,
      { ...mappingKey, docaResourceId: id, migrateJobId: job.migrateJobId },
      material.stats ?? {},
      (material.comments ?? []).map((comment) => ({
        ...comment,
        sourceObjectToken: item.sourceObjectToken,
        migrateJobId: job.migrateJobId,
      })),
      false,
      [
        ...(material.notes ?? []),
        ...(material.skippedAssets ?? []).map((asset) => ({ title: `${asset.name}（${asset.reason}）` })),
      ],
    );
  }
}
