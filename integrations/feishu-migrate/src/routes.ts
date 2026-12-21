import { CONFIG } from "./config.js";
import { MigrationInterruption } from "./jobs/state.js";
import type { MigrationItem } from "./jobs/contracts.js";
import type { ScanResult } from "./feishu/scan.js";
import type { LegacySheetScanState } from "./legacy-sheets.js";
import type {
  CreateItemInput,
  CreateJobInput,
  JobSummary,
} from "./jobs/contracts.js";

const JOB_BODY_LIMIT = 8 * 1024 * 1024;
export type {
  CreateItemInput,
  CreateJobInput,
  JobSummary,
} from "./jobs/contracts.js";

export interface AdminRequest {
  readonly params: Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly principalId: string;
  readonly headers?: Readonly<
    Record<string, string | readonly string[] | undefined>
  >;
  readonly query?: Readonly<Record<string, string | undefined>>;
}

export interface AdminResponse {
  status(code: number): AdminResponse;
  json(body: unknown): void;
}

export interface AdminRoute {
  readonly method: "GET" | "POST" | "PUT";
  readonly path: string;
  readonly admin: true;
  readonly bodyLimit?: number;
  handle(request: AdminRequest, response: AdminResponse): Promise<void>;
}

export type MigrationRoute = Omit<AdminRoute, "admin"> & { readonly admin: boolean };
export type JobScope = { readonly creatorId: string; readonly libraryId: string };

export interface AdminStore {
  confirmItemTarget?(
    jobId: string,
    itemId: string,
    resourceId: string,
    options?: { incomplete?: boolean },
  ): Promise<boolean>;
  createJobWithItems?(
    input: CreateJobInput,
    items: readonly CreateItemInput[],
  ): Promise<string>;
  listJobs(limit?: number, scope?: JobScope): Promise<JobSummary[]>;
  getJobSummary(id: string, scope?: JobScope): Promise<JobSummary | undefined>;
  createJob(input: CreateJobInput): Promise<string>;
  createItems(jobId: string, items: readonly CreateItemInput[]): Promise<void>;
  listItems(jobId: string): Promise<MigrationItem[]>;
  listComments?(jobId: string): Promise<
    {
      sourceCommentId: string;
      displayNo: number;
      isWhole: boolean;
      isSolved: boolean;
      authorName?: string;
      authorOpenId?: string;
      solverOpenId?: string;
      quoteContent?: string;
      commentTime?: string;
      replyCnt: number;
    }[]
  >;
  setJobStatus(jobId: string, status: string): Promise<void>;
  compareAndSetJobStatus?(
    jobId: string,
    expectedVersion: number,
    status: string,
  ): Promise<boolean>;
  restartJob(jobId: string, expectedVersion: number, retryFailed: boolean): Promise<number | undefined>;
  refreshCounts(jobId: string): Promise<void>;
}

export interface RouteDeps {
  store: AdminStore;
  /** Starts a job in the background; resolve when the run is scheduled. */
  startJob(jobId: string): Promise<void>;
  /** Optional guard: reject libraries the migration account cannot use. */
  validateLibrary?: (
    libraryId: string,
    cookie?: string,
  ) => Promise<boolean | { ok: boolean; message?: string }>;
  /** Optional guard: fail fast when the migration session is expired. */
  validateSession?: (cookie?: string) => Promise<boolean>;
  /** Clears an unfinished target document so the item can be migrated again. */
  resetTarget?: (jobId: string, itemId: string, cookie?: string) => Promise<boolean>;
  clearFailedTargets?: (jobId: string, cookie?: string) => Promise<{
    cleared: number;
    skipped: number;
    errors: { itemId: string; title: string; message: string }[];
    resumed: boolean;
  }>;
  /** Verifies a manually confirmed document belongs to the job target. */
  validateTarget?: (
    resourceId: string,
    jobId: string,
    itemId: string,
    options?: { allowIncomplete?: boolean },
    cookie?: string,
  ) => Promise<boolean>;
  /** Explains, on the target document, why its content may be incomplete. */
  appendIncompleteNote?: (
    jobId: string,
    resourceId: string,
    cookie?: string,
  ) => Promise<void>;
  /** Persists the caller's Doca session for this job. */
  createSession?: (cookie: string) => Promise<string>;
  currentUser?: (
    cookie: string,
  ) => Promise<{ id: string; displayName: string; admin: boolean } | null>;
  listLibraries?: (
    cookie: string,
    query: string,
  ) => Promise<{ id: string; title: string }[]>;
  scanSource?: (input: {
    source: string;
    includeChildren: boolean;
    maxDepth?: number;
    maxItems?: number;
    targetLibraryId?: string;
  }) => Promise<ScanResult>;
  listTree?: (
    cookie: string,
    libraryId: string,
  ) => Promise<
    {
      id: string;
      title: string;
      kind?: string;
      parentId?: string | null;
      format?: string;
    }[]
  >;
  startLegacySheetsScan?: (
    libraryId: string,
    cookie: string,
    options?: { deep?: boolean },
  ) => Promise<{ scanId: string }>;
  getLegacySheetsScan?: (
    libraryId: string,
    scanId: string,
  ) => Promise<LegacySheetScanState | undefined>;
  cancelLegacySheetsScan?: (
    libraryId: string,
    scanId: string,
  ) => Promise<boolean>;
  rebuildLegacySheets?: (
    libraryId: string,
    cookie: string,
    principalId: string,
    candidate: {
      sourceObjectToken: string;
      sourceObjectType: string;
      targetResourceId: string;
      confirmIncomplete?: boolean;
    },
  ) => Promise<{ migrateJobId: string; oldJobId: string; targetResourceId: string }>;
  preflight?: (
    targetLibraryId: string,
    jobId?: string,
    cookie?: string,
  ) => Promise<Record<string, unknown>>;
  now?: () => Date;
}

function cookieValue(
  headers: AdminRequest["headers"],
  name: string,
): string | undefined {
  const raw: unknown = headers?.cookie ?? headers?.Cookie;
  const value = Array.isArray(raw)
    ? raw.join("; ")
    : (raw as string | undefined);
  if (!value) return undefined;
  for (const part of value.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name && rest.length > 0) return rest.join("=");
  }
  return undefined;
}

function json(response: AdminResponse, status: number, body: unknown): void {
  response.status(status).json(body);
}

function upstreamFailure(response: AdminResponse, error: unknown): boolean {
  const status = (error as { status?: number } | undefined)?.status;
  if (status === 401) {
    json(response, 401, { message: "登录会话已失效，请重新登录" });
    return true;
  }
  if (status === 403) {
    json(response, 403, { message: "当前账号无权访问该Doca资源" });
    return true;
  }
  if (status !== undefined) {
    json(response, 502, { message: "Doca接口暂时不可用，请稍后重试" });
    return true;
  }
  return false;
}

function parseCreateJob(body: unknown):
  | {
      job: CreateJobInput;
      items: CreateItemInput[];
    }
  | undefined {
  if (!body || typeof body !== "object") return undefined;
  const value = body as Record<string, unknown>;
  const text = (key: string): string | undefined =>
    typeof value[key] === "string" && (value[key] as string).trim()
      ? (value[key] as string).trim()
      : undefined;
  const sourceObjectType = text("sourceObjectType");
  const sourceObjectToken = text("sourceObjectToken");
  const sourceObjectTitle = text("sourceObjectTitle");
  const targetLibraryId = text("targetLibraryId");
  const targetParentId =
    typeof value.targetParentId === "string" && value.targetParentId.trim()
      ? value.targetParentId.trim()
      : null;
  const includeChildren = value.includeChildren === true;
  const sourceMode =
    value.sourceMode === "children" || includeChildren ? "children" : "single";
  const rawItems = value.items;
  if (
    !sourceObjectType ||
    !sourceObjectToken ||
    !targetLibraryId ||
    !Array.isArray(rawItems)
  )
    return undefined;
  const items: CreateItemInput[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") return undefined;
    const item = entry as Record<string, unknown>;
    if (typeof item.token !== "string" || !item.token.trim()) return undefined;
    items.push({
      sourceObjectToken: item.token.trim(),
      sourceObjectType: typeof item.type === "string" ? item.type : "docx",
      itemType: typeof item.type === "string" ? item.type : "docx",
      ...(typeof item.parentToken === "string" && item.parentToken.trim()
        ? { parentToken: item.parentToken.trim() }
        : {}),
      ...(typeof item.level === "number" && Number.isFinite(item.level)
        ? { level: Math.max(0, Math.floor(item.level)) }
        : {}),
      ...(Array.isArray(item.notes)
        ? {
            notes: item.notes
              .filter(
                (note): note is { title: string; url?: string } =>
                  !!note &&
                  typeof note === "object" &&
                  typeof (note as { title?: unknown }).title === "string",
              )
              .map((note) => ({
                title: note.title,
                ...(typeof note.url === "string" && /^https?:\/\//i.test(note.url)
                  ? { url: note.url }
                  : {}),
              })),
          }
        : {}),
      sourceObjectTitle:
        typeof item.title === "string" && item.title.trim()
          ? item.title.trim()
          : item.token.trim(),
      ...(typeof item.url === "string" && /^https?:\/\//i.test(item.url)
        ? { sourceUrl: item.url }
        : {}),
    });
  }
  if (items.length === 0)
    return undefined;
  return {
    job: {
      sourceObjectType,
      sourceObjectToken,
      sourceObjectTitle: sourceObjectTitle ?? sourceObjectToken,
      sourceUrl: text("sourceUrl") ?? sourceObjectToken,
      sourceMode,
      includeChildren,
      ...(value.scanSummary && typeof value.scanSummary === "object" &&
        (value.scanSummary as { truncated?: unknown }).truncated === true
        ? { scanSummary: { truncated: true } }
        : {}),
      targetLibraryId,
      ...(targetParentId ? { targetParentId } : {}),
      option:
        typeof value.option === "object" && value.option
          ? (value.option as Record<string, unknown>)
          : {},
      createdBy: "",
    },
    items,
  };
}

/** Admin routes; the host enforces `admin: true` before calling `handle`. */
export function createAdminRoutes(deps: RouteDeps): MigrationRoute[] {
  return taskRoutes(deps);
}

function taskRoutes(deps: RouteDeps, scope?: JobScope): MigrationRoute[] {
  const { store, startJob } = deps;

  async function preflight(
    response: AdminResponse,
    libraryId: string,
    jobId?: string,
    cookie?: string,
  ) {
    try {
      return {
        ok: true as const,
        option: await deps.preflight?.(libraryId, jobId, cookie),
      };
    } catch (error) {
      json(response, 400, {
        message: error instanceof Error ? error.message : "迁移预检失败",
      });
      return { ok: false as const };
    }
  }

  async function requireJob(id: string): Promise<JobSummary | undefined> {
    return scope ? store.getJobSummary(id, scope) : store.getJobSummary(id);
  }

  return [
    {
      method: "GET",
      path: "/jobs",
      admin: true,
      async handle(_request, response) {
        const items = scope ? await store.listJobs(50, scope) : await store.listJobs(50);
        json(response, 200, { items });
      },
    },
    {
      method: "POST",
      path: "/feishu/scan",
      admin: true,
      async handle(request, response) {
        if (!deps.scanSource) {
          json(response, 501, { message: "当前运行时不支持扫描" });
          return;
        }
        const body = (request.body ?? {}) as {
          source?: unknown;
          includeChildren?: unknown;
          maxDepth?: unknown;
          maxItems?: unknown;
          targetLibraryId?: unknown;
        };
        if (typeof body.source !== "string" || !body.source.trim()) {
          json(response, 400, { message: "请填写飞书父文档链接或 token" });
          return;
        }
        if (typeof body.targetLibraryId !== "string" || !body.targetLibraryId.trim()) {
          json(response, 400, { message: "请选择目标知识库" });
          return;
        }
        try {
          const result = await deps.scanSource({
            source: body.source.trim(),
            includeChildren: body.includeChildren !== false,
            maxDepth: Number(body.maxDepth) || undefined,
            maxItems: Number(body.maxItems) || undefined,
            targetLibraryId: body.targetLibraryId.trim(),
          });
          json(response, 200, result);
        } catch (error) {
          json(response, 400, {
            message: error instanceof Error ? error.message : "扫描失败",
          });
        }
      },
    },
    {
      method: "GET",
      path: "/me",
      admin: false,
      async handle(request, response) {
        const cookie = cookieValue(request.headers, "doca_session");
        if (!cookie || !deps.currentUser) {
          json(response, 401, { message: "未找到当前登录会话" });
          return;
        }
        let user;
        try {
          user = await deps.currentUser(cookie);
        } catch (error) {
          if (upstreamFailure(response, error)) return;
          throw error;
        }
        if (!user) {
          json(response, 401, { message: "登录会话已失效" });
          return;
        }
        json(response, 200, user);
      },
    },
    {
      method: "GET",
      path: "/libraries",
      admin: true,
      async handle(request, response) {
        const cookie = cookieValue(request.headers, "doca_session");
        if (!cookie || !deps.listLibraries) {
          json(response, 401, { message: "未找到当前登录会话" });
          return;
        }
        const query =
          typeof request.query?.q === "string" ? request.query.q : "";
        try {
          json(response, 200, { items: await deps.listLibraries(cookie, query) });
        } catch (error) {
          if (upstreamFailure(response, error)) return;
          throw error;
        }
      },
    },
    {
      method: "GET",
      path: "/libraries/:id/tree",
      admin: true,
      async handle(request, response) {
        const cookie = cookieValue(request.headers, "doca_session");
        if (!cookie || !deps.listTree) {
          json(response, 401, { message: "未找到当前登录会话" });
          return;
        }
        try {
          json(response, 200, {
            items: await deps.listTree(cookie, request.params.id ?? ""),
          });
        } catch (error) {
          if (upstreamFailure(response, error)) return;
          throw error;
        }
      },
    },
    {
      method: "POST",
      path: "/jobs",
      admin: true,
      bodyLimit: JOB_BODY_LIMIT,
      async handle(request, response) {
        const parsed = parseCreateJob(request.body);
        if (!parsed) {
          json(response, 400, {
            message: "参数无效：来源、目标库和 items 必填",
          });
          return;
        }
        const cookie = cookieValue(request.headers, "doca_session");
        if (!cookie) {
          json(response, 401, { message: "未找到当前登录会话，请重新登录" });
          return;
        }
        if (deps.validateSession && !(await deps.validateSession(cookie))) {
          json(response, 400, { message: "迁移账号会话已失效" });
          return;
        }
        if (deps.validateLibrary) {
          const checked = await deps.validateLibrary(
            parsed.job.targetLibraryId,
            cookie,
          );
          const ok = typeof checked === "boolean" ? checked : checked.ok;
          if (!ok) {
            const message =
              typeof checked === "object" && checked.message
                ? checked.message
                : "目标知识库不可用或迁移账号无权限";
            json(response, 400, { message });
            return;
          }
        }
        const check = await preflight(
          response,
          parsed.job.targetLibraryId,
          undefined,
          cookie,
        );
        if (!check.ok) return;
        if (!deps.createSession) {
          json(response, 501, { message: "当前运行时不支持保存登录会话" });
          return;
        }
        const sessionCredentialId = await deps.createSession(cookie);
        const jobInput = {
          ...parsed.job,
          option: {
            ...parsed.job.option,
            ...check.option,
            sessionCredentialId,
            personalCredentials: false,
            credentialScope: "library",
          },
          createdBy: request.principalId,
        };
        const jobId = store.createJobWithItems
          ? await store.createJobWithItems(jobInput, parsed.items)
          : await store.createJob(jobInput).then(async (id) => {
              await store.createItems(id, parsed.items);
              await store.setJobStatus(id, "running");
              return id;
            });
        await startJob(jobId);
        json(response, 201, { migrateJobId: jobId });
      },
    },
    {
      method: "GET",
      path: "/jobs/:id",
      admin: true,
      async handle(request, response) {
        const job = await requireJob(request.params.id ?? "");
        if (!job) {
          json(response, 404, { message: "任务不存在" });
          return;
        }
        json(response, 200, job);
      },
    },
    {
      method: "GET",
      path: "/jobs/:id/items",
      admin: true,
      async handle(request, response) {
        const job = await requireJob(request.params.id ?? "");
        if (!job) {
          json(response, 404, { message: "任务不存在" });
          return;
        }
        json(response, 200, { items: await store.listItems(job.migrateJobId) });
      },
    },
    {
      method: "POST",
      path: "/jobs/:id/pause",
      admin: true,
      async handle(request, response) {
        const job = await requireJob(request.params.id ?? "");
        if (!job) {
          json(response, 404, { message: "任务不存在" });
          return;
        }
        if (store.compareAndSetJobStatus) {
          const paused = await store.compareAndSetJobStatus(job.migrateJobId, job.version ?? 1, "paused");
          if (!paused) {
            json(response, 409, { message: "任务状态已被其他操作修改，请刷新后重试" });
            return;
          }
        } else {
          await store.setJobStatus(job.migrateJobId, "paused");
        }
        json(response, 200, { ok: true });
      },
    },
    {
      method: "POST",
      path: "/jobs/:id/resume",
      admin: true,
      async handle(request, response) {
        const job = await requireJob(request.params.id ?? "");
        if (!job) {
          json(response, 404, { message: "任务不存在" });
          return;
        }
        if (job.migrateJobStatus === "superseded") {
          json(response, 409, { message: "任务已被新的重建任务替代，不能继续" });
          return;
        }
        const check = await preflight(
          response,
          job.targetLibraryId,
          job.migrateJobId,
          cookieValue(request.headers, "doca_session"),
        );
        if (!check.ok) return;
        const reset = await store.restartJob(job.migrateJobId, job.version ?? 1, false);
        if (reset === undefined) {
          json(response, 409, {
            message: "任务状态已被其他操作修改，请刷新后重试",
          });
          return;
        }
        await startJob(job.migrateJobId);
        json(response, 200, { ok: true });
      },
    },
    {
      method: "POST",
      path: "/jobs/:id/items/:itemId/confirm-target",
      admin: true,
      async handle(request, response) {
        const body = (request.body ?? {}) as {
          resourceId?: unknown;
          incomplete?: unknown;
        };
        const incomplete = body.incomplete === true;
        if (typeof body.resourceId !== "string" || !body.resourceId.trim()) {
          json(response, 400, { message: "resourceId 必填" });
          return;
        }
        const job = await requireJob(request.params.id ?? "");
        if (!job) {
          json(response, 404, { message: "任务不存在" });
          return;
        }
        if (!store.confirmItemTarget) {
          json(response, 501, { message: "当前存储不支持人工确认目标" });
          return;
        }
        let valid = true;
        try {
          if (deps.validateTarget)
            valid = await deps.validateTarget(
              body.resourceId.trim(),
              job.migrateJobId,
              request.params.itemId ?? "",
              { allowIncomplete: incomplete },
              cookieValue(request.headers, "doca_session"),
            );
        } catch (error) {
          json(response, 400, { message: error instanceof Error ? error.message : "目标文档无法校验" });
          return;
        }
        if (!valid) {
          json(response, 400, {
            message: "目标文档的知识库、所属账号、访问范围或格式不符合任务要求",
          });
          return;
        }
        const confirmed = await store.confirmItemTarget(
          job.migrateJobId,
          request.params.itemId ?? "",
          body.resourceId.trim(),
          { incomplete },
        );
        if (!confirmed) {
          json(response, 404, { message: "条目不存在或不可确认" });
          return;
        }
        let note = false;
        if (incomplete && deps.appendIncompleteNote) {
          try {
            await deps.appendIncompleteNote(
              job.migrateJobId,
              body.resourceId.trim(),
              cookieValue(request.headers, "doca_session"),
            );
            note = true;
          } catch (error) {
            // The confirmation is valid even when the note cannot be written;
            // report it so the operator can leave the warning themselves.
            console.error("feishu-migrate: incomplete note failed", error);
          }
        }
        await startJob(job.migrateJobId);
        json(response, 200, { ok: true, incomplete, note });
      },
    },
    {
      method: "POST",
      path: "/jobs/:id/items/:itemId/reset-target",
      admin: true,
      async handle(request, response) {
        const job = await requireJob(request.params.id ?? "");
        if (!job) {
          json(response, 404, { message: "任务不存在" });
          return;
        }
        if (!deps.resetTarget) {
          json(response, 501, { message: "当前运行时不支持清理目标" });
          return;
        }
        let reset: boolean;
        try {
          reset = await deps.resetTarget(
            job.migrateJobId,
            request.params.itemId ?? "",
            cookieValue(request.headers, "doca_session"),
          );
        } catch (error) {
          json(response, 409, { message: error instanceof Error ? error.message : "目标无法清理" });
          return;
        }
        if (!reset) {
          json(response, 404, { message: "条目不存在或无法清理" });
          return;
        }
        await startJob(job.migrateJobId);
        json(response, 200, { ok: true });
      },
    },
    {
      method: "POST",
      path: "/jobs/:id/clear-failed-targets",
      admin: true,
      async handle(request, response) {
        const job = await requireJob(request.params.id ?? "");
        if (!job) {
          json(response, 404, { message: "任务不存在" });
          return;
        }
        if (job.migrateJobStatus === "superseded") {
          json(response, 409, { message: "任务已被新的重建任务替代，不能继续" });
          return;
        }
        if (!deps.clearFailedTargets) {
          json(response, 501, { message: "当前运行时不支持批量清理目标" });
          return;
        }
        try {
          const result = await deps.clearFailedTargets(
            job.migrateJobId,
            cookieValue(request.headers, "doca_session"),
          );
          await startJob(job.migrateJobId);
          json(response, 200, result);
        } catch (error) {
          json(response, 409, { message: error instanceof Error ? error.message : "批量清理目标失败" });
        }
      },
    },
    {
      method: "POST",
      path: "/jobs/:id/retry-failed",
      admin: true,
      async handle(request, response) {
        const job = await requireJob(request.params.id ?? "");
        if (!job) {
          json(response, 404, { message: "任务不存在" });
          return;
        }
        if (job.migrateJobStatus === "superseded") {
          json(response, 409, { message: "任务已被新的重建任务替代，不能继续" });
          return;
        }
        const check = await preflight(
          response,
          job.targetLibraryId,
          job.migrateJobId,
          cookieValue(request.headers, "doca_session"),
        );
        if (!check.ok) return;
        const reset = await store.restartJob(job.migrateJobId, job.version ?? 1, true);
        if (reset === undefined) {
          json(response, 409, {
            message: "任务状态已被其他操作修改，请刷新后重试",
          });
          return;
        }
        await startJob(job.migrateJobId);
        json(response, 200, { ok: true, resetItemCnt: reset });
      },
    },
    {
      method: "GET",
      path: "/jobs/:id/comments",
      admin: true,
      async handle(request, response) {
        const job = await requireJob(request.params.id ?? "");
        if (!job) {
          json(response, 404, { message: "任务不存在" });
          return;
        }
        json(response, 200, { comments: await store.listComments?.(job.migrateJobId) ?? [] });
      },
    },
    {
      method: "GET",
      path: "/jobs/:id/report",
      admin: true,
      async handle(request, response) {
        const job = await requireJob(request.params.id ?? "");
        if (!job) {
          json(response, 404, { message: "任务不存在" });
          return;
        }
        const items = await store.listItems(job.migrateJobId);
        const comments = store.listComments
          ? await store.listComments(job.migrateJobId)
          : [];
        json(response, 200, { job, items, comments });
      },
    },
  ];
}

interface LibraryRouteDeps extends RouteDeps {
  manageableLibrary: (
    libraryId: string,
    cookie: string,
    creatorId: string,
    allowAdmin?: boolean,
  ) => Promise<{ title?: string }>;
  preflight: NonNullable<RouteDeps["preflight"]>;
  libraryCredentials?: {
    get: (libraryId: string) => Promise<unknown>;
    save: (libraryId: string, body: unknown) => Promise<unknown>;
    test: (libraryId: string, body: unknown) => Promise<unknown>;
    apply?: (libraryId: string) => Promise<{ ok: true; message?: string }>;
  };
}

/** Session routes limited to the current knowledge base and task creator. */
export function createLibraryRoutes(deps: LibraryRouteDeps): MigrationRoute[] {
  const prefix = "/library-migration/:libraryId";
  const endpoints = [
    ["GET", "/context"], ["GET", "/tree"], ["GET", "/settings"],
    ["PUT", "/settings"], ["POST", "/settings/test"], ["POST", "/settings/apply"], ["POST", "/feishu/scan"],
    ["POST", "/legacy-sheets/scan"], ["GET", "/legacy-sheets/scan/:scanId"],
    ["POST", "/legacy-sheets/scan/:scanId/cancel"],
    ["POST", "/legacy-sheets/rebuild"],
    ["GET", "/jobs"], ["POST", "/jobs"], ["GET", "/jobs/:id"],
    ["GET", "/jobs/:id/items"], ["GET", "/jobs/:id/comments"], ["GET", "/jobs/:id/report"],
    ["POST", "/jobs/:id/pause"], ["POST", "/jobs/:id/resume"], ["POST", "/jobs/:id/retry-failed"],
    ["POST", "/jobs/:id/clear-failed-targets"],
    ["POST", "/jobs/:id/items/:itemId/confirm-target"],
    ["POST", "/jobs/:id/items/:itemId/reset-target"],
  ] as const;
  return endpoints.map(([method, path]) => ({
    method,
    path: prefix + path,
    admin: false,
    ...(method === "POST" && path === "/jobs" ? { bodyLimit: JOB_BODY_LIMIT } : {}),
    async handle(request, response) {
      const libraryId = request.params.libraryId ?? "";
      const cookie = cookieValue(request.headers, "doca_session");
      if (!cookie || !request.principalId) {
        json(response, 401, { message: "请登录后再发起迁移" });
        return;
      }
      let library: { title?: string };
      try {
        library = await deps.manageableLibrary(
          libraryId,
          cookie,
          request.principalId,
          path.startsWith("/legacy-sheets/"),
        );
      } catch (error) {
        if ((error as { status?: number }).status === 404) {
          json(response, 404, { message: "知识库不存在或不可访问" });
        } else if (!upstreamFailure(response, error)) {
          json(response, 403, { message: "仅受邀知识库的所有者或管理者可迁移" });
        }
        return;
      }
      if (path === "/context") {
        json(response, 200, { libraryId, title: library.title });
        return;
      }
      if (path === "/settings" || path === "/settings/test" || path === "/settings/apply") {
        if (!deps.libraryCredentials || (path === "/settings/apply" && !deps.libraryCredentials.apply)) {
          json(response, 501, { message: "当前运行时不支持知识库凭证配置" });
          return;
        }
        try {
          const result =
            path === "/settings/test"
              ? await deps.libraryCredentials.test(libraryId, request.body)
              : path === "/settings/apply"
                ? await deps.libraryCredentials.apply!(libraryId)
                : method === "GET"
                  ? await deps.libraryCredentials.get(libraryId)
                  : await deps.libraryCredentials.save(libraryId, request.body);
          json(response, 200, result);
        } catch (error) {
          json(response, 400, {
            message: error instanceof Error ? error.message : "无法保存知识库凭证",
          });
        }
        return;
      }
      try {
        if (path === "/tree") {
          json(response, 200, { items: await deps.listTree?.(cookie, libraryId) ?? [] });
          return;
        }
        if (path === "/legacy-sheets/scan") {
          if (!deps.startLegacySheetsScan) {
            json(response, 501, { message: "当前运行时不支持扫描旧内嵌表格" });
            return;
          }
          const body = (request.body ?? {}) as { deep?: unknown };
          json(response, 202, await deps.startLegacySheetsScan(libraryId, cookie, {
            deep: body.deep === true,
          }));
          return;
        }
        if (method === "GET" && path === "/legacy-sheets/scan/:scanId") {
          if (!deps.getLegacySheetsScan) {
            json(response, 501, { message: "当前运行时不支持扫描旧内嵌表格" });
            return;
          }
          const state = await deps.getLegacySheetsScan(
            libraryId,
            request.params.scanId ?? "",
          );
          if (!state) {
            json(response, 404, { message: "扫描任务不存在或已失效" });
            return;
          }
          json(response, 200, state);
          return;
        }
        if (method === "POST" && path === "/legacy-sheets/scan/:scanId/cancel") {
          if (!deps.cancelLegacySheetsScan) {
            json(response, 501, { message: "当前运行时不支持取消扫描" });
            return;
          }
          const cancelled = await deps.cancelLegacySheetsScan(
            libraryId,
            request.params.scanId ?? "",
          );
          if (!cancelled) {
            json(response, 404, { message: "扫描任务不存在或已结束" });
            return;
          }
          json(response, 200, { ok: true });
          return;
        }
        if (path === "/legacy-sheets/rebuild") {
          if (!deps.rebuildLegacySheets) {
            json(response, 501, { message: "当前运行时不支持旧内嵌表格重建" });
            return;
          }
          const body = (request.body ?? {}) as Record<string, unknown>;
          if (
            typeof body.sourceObjectToken !== "string" ||
            typeof body.sourceObjectType !== "string" ||
            typeof body.targetResourceId !== "string"
          ) {
            json(response, 400, { message: "sourceObjectToken、sourceObjectType、targetResourceId 必填" });
            return;
          }
          json(response, 200, await deps.rebuildLegacySheets(libraryId, cookie, request.principalId, {
            sourceObjectToken: body.sourceObjectToken,
            sourceObjectType: body.sourceObjectType,
            targetResourceId: body.targetResourceId,
            confirmIncomplete: body.confirmIncomplete === true,
          }));
          return;
        }
        const scope = { creatorId: request.principalId, libraryId };
        let next = request;
        if (method === "POST" && path === "/jobs") {
          const body = request.body as Record<string, unknown> | undefined;
          if (body?.targetLibraryId !== libraryId) {
            json(response, 400, { message: "迁移目标必须是当前知识库" });
            return;
          }
          // The shared handler parses the same fields as the admin wizard.
          // Execution options for a self-service task always come from the server.
          next = { ...request, body: { ...body, option: undefined } };
        }
        if (method === "POST" && path === "/feishu/scan") {
          const body = request.body as Record<string, unknown> | undefined;
          next = { ...request, body: { ...(body ?? {}), targetLibraryId: libraryId } };
        }
        const routes = taskRoutes({
          ...deps,
          validateSession: undefined,
          validateLibrary: undefined,
          async preflight(target, jobId, session) {
            await deps.manageableLibrary(target, cookie, scope.creatorId);
            if (!jobId) return { docaActorId: scope.creatorId };
            const option = await deps.preflight(target, jobId, session);
            if (option.docaActorId !== scope.creatorId) throw new Error("迁移任务与当前Doca账号不一致");
            return option;
          },
        }, scope);
        const route = routes.find((entry) => entry.method === method && entry.path === path)!;
        await route.handle(next, response);
      } catch (error) {
        // Keep the actionable reason (for example a library whose visibility is
        // not "invited") instead of the generic failure text.
        if (error instanceof MigrationInterruption) {
          json(response, 400, { message: error.message });
          return;
        }
        if (!upstreamFailure(response, error)) {
          json(response, 400, { message: "无法处理迁移请求，请检查来源和目标后重试" });
        }
      }
    },
  }));
}
