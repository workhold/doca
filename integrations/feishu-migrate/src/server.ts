import { definePlugin, type PluginManifest } from "@smartdoca/plugin-sdk";
import {
  httpServiceToken,
  type PluginHttpRequest,
  type PluginHttpResponse,
} from "@smartdoca/plugin-sdk/platform";
import {
  pluginCredentialToken,
  pluginDatabaseToken,
} from "@smartdoca/plugin-sdk/storage";
import manifest from "../manifest.json" with { type: "json" };
import { DocaHttpClient } from "./doca/http-client.js";
import { CONFIG } from "./config.js";
import { DocaImportError } from "./doca/import-port.js";
import { requireRestrictedDocument, requireRestrictedLibrary } from "./doca/target.js";
import { FeishuClient } from "./feishu/client.js";
import { feishuMaterializer } from "./feishu/materialize.js";
import { scanFeishuSource } from "./feishu/scan.js";
import { scanLegacySheetCandidates, extractLegacySheetLinks, type LegacySheetScanState } from "./legacy-sheets.js";
import { buildLegacyRebuildPlan, LegacyRebuildError } from "./legacy-repair.js";
import { MigrationCredentials } from "./http/settings.js";
import type { MigrationJob } from "./jobs/contracts.js";
import { MigrationInterruption } from "./jobs/state.js";
import { MigrationJobStore } from "./jobs/store.js";
import { MigrationWorker } from "./jobs/worker.js";
import {
  createAdminRoutes,
  createLibraryRoutes,
  type AdminResponse,
  type MigrationRoute,
  type RouteDeps,
} from "./routes.js";
import { MIGRATION_SCHEMA } from "./schema.js";

const pluginManifest = manifest as PluginManifest;
const pluginId = pluginManifest.id;

function toSdkRoutes(routes: readonly MigrationRoute[]) {
  return routes.map((route) => ({
    method: route.method,
    path: route.path,
    admin: route.admin,
    bodyLimit: route.bodyLimit,
    auth: "session" as const,
    async handle(request: PluginHttpRequest, response: PluginHttpResponse) {
      let status = 200;
      let payload: unknown;
      const adapted: AdminResponse = {
        status(code: number) {
          status = code;
          return adapted;
        },
        json(body: unknown) {
          payload = body;
        },
      };
      await route.handle(
        {
          params: request.params,
          body: request.body,
          principalId: request.principal.id,
          headers: request.headers,
          query: request.query as Record<string, string | undefined>,
        },
        adapted,
      );
      response.status(status);
      return payload;
    },
  }));
}

export default function createPlugin() {
  let worker: MigrationWorker | undefined;
  return definePlugin({
    manifest: pluginManifest,
    injections: {
      required: [pluginDatabaseToken, httpServiceToken, pluginCredentialToken],
    },
    async initialize(context) {
      await context.inject(pluginDatabaseToken).defineSchema(MIGRATION_SCHEMA);
    },
    async mount(context) {
      const db = context.inject(pluginDatabaseToken);
      const http = context.inject(httpServiceToken);
      const credentialStore = new MigrationCredentials(
        db,
        context.inject(pluginCredentialToken),
      );
      const store = new MigrationJobStore(db);
      const legacyScans = new Map<string, LegacySheetScanState>();
      const legacyScanPrefix = "legacy-scan:v1:";
      const legacyScanKey = (scanId: string) => `${legacyScanPrefix}${scanId}`;
      const saveLegacyScan = async (state: LegacySheetScanState) => {
        const key = legacyScanKey(state.scanId);
        const now = new Date().toISOString();
        const value = JSON.stringify(state);
        const rows = await db.select("migrate_setting", {
          where: [{ column: "setting_key", operator: "=", value: key }],
        });
        if (rows.length > 0)
          await db.update(
            "migrate_setting",
            { setting_value: value, update_time: now },
            [{ column: "setting_key", operator: "=", value: key }],
          );
        else
          await db.insert("migrate_setting", [
            {
              migrate_setting_id: crypto.randomUUID(),
              setting_key: key,
              setting_value: value,
              create_time: now,
              update_time: now,
            },
          ]);
      };
      const readLegacyScan = async (scanId: string): Promise<LegacySheetScanState | undefined> => {
        const rows = await db.select("migrate_setting", {
          where: [{ column: "setting_key", operator: "=", value: legacyScanKey(scanId) }],
        });
        if (!rows[0]) return undefined;
        try {
          return JSON.parse(String(rows[0].setting_value)) as LegacySheetScanState;
        } catch {
          return undefined;
        }
      };
      const origin = new URL(http.callbackUrl(pluginId, "/")).origin;
      const apiBase = (
        process.env.DOCA_INTERNAL_API_URL?.trim() ||
        `http://127.0.0.1:${process.env.DOCA_PORT?.trim() || "39120"}/api/v1/`
      ).replace(/\/+$/, "") + "/";
      const maxAssetBytes = CONFIG.maxAssetBytes;
      const readTargetContent = async (client: DocaHttpClient, resourceId: string) => {
        try {
          return await client.readContent(resourceId);
        } catch (error) {
          if (error instanceof DocaImportError && error.status === 404)
            return client.readBack(resourceId);
          throw error;
        }
      };
      const newDocaClient = (sessionCookie: string) =>
        new DocaHttpClient({
          baseUrl: apiBase,
          origin,
          sessionCookie,
          maxAssetBytes,
        });
      const docaClient = newDocaClient;
      const ensureLegacyLibraryAccess = async (
        client: DocaHttpClient,
        libraryId: string,
        allowAdmin = false,
      ) => {
        const user = await client.currentUser();
        if (allowAdmin && user?.admin) {
          const resource = await client.getResource(libraryId);
          if (resource.kind !== "library")
            throw new MigrationInterruption(
              "TARGET_LIBRARY_UNSAFE",
              "目标不是知识库",
            );
          return resource;
        }
        return requireRestrictedLibrary(client, libraryId);
      };
      const ensureActor = (expected: string | undefined, actorId: string) => {
        if (!expected || actorId !== expected)
          throw new MigrationInterruption(
            "MIGRATION_ACTOR_CHANGED",
            "请使用创建该任务时的Doca迁移账号继续",
          );
      };
      const docaAccount = async (job: MigrationJob, callerCookie?: string) => {
        const sessionId = job.sessionCredentialId;
        const expectedActor = job.actorId ?? job.createdBy;
        // Prefer the caller's fresh login when it is the task creator. This
        // refreshes a stale saved session after Doca's 24h cookie expiry.
        if (sessionId && callerCookie) {
          const client = docaClient(callerCookie);
          const actorId = await client.migrationActor();
          if (actorId && expectedActor && actorId === expectedActor) {
            await requireRestrictedLibrary(client, job.targetLibraryId);
            await credentialStore.refreshSession(sessionId, callerCookie);
            return { client, actorId };
          }
        }
        const storedCookie = sessionId
          ? await credentialStore.sessionValue(sessionId)
          : await credentialStore.docaCookie();
        if (storedCookie) {
          const client = docaClient(storedCookie);
          const actorId = await client.migrationActor();
          if (actorId) {
            ensureActor(expectedActor, actorId);
            return { client, actorId };
          }
        }
        // An admin/other user operating a job may not be its creator; the
        // creator's saved session is still allowed only if its actor matches.
        if (sessionId && callerCookie) {
          const client = docaClient(callerCookie);
          const actorId = await client.migrationActor();
          if (actorId) {
            ensureActor(expectedActor, actorId);
            await requireRestrictedLibrary(client, job.targetLibraryId);
            await credentialStore.refreshSession(sessionId, callerCookie);
            return { client, actorId };
          }
        }
        throw new MigrationInterruption(
          "SESSION_EXPIRED",
          "Doca迁移账号会话已失效，请用创建任务的账号登录后继续",
        );
      };
      const credentialsFor = async (job: MigrationJob) => {
        const useLibrary =
          job.credentialScope === "library" ||
          (await credentialStore.hasLibraryCredentials(job.targetLibraryId));
        const libraryId = useLibrary ? job.targetLibraryId : undefined;
        let feishuToken: string | undefined;
        let contactToken: string | undefined;
        let appId: string | undefined;
        let appSecret: string | undefined;
        let account: Awaited<ReturnType<typeof docaAccount>>;
        if (libraryId) {
          const auth = await credentialStore.libraryAuth(libraryId);
          feishuToken = auth?.feishuToken;
          contactToken = auth?.userToken;
          appId = auth?.appId;
          appSecret = auth?.appSecret;
          account = await docaAccount(job);
        } else {
          const actorId = job.personalCredentials ? job.createdBy : undefined;
          const values = await Promise.all([
            actorId
              ? credentialStore.feishuAccessTokenFor(actorId)
              : credentialStore.feishuAccessToken(),
            actorId
              ? credentialStore.userTokenFor(actorId)
              : credentialStore.feishuToken(),
            actorId
              ? credentialStore.appIdFor(actorId)
              : credentialStore.appId(),
            actorId
              ? credentialStore.appSecretFor(actorId)
              : credentialStore.appSecret(),
          ]);
          [feishuToken, contactToken, appId, appSecret] = values;
          account = await docaAccount(job);
        }
        if (!feishuToken)
          throw new MigrationInterruption("CREDENTIALS_REQUIRED", "请先配置飞书凭证");
        const feishu = new FeishuClient(feishuToken, {
          ...(contactToken ? { contactAccessToken: contactToken } : {}),
          ...(appId && appSecret && contactToken && contactToken !== feishuToken
            ? { fallbackAccessToken: contactToken }
            : {}),
        });
        return {
          ...account,
          materialize: feishuMaterializer(feishu, maxAssetBytes),
          feishu,
        };
      };
      worker = new MigrationWorker(
        store,
        credentialsFor,
        (error) => {
          // Do not put upstream response bodies or credentials in host logs.
          const name = error instanceof Error ? error.name : "UnknownError";
          const message = error instanceof Error ? error.message : String(error);
          console.error(`[${pluginId}] worker: ${name}: ${message}`);
        },
      );
      const trashTargetDocument = async (
        job: MigrationJob,
        account: Awaited<ReturnType<typeof docaAccount>>,
        id: string,
        keep: () => Promise<void>,
      ) => {
        try {
          const target = await requireRestrictedDocument(
            account.client, id, job.targetLibraryId, account.actorId,
          );
          if (typeof target.version !== "number")
            throw new MigrationInterruption("TARGET_CHANGED", "目标文档未返回版本号");
          if (await account.client.hasVisibleChildren(job.targetLibraryId, id))
            throw new MigrationInterruption(
              "TARGET_HAS_CHILDREN", "目标文档下有子文档，请先处理子文档",
            );
          await keep();
          await account.client.trashDocument(id, target.version);
        } catch (error) {
          // A detail 404 also covers loss of access. Only the trash preview
          // can positively identify an already trashed target.
          if (error instanceof DocaImportError && error.status === 404) {
            if (await account.client.confirmsTrashedDocument(
              id, job.targetLibraryId, account.actorId,
            )) return;
            throw new MigrationInterruption(
              "TARGET_CHANGED", "目标不存在或无权访问，无法确认已清理",
            );
          }
          throw error;
        }
      };
      const routeDeps = {
        store,
        async startJob() {
          worker?.wake();
        },
        async createSession(cookie: string) {
          return credentialStore.createSession(cookie);
        },
        async scanSource(input) {
          const libraryId = input.targetLibraryId?.trim();
          if (!libraryId)
            throw new MigrationInterruption(
              "CREDENTIALS_REQUIRED",
              "请先选择目标知识库",
            );
          const auth = await credentialStore.libraryAuth(libraryId);
          const token = auth?.feishuToken;
          const userToken = auth?.userToken;
          if (!token)
            throw new MigrationInterruption(
              "CREDENTIALS_REQUIRED",
              "请先在当前知识库的“凭证与授权”中配置飞书凭证",
            );
          // A tenant token can acquire successfully while the app still lacks
          // access to the source document. Use the configured user token as
          // the same fallback that item materialization already uses.
          const feishu = new FeishuClient(token, {
            ...(userToken && userToken !== token
              ? { fallbackAccessToken: userToken }
              : {}),
          });
          // Tenant tokens are not accepted by /authen/v1/user_info; the scan
          // itself calls wiki APIs and reports a clearer permission error.
          return scanFeishuSource(feishu, input);
        },
        async currentUser(cookie) {
          const client = newDocaClient(cookie);
          return client.currentUser();
        },
        async listLibraries(cookie, query) {
          const client = newDocaClient(cookie);
          return client.listLibraries(query);
        },
        async listTree(cookie, libraryId) {
          const client = newDocaClient(cookie);
          return client.listTree(libraryId);
        },
        async startLegacySheetsScan(libraryId, cookie, options) {
          const client = newDocaClient(cookie);
          const actorId = await client.migrationActor();
          if (!actorId)
            throw new MigrationInterruption("SESSION_EXPIRED", "登录会话已失效");
          await ensureLegacyLibraryAccess(client, libraryId, true);
          const scanId = crypto.randomUUID();
          const state: LegacySheetScanState = {
            scanId,
            libraryId,
            status: "running",
            deep: options?.deep === true,
            startedAt: new Date().toISOString(),
            scannedMappings: 0,
            treeNodes: 0,
            readTargets: 0,
          };
          legacyScans.set(scanId, state);
          await saveLegacyScan(state);
          while (legacyScans.size > 100) {
            const oldest = legacyScans.keys().next().value;
            if (oldest === undefined) break;
            legacyScans.delete(oldest);
          }
          void (async () => {
            try {
              const mappings = await store.listMappings(libraryId);
              const tree = await client.listTree(libraryId);
              const result = await scanLegacySheetCandidates({
                mappings,
                tree,
                readContent: (resourceId) => readTargetContent(client, resourceId),
                deep: options?.deep === true,
                onProgress: (progress) => {
                  Object.assign(state, progress);
                  legacyScans.set(scanId, { ...state });
                },
                shouldStop: () => state.status === "cancelled",
              });
              const jobItems = new Map<string, Awaited<ReturnType<typeof store.listItems>>>();
              for (const candidate of result.candidates) {
                if (!candidate.jobId) continue;
                let items = jobItems.get(candidate.jobId);
                if (!items) {
                  try {
                    items = await store.listItems(candidate.jobId);
                    jobItems.set(candidate.jobId, items);
                  } catch {
                    continue;
                  }
                }
                const source = items.find(
                  (item) =>
                    item.sourceObjectToken === candidate.sourceObjectToken &&
                    item.sourceObjectType === candidate.sourceObjectType,
                );
                if (source) candidate.sourceObjectTitle = source.sourceObjectTitle;
              }
              if (state.status === "cancelled") {
                state.finishedAt = new Date().toISOString();
              } else {
                Object.assign(state, result, {
                  status: "done",
                  finishedAt: new Date().toISOString(),
                });
              }
              legacyScans.set(scanId, { ...state });
              await saveLegacyScan(state);
            } catch (error) {
              state.status = "failed";
              state.finishedAt = new Date().toISOString();
              state.error = error instanceof Error ? error.message : String(error);
              legacyScans.set(scanId, { ...state });
              await saveLegacyScan(state).catch(() => {});
            }
          })();
          return { scanId };
        },
        async getLegacySheetsScan(libraryId, scanId) {
          let state = legacyScans.get(scanId);
          let restored = false;
          if (!state) {
            state = await readLegacyScan(scanId);
            if (state) {
              legacyScans.set(scanId, state);
              restored = true;
            }
          }
          if (!state || state.libraryId !== libraryId) return undefined;
          if (restored && state.status === "running") {
            state.status = "failed";
            state.finishedAt = new Date().toISOString();
            state.error = "扫描任务因插件重启中断，请重新扫描";
            await saveLegacyScan(state).catch(() => {});
          }
          return state;
        },
        async cancelLegacySheetsScan(libraryId, scanId) {
          let state = legacyScans.get(scanId);
          if (!state) state = await readLegacyScan(scanId);
          if (!state || state.libraryId !== libraryId || state.status !== "running")
            return false;
          state.status = "cancelled";
          state.finishedAt = new Date().toISOString();
          legacyScans.set(scanId, { ...state });
          await saveLegacyScan(state);
          return true;
        },
        async rebuildLegacySheets(libraryId, cookie, principalId, candidate) {
          const client = newDocaClient(cookie);
          const actorId = await client.migrationActor();
          if (!actorId)
            throw new MigrationInterruption("SESSION_EXPIRED", "登录会话已失效");
          await ensureLegacyLibraryAccess(client, libraryId, true);
          const mappings = await store.listMappings(libraryId);
          const tree = await client.listTree(libraryId);
          const treeById = new Map(tree.map((node) => [node.id, node]));
          const rootMapping = mappings.find(
            (mapping) =>
              mapping.docaResourceId === candidate.targetResourceId &&
              mapping.sourceObjectToken === candidate.sourceObjectToken &&
              mapping.sourceObjectType === candidate.sourceObjectType,
          );
          if (!rootMapping?.migrateJobId)
            throw new MigrationInterruption(
              "LEGACY_TARGET_CHANGED",
              "旧目标 mapping 已变化，请重新扫描",
            );
          const oldJob = await store.getJob(rootMapping.migrateJobId);
          const oldItems = await store.listItems(rootMapping.migrateJobId);
          if (oldJob?.status === "running")
            throw new MigrationInterruption(
              "OLD_JOB_RUNNING",
              "旧迁移任务仍在运行，请先停止后再重建",
            );
          if (oldItems.some((item) => item.status === "running"))
            throw new MigrationInterruption(
              "OLD_JOB_RUNNING",
              "旧迁移任务仍有运行中的条目，请先停止后再重建",
            );
          let content: unknown;
          try {
            content = await readTargetContent(client, candidate.targetResourceId);
          } catch (error) {
            throw new MigrationInterruption(
              "LEGACY_TARGET_UNREADABLE",
              `旧目标正文不可读取：${error instanceof Error ? error.message : String(error)}`,
            );
          }
          if (extractLegacySheetLinks(content).length === 0)
            throw new MigrationInterruption(
              "LEGACY_TARGET_CHANGED",
              "旧目标正文中未找到内嵌表格链接，请重新扫描",
            );
          let plan;
          try {
            plan = buildLegacyRebuildPlan({
              targetLibraryId: libraryId,
              sourceObjectToken: candidate.sourceObjectToken,
              sourceObjectType: candidate.sourceObjectType,
              targetResourceId: candidate.targetResourceId,
              tree,
              mappings,
              content,
              oldJobItems: new Map([[rootMapping.migrateJobId, oldItems]]),
            });
          } catch (error) {
            if (error instanceof LegacyRebuildError)
              throw new MigrationInterruption("LEGACY_TARGET_CHANGED", error.message);
            throw error;
          }
          if (plan.requiresConfirmation && candidate.confirmIncomplete !== true)
            throw new MigrationInterruption(
              "LEGACY_CONFIRMATION_REQUIRED",
              "候选存在已删除旧表格或目标子树内待确认的 spreadsheet，请在页面确认后再重建",
            );
          const targetNode = treeById.get(candidate.targetResourceId);
          if (!targetNode)
            throw new MigrationInterruption("LEGACY_TARGET_CHANGED", "旧目标不存在");
          const rootResource = await client.getResource(candidate.targetResourceId);
          if (
            rootResource.libraryId !== libraryId ||
            rootResource.format === "spreadsheet"
          )
            throw new MigrationInterruption("LEGACY_TARGET_CHANGED", "旧目标已变化，请重新扫描");
          const parentId = targetNode.parentId ?? null;
          const sessionCredentialId = await credentialStore.createSession(cookie);
          const newJobInput = {
            sourceObjectType: plan.sourceObjectType,
            sourceObjectToken: plan.sourceObjectToken,
            sourceObjectTitle: plan.sourceObjectTitle,
            sourceUrl: plan.sourceUrl ?? plan.sourceObjectToken,
            sourceMode: plan.items.length > 1 ? ("children" as const) : ("single" as const),
            includeChildren: plan.items.length > 1,
            targetLibraryId: libraryId,
            targetParentId: plan.targetParentId,
            option: {
              docaActorId: actorId,
              sessionCredentialId,
              personalCredentials: false,
              credentialScope: "library",
              maxRetries: oldJob?.maxRetries ?? 3,
            },
            createdBy: principalId,
          };
          // Create the replacement job before mutating Doca. It stays pending
          // until the old target has been recycled and its mappings removed.
          const jobId = await store.createJob(newJobInput);
          try {
            await store.createItems(jobId, plan.items);
            // Trash the target's own legacy sibling sheets first, then the target
            // root (which cascades its target descendants).
          for (const sheetId of plan.legacySheetIds) {
            try {
              const sheet = await client.getResource(sheetId);
              if (
                sheet.libraryId !== libraryId ||
                sheet.format !== "spreadsheet" ||
                (sheet.parentId ?? null) !== parentId
              )
                throw new MigrationInterruption(
                  "LEGACY_TARGET_CHANGED",
                  "旧内嵌表格位置或格式已变化，请重新扫描",
                );
              if (typeof sheet.version !== "number")
                throw new MigrationInterruption("LEGACY_TARGET_CHANGED", "旧内嵌表格缺少版本号");
              await client.trashDocument(sheetId, sheet.version);
            } catch (error) {
              if (error instanceof DocaImportError && error.status === 404) continue;
              throw error;
            }
          }
          if (typeof rootResource.version !== "number")
            throw new MigrationInterruption("LEGACY_TARGET_CHANGED", "旧目标缺少版本号");
          await client.trashDocument(candidate.targetResourceId, rootResource.version);
          for (const mapping of plan.sourceMappings)
            await store.removeMapping(
              mapping.sourceObjectToken,
              mapping.sourceObjectType,
              mapping.targetLibraryId,
              mapping.docaResourceId,
            );
          await store.setJobStatus(plan.oldJobId, "superseded");
          await store.setJobStatus(jobId, "running");
          worker?.wake();
          } catch (error) {
            await store.setJobStatus(jobId, "failed");
            throw error;
          }
          return {
            migrateJobId: jobId,
            oldJobId: plan.oldJobId,
            targetResourceId: plan.targetResourceId,
          };
        },
        async preflight(libraryId, jobId, cookie) {
          if (jobId) {
            const job = await store.getJob(jobId);
            if (!job) throw new MigrationInterruption("JOB_NOT_FOUND", "任务不存在");
            const account = await docaAccount(job, cookie);
            await requireRestrictedLibrary(account.client, libraryId);
            return { docaActorId: account.actorId };
          }
          if (!cookie)
            throw new MigrationInterruption(
              "CREDENTIALS_REQUIRED",
              "未找到当前登录会话",
            );
          const client = newDocaClient(cookie);
          const actorId = await client.migrationActor();
          if (!actorId)
            throw new MigrationInterruption("SESSION_EXPIRED", "登录会话已失效");
          await requireRestrictedLibrary(client, libraryId);
          return { docaActorId: actorId };
        },
        async validateSession(cookie) {
          if (!cookie) return false;
          try {
            const client = newDocaClient(cookie);
            return await client.sessionValid();
          } catch {
            return false;
          }
        },
        async validateLibrary(libraryId, cookie) {
          if (!cookie)
            return { ok: false as const, message: "未找到登录会话，请重新登录" };
          try {
            const client = newDocaClient(cookie);
            await requireRestrictedLibrary(client, libraryId);
            return { ok: true as const };
          } catch (error) {
            const status = (error as { status?: number }).status;
            if (status === 401)
              return {
                ok: false as const,
                message: "迁移账号会话已失效，请重新登录",
              };
            if (status === 403)
              return {
                ok: false as const,
                message: "迁移账号无权访问目标知识库",
              };
            if (status === 404)
              return {
                ok: false as const,
                message: "目标知识库不存在，或迁移账号无权访问",
              };
            return {
              ok: false as const,
              message:
                error instanceof Error
                  ? error.message
                  : "目标知识库不可用或迁移账号无权限",
            };
          }
        },
        async resetTarget(jobId, itemId, cookie) {
          const job = await store.getJob(jobId);
          if (!job) return false;
          const account = await docaAccount(job, cookie);
          await requireRestrictedLibrary(account.client, job.targetLibraryId);
          const cleared = await store.clearItemTarget(
            jobId,
            itemId,
            (id, keep) => trashTargetDocument(job, account, id, keep),
          );
          if (cleared !== undefined) return true;
          return store.releaseEmptyReservation(jobId, itemId);
        },
        async clearFailedTargets(jobId, cookie) {
          const job = await store.getJob(jobId);
          if (!job) throw new MigrationInterruption("JOB_NOT_FOUND", "任务不存在");
          if (job.status === "superseded")
            throw new MigrationInterruption("JOB_SUPERSEDED", "任务已被新的重建任务替代");
          const account = await docaAccount(job, cookie);
          await requireRestrictedLibrary(account.client, job.targetLibraryId);
          const items = await store.listItems(jobId);
          const failed = items.filter((item) => item.status === "failed");
          const wasRunning = job.status === "running";
          const shouldResume =
            wasRunning ||
            ["failed", "partial", "done"].includes(job.status ?? "");
          if (wasRunning) await store.setJobStatus(jobId, "paused");
          const errors: { itemId: string; title: string; message: string }[] = [];
          let cleared = 0;
          let skipped = 0;
          try {
            for (const item of failed) {
              try {
                const clearedId = await store.clearItemTarget(
                  jobId,
                  item.migrateItemId,
                  (id, keep) => trashTargetDocument(job, account, id, keep),
                  false,
                );
                if (clearedId !== undefined) {
                  cleared += 1;
                  continue;
                }
                if (await store.releaseEmptyReservation(jobId, item.migrateItemId, false)) {
                  cleared += 1;
                  continue;
                }
                skipped += 1;
              } catch (error) {
                errors.push({
                  itemId: item.migrateItemId,
                  title: item.sourceObjectTitle,
                  message: error instanceof Error ? error.message : String(error),
                });
              }
            }
          } finally {
            if (shouldResume) {
              await store.setJobStatus(jobId, "running");
              worker?.wake();
            }
          }
          return { cleared, skipped, errors, resumed: shouldResume };
        },
        async validateTarget(resourceId, jobId, itemId, options, cookie) {
          const job = await store.getJob(jobId);
          if (!job) return false;
          const item = (await store.listItems(jobId)).find((row) => row.migrateItemId === itemId);
          const expectedFormat = item?.sourceObjectType === "sheet" ? "spreadsheet"
            : item?.sourceObjectType === "docx" ? "rich_text" : undefined;
          if (!expectedFormat) return false;
          const account = await docaAccount(job, cookie);
          await requireRestrictedLibrary(account.client, job.targetLibraryId);
          const target = await requireRestrictedDocument(
            account.client, resourceId, job.targetLibraryId, account.actorId,
          );
          if (
            target.format !== expectedFormat ||
            !["private", "collaborative"].includes(target.accessState ?? "")
          )
            return false;
          if (expectedFormat === "spreadsheet") {
            const snapshot = (await account.client.readSpreadsheetBack(resourceId)) as {
              sheets?: Record<string, { cellData?: Record<string, Record<string, { v?: unknown }>> }>;
            };
            const hasContent = Object.values(snapshot.sheets ?? {}).some((sheet) =>
              Object.values(sheet.cellData ?? {}).some((row) =>
                Object.values(row ?? {}).some(
                  (cell) => cell?.v !== undefined && cell.v !== null && cell.v !== "",
                ),
              ),
            );
            if (!hasContent && !options?.allowIncomplete)
              throw new Error("目标表格内容为空，不能确认完成；请清理后重新迁移");
          } else {
            const document = (await account.client.readBack(resourceId)) as {
              children?: unknown[];
            };
            const children = document.children ?? [];
            const first = children[0] as
              | { type?: string; title?: string; children?: { text?: string }[] }
              | undefined;
            const titleOnly =
              children.length === 1 &&
              first?.type === "paragraph" &&
              first.title === "h1" &&
              (first.children ?? []).every(
                (child) => !child.text || !child.text.trim(),
              );
            if ((children.length === 0 || titleOnly) && !options?.allowIncomplete)
              throw new Error("目标文档只有标题、没有正文，不能确认完成；请清理后重新迁移");
          }
          return true;
        },
        async appendIncompleteNote(jobId, resourceId, cookie) {
          const job = await store.getJob(jobId);
          if (!job) return;
          const account = await docaAccount(job, cookie);
          await requireRestrictedDocument(
            account.client, resourceId, job.targetLibraryId, account.actorId,
          );
          await account.client.addComment(
            resourceId,
            "该文档由飞书迁移生成，管理员已确认内容可能不完整，请自行核对后再使用。",
          );
        },
      } satisfies RouteDeps;
      const library = createLibraryRoutes({
        ...routeDeps,
        libraryCredentials: {
          get: (libraryId) => credentialStore.librarySettings(libraryId),
          save: (libraryId, body) =>
            credentialStore.saveLibrarySettings(libraryId, body),
          test: (libraryId, body) =>
            credentialStore.testLibrarySettings(libraryId, body),
          apply: (libraryId) => credentialStore.applyLibraryScopes(libraryId),
        },
        async manageableLibrary(id, cookie, creatorId, allowAdmin = false) {
          const client = newDocaClient(cookie);
          const [me, actorId, resource] = await Promise.all([
            client.currentUser(),
            client.migrationActor(),
            client.getResource(id),
          ]);
          if (!actorId || actorId !== creatorId)
            throw new DocaImportError("登录会话与当前账号不一致", 403);
          if (resource.kind !== "library")
            throw new DocaImportError("目标不是知识库", 404);
          if (me?.admin && allowAdmin) return resource;
          if (
            !["private", "collaborative"].includes(resource.accessState ?? "") ||
            resource.visibility !== "invited"
          )
            throw new DocaImportError("目标知识库不可用或不可访问", 403);
          if (resource.role !== "owner" && resource.role !== "manager")
            throw new DocaImportError("需要知识库管理权限", 403);
          return resource;
        },
      });
      await context.effectAsync(() =>
        http.register(
          pluginId,
          toSdkRoutes([...createAdminRoutes(routeDeps), ...library]),
        ),
      );
    },
    ready(context) {
      if (worker) context.effect(() => worker!.start());
    },
    async uninstall() {
      // The host owns the private plugin database and credentials. Imported documents are ordinary Doca resources.
    },
  });
}
