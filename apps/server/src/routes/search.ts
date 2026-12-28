import { AsyncLocalStorage } from "node:async_hooks";
import { waitForSearchTask } from "../services/search/wait-task.js";
import {
  chunkSearchSource,
  type ChunkDocumentResult,
  type ChunkFileResult,
} from "../services/search/chunk-source.js";
import { MeilisearchRagProvider } from "../services/rag/provider.js";
import { createRagService } from "../services/rag/service.js";
import { createChunkSync } from "../services/search/chunk-sync.js";
import { createRecommendations } from "../services/search/similar.js";

import { Type } from "@sinclair/typebox";
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { createSearchHost } from "@smartdoca/search-host";
import { publishIntegrationEvents } from "@core/modules/automation/events.js";
import {
  enqueueProjection,
  enqueueProjectionOnce,
  processProjections,
} from "@core/modules/automation/jobs.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { fail } from "@core/shared/errors.js";
import { createContent } from "@core/workflows/resources.js";
import type { DB } from "@db/index.js";
import { transact } from "@db/transactions.js";
import {
  safeEmbeddingError,
  registerSearchEmbeddings,
} from "./search-embeddings.js";
import { searchSummaries } from "../services/search/search-summary.js";
import { resetSearchReconciliation } from "@core/modules/discovery/search-reconciliation.js";
import {
  constrainedDocumentIds,
  searchIntent,
  titleMatchTier,
} from "@core/modules/discovery/search-intent.js";
import {
  textMentionsTopic,
  topicMatchTerms,
} from "@core/modules/discovery/search-excerpts.js";
import { releaseDocumentFileIfUnused } from "@core/modules/documents/live-media.js";
import {
  createBuiltinSearchSources,
  type SearchQueryContext,
} from "../services/search/sources.js";
import {
  MeilisearchSearchProvider,
  SearchRequestError,
} from "../services/search/meilisearch-provider.js";

type Config = { enabled: number; endpoint: string; index_name: string };
function publicSummaries<
  T extends { searchCoverage: number; searchRelevant: boolean },
>(items: T[]) {
  return items.map(({ searchCoverage, searchRelevant, ...item }) => item);
}
export interface SearchRuntime {
  allowedOrigins: string[];
  modelFetch?: typeof fetch;
  apiKey?: string;
  fetch?: typeof fetch;
  sources?: {
    documents?: boolean;
    files?: boolean;
    knowledge?: boolean;
  };
}
export async function registerSearch(
  api: FastifyInstance,
  db: DB,
  admin: (req: FastifyRequest) => Actor,
  runtime: SearchRuntime = {
    allowedOrigins: (
      process.env.MEILI_ALLOWED_ORIGINS ??
      "http://127.0.0.1:7700,http://localhost:7700"
    ).split(","),
    apiKey: process.env.MEILI_API_KEY,
  },
) {
  let indexing = false,
    lastError = "",
    lastIndexedAt: string | null = null;
  let stopping = false;
  const content = createContent(db);
  const config = () =>
    db
      .selectFrom("search_settings")
      .selectAll()
      .where("id", "=", "system")
      .executeTakeFirstOrThrow();
  function validate(c: Config) {
    let url: URL;
    try {
      url = new URL(c.endpoint);
    } catch {
      fail(400, "搜索服务地址无效");
    }
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      !runtime.allowedOrigins.includes(url.origin)
    )
      fail(400, "地址需列入“服务凭据”的搜索允许来源，且不能包含路径或凭据");
    return url.origin;
  }
  async function request(
    c: Config,
    path: string,
    method = "GET",
    body?: unknown,
    timeoutMs = 10000,
  ) {
    const res = await (runtime.fetch ?? fetch)(validate(c) + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "Content-Type": "application/json",
        ...(runtime.apiKey
          ? { Authorization: `Bearer ${runtime.apiKey}` }
          : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let detail = text;
      try {
        const parsed = JSON.parse(text) as { message?: string; code?: string };
        detail = String(parsed.message || parsed.code || text);
      } catch {
        /* Keep the raw body when Meilisearch does not return JSON. */
      }
      throw new SearchRequestError(
        res.status,
        safeEmbeddingError(detail).slice(0, 300),
      );
    }
    return res.status === 204 ? undefined : res.json();
  }
  let job: Promise<void> | null = null;
  const embeddings = await registerSearchEmbeddings(api, db, admin, {
    indexing: () => indexing,
    rebuild: () => reindex("requested"),
    fetch: runtime.fetch,
  });
  // Every provider operation in one search or worker run belongs to a
  // single connection generation, even across async tasks and replicas.
  const generation = new AsyncLocalStorage<number>();
  const provider = new MeilisearchSearchProvider({
    config: async () => {
      const c = await config(),
        expected = generation.getStore();
      if (expected !== undefined && (!c.enabled || c.generation !== expected))
        throw new Error("搜索配置已变化");
      return c;
    },
    request,
    dimensions: embeddings.dimensions,
    waitTask: (c, task) =>
      waitForSearchTask(
        task,
        (path) => request(c, path),
        () => stopping,
      ),
  });
  const searchHost = createSearchHost<SearchQueryContext>(provider);
  const registerSource = (
    source: Parameters<typeof searchHost.registry.register>[0],
  ) => {
    const registration = searchHost.registry.register(source);
    provider.bindAlias(
      searchHost.indexNames(source.descriptor).alias,
      source.descriptor,
    );
    return registration;
  };
  for (const source of createBuiltinSearchSources(db, runtime.sources)) {
    registerSource(source);
  }
  const sync = createChunkSync(
    db,
    searchHost,
    provider,
    embeddings,
    config,
    () => stopping,
  );
  registerSource(sync.chunks);
  const { reconciler } = sync;
  const errorText = (error: unknown) =>
    safeEmbeddingError(
      error instanceof Error ? error.message : String(error),
    ).slice(0, 500);
  function reindex(reason: "requested" | "missing" | "retry") {
    if (job) return job;
    indexing = true;
    job = (async () => {
      const enqueue =
        reason === "requested" ? enqueueProjection : enqueueProjectionOnce;
      if (reason !== "retry") await enqueue(db, "search-rebuild", "system", {});
      await processProjections(
        db,
        "search-rebuild",
        async (_, renew) => {
          const c = await config();
          if (!c.enabled || stopping) return;
          lastError = "";

          try {
            await generation.run(c.generation, () => sync.rebuild(c, renew));
            lastIndexedAt = new Date().toISOString();
          } catch (error) {
            lastError = errorText(error);
            throw new Error(lastError);
          }
        },
        1,
        120000,
      );
    })()
      .catch((error) => {
        lastError = errorText(error);
      })
      .finally(() => {
        indexing = false;
        job = null;
      });
    return job;
  }
  api.put<{ Body: { minScore: number } }>(
    "/api/v1/admin/search/relevance",
    {
      schema: {
        body: Type.Object(
          { minScore: Type.Number({ minimum: 0, maximum: 1 }) },
          { additionalProperties: false },
        ),
      },
    },
    async (req) => {
      const actor = admin(req);
      await transact(db, async (tx) => {
        await tx
          .updateTable("search_settings")
          .set({ ai_min_score: req.body.minScore })
          .where("id", "=", "system")
          .execute();
        await tx
          .insertInto("audit_events")
          .values({
            id: randomUUID(),
            actor_id: actor.id,
            resource_id: null,
            action: "search.relevance_updated",
            created_at: new Date().toISOString(),
          })
          .execute();
      });
      return { minScore: req.body.minScore };
    },
  );
  api.get("/api/v1/admin/search", async (req) => {
    admin(req);
    const c = await config();
    const embedding = await embeddings.refreshStatus();
    const counts = await db
      .selectFrom("knowledge_chunks")
      .where("source_kind", "in", ["document", "file"])
      .where("parent_key", "is not", null)
      .select(({ fn }) => [
        fn.countAll().as("chunks"),
        fn.count("vector_synced_at").filterWhere("vector_error", "is", null).as("vectors"),
        fn.count("vector_error").as("failed"),
      ]).executeTakeFirstOrThrow();
    let capabilities: { ready: boolean; version?: string; error?: string } = {
      ready: false,
    };
    if (c.enabled) {
      try {
        capabilities = { ready: true, ...(await provider.probe(c)) };
      } catch (error) {
        capabilities = { ready: false, error: errorText(error) };
      }
    }
    return {
      ...c,
      enabled: !!c.enabled,
      image_recognition_enabled: !!c.image_recognition_enabled,
      imageRecognitionAvailable: false,
      reconciliation: await reconciler.status(),
      embedding,
      capabilities,
      progress: {
        chunks: Number(counts.chunks),
        // A failed model switch can leave timestamps from the previous index.
        vectors: embedding.status === "ready" ? Number(counts.vectors) : 0,
        failed: Number(counts.failed),
      },
      credentialConfigured: !!runtime.apiKey,
      indexing,
      lastError,
      lastIndexedAt,
      allowedOrigins: runtime.allowedOrigins,
    };
  });
  api.put<{
    Body: {
      enabled: boolean;
      endpoint: string;
      indexName: string;
      imageRecognitionEnabled: boolean;
      reconcileIntervalHours: number;
    };
  }>(
    "/api/v1/admin/search",
    {
      schema: {
        summary: "配置文档搜索引擎",
        body: Type.Object(
          {
            enabled: Type.Boolean(),
            endpoint: Type.String({ maxLength: 500 }),
            indexName: Type.String({ pattern: "^[a-zA-Z0-9_-]{1,64}$" }),
            imageRecognitionEnabled: Type.Boolean(),
            reconcileIntervalHours: Type.Integer({ minimum: 1, maximum: 168 }),
          },
          { additionalProperties: false },
        ),
      },
    },
    async (req) => {
      const actor = admin(req);
      const before = await config();
      const connectionChanged =
        before.endpoint !== req.body.endpoint ||
        before.index_name !== req.body.indexName;
      if (
        indexing &&
        (connectionChanged || !!before.enabled !== req.body.enabled)
      )
        fail(409, "正在建立索引，请稍后修改连接或启用状态");
      const c = {
        enabled: Number(req.body.enabled),
        endpoint: req.body.endpoint,
        index_name: req.body.indexName,
      };
      validate(c);
      if (c.enabled && (connectionChanged || !before.enabled)) {
        try {
          await provider.probe({ ...before, ...c });
        } catch (error) {
          fail(400, "搜索服务能力检查失败：" + errorText(error));
        }
      }
      const rebuild = await transact(db, async (tx) => {
        const previous = await tx
          .selectFrom("search_settings")
          .selectAll()
          .where("id", "=", "system")
          .executeTakeFirstOrThrow();
        const targetChanged =
          previous.endpoint !== c.endpoint ||
          previous.index_name !== c.index_name;
        const lifecycleChanged =
          targetChanged || previous.enabled !== c.enabled;

        const imageEnabled = Number(req.body.imageRecognitionEnabled);
        const generation = previous.generation + Number(lifecycleChanged);
        await tx
          .updateTable("search_settings")
          .set({
            ...c,
            ...(lifecycleChanged ? { chunk_index_version: null } : {}),
            generation,
            updated_at: new Date().toISOString(),
            image_recognition_enabled: imageEnabled,
            image_policy_version:
              previous.image_policy_version +
              Number(imageEnabled !== previous.image_recognition_enabled),
            reconcile_interval_hours: req.body.reconcileIntervalHours,
          })
          .where("id", "=", "system")
          .execute();
        await tx
          .insertInto("audit_events")
          .values({
            id: randomUUID(),
            actor_id: actor.id,
            resource_id: null,
            action:
              imageEnabled !== previous.image_recognition_enabled
                ? `search.image_recognition_${imageEnabled ? "enabled" : "disabled"}`
                : "search.settings_updated",
            created_at: new Date().toISOString(),
          })
          .execute();
        if (lifecycleChanged) await resetSearchReconciliation(tx, generation);
        else if (
          req.body.reconcileIntervalHours !== previous.reconcile_interval_hours
        )
          await tx
            .updateTable("search_reconciliation")
            .set({ next_at: new Date().toISOString() })
            .where("id", "=", "system")
            .execute();
        return c.enabled && (targetChanged || !previous.enabled);
      });
      if (rebuild) void reindex("requested");
      return { ok: true };
    },
  );
  api.post("/api/v1/admin/search/reconcile", async (req) => {
    admin(req);
    if (!(await config()).enabled) fail(409, "请先启用 Meilisearch");
    await reconciler.schedule();
    return { accepted: true };
  });
  api.post("/api/v1/admin/search/reindex", async (req) => {
    admin(req);
    const c = await config();
    if (!c.enabled) fail(409, "请先启用 Meilisearch");
    void reindex("requested");
    return { accepted: true };
  });
  let processing: Promise<void> | null = null;
  const drain = async () => {
    if (processing) return processing;
    if (stopping) return;
    processing = (async () => {
      await publishIntegrationEvents(db);
      const c = await config();
      if (!c.enabled || indexing || stopping) return;
      if (!(await sync.ready(c))) {
        await reindex("missing");
        return;
      }
      const pending = await db
        .selectFrom("projection_jobs")
        .select("id")
        .where("id", "=", "search-rebuild:system")
        .where("available_at", "<=", new Date().toISOString())
        .executeTakeFirst();
      if (pending) await reindex("retry");
      else await generation.run(c.generation, () => sync.drain(c));
    })()
      .catch((error) => {
        lastError = errorText(error);
      })
      .finally(() => {
        processing = null;
      });
    await processing;
  };
  let timer: ReturnType<typeof setInterval> | undefined;
  api.addHook("onReady", async () => {
    // Core modules register their sources during mount. Starting sooner can
    // consume persisted jobs while the source registry is still empty.
    if (stopping) return;
    timer = setInterval(() => void drain(), 1000);
    timer.unref();
  });
  const stop = async () => {
    stopping = true;
    if (timer) clearInterval(timer);
    if (job) await job;
    if (processing) await processing;
  };
  api.addHook("preClose", async () => {
    await stop();
    await searchHost.dispose();
  });
  async function documentIdsForFileTopic(
    actor: Actor,
    intent: ReturnType<typeof searchIntent>,
    query: Parameters<typeof content.list>[1],
  ) {
    const terms = topicMatchTerms(intent.topic).filter(
      (term) => term.length >= 2,
    );
    if (!terms.length) return [] as string[];
    let rowsQuery = db
      .selectFrom("file_items as f")
      .innerJoin("file_storage_objects as o", "o.id", "f.storage_object_id")
      .select([
        "f.id",
        "f.parent_id",
        "f.name",
        "f.ai_description_override",
        "o.ai_description",
      ])
      .where("f.deleted_at", "is", null)
      .where("f.parent_type", "=", "document")
      .where((eb) =>
        eb.or(
          terms.flatMap((term) => {
            const pattern = "%" + term.replace(/[%_]/g, "\\$&") + "%";
            return [
              eb("f.name", "like", pattern),
              eb("f.ai_description_override", "like", pattern),
              eb("o.ai_description", "like", pattern),
            ];
          }),
        ),
      );
    if (intent.media === "image")
      rowsQuery = rowsQuery.where("f.mime", "like", "image/%");
    const rows = await rowsQuery.limit(200).execute();
    const mediaCache = new Map<
      string,
      Promise<{ ids: Set<string> | null; updatedAt: string }>
    >();
    const ids: string[] = [];
    for (const row of rows)
      if (
        textMentionsTopic(
          [row.name, row.ai_description_override, row.ai_description]
            .filter(Boolean)
            .join("\n"),
          intent.topic,
        ) &&
        (await releaseDocumentFileIfUnused(db, row.id, mediaCache))
      )
        ids.push(row.parent_id);
    const uniqueIds = [...new Set(ids)];
    if (!uniqueIds.length) return [];
    const page = await content.list(actor, {
      ...query,
      q: undefined,
      cursor: undefined,
      kind: "document",
      matchedIds: uniqueIds,
    });
    return page.items.map((item) => item.id);
  }
  const knowledgeIndex = {
    recommendations: createRecommendations(db, {
      host: searchHost,
      provider,
      config,
      generation,
      ready: async (c) => !stopping && !indexing && sync.ready(c),
      modelFingerprint: embeddings.modelFingerprint,
    }),
    replace: sync.replace,
    async search(tokens: string[], query: string) {
      const userId = tokens[0];
      if (!query.trim() || !userId || indexing) return null;
      try {
        const c = await config();
        if (!(await sync.ready(c))) return null;
        const actor = await db
          .selectFrom("users")
          .select(["id", "display_name", "admin", "public_id"])
          .where("id", "=", userId)
          .where("status", "=", "active")
          .executeTakeFirst();
        if (!actor) return null;
        const vector = await embeddings
          .queryVector(query, actor)
          .catch(() => undefined);
        const batches = await generation.run(c.generation, () =>
          Promise.all(
            (["document", "file"] as const).map((sourceKind) =>
              searchHost.query({
                query,
                context: {
                  kind: "chunks",
                  sourceKind,
                  actor,
                  chunkResults: true,
                  vector,
                  retrievalQuery: query,
                },
                sources: [chunkSearchSource],
                limit: 20,
              }),
            ),
          ),
        );
        if (
          (await config()).generation !== c.generation ||
          batches.some((r) => r.failures.length)
        )
          return null;
        return batches
          .flatMap((r) =>
            r.items.map((item) => ({ id: item.id, score: item.providerScore })),
          )
          .sort((a, b) => b.score - a.score)
          .slice(0, 20);
      } catch {
        return null;
      }
    },
  };
  async function searchFileChunks(
    actor: Actor,
    query: string,
    mode: "keyword" | "ai",
    fileScope?: Extract<SearchQueryContext, { kind: "chunks" }>["fileScope"],
    limit = 100,
    allowedFileIds?: readonly string[],
  ) {
    if (indexing || !query.trim() || !limit) return null;
    try {
      const c = await config();
      if (!(await sync.ready(c))) return null;
      const retrievalQuery = searchIntent(query).topic || query;
      const vector =
        mode === "ai"
          ? await embeddings.queryVector(retrievalQuery, actor)
          : undefined;

      const retrieve = (take: number) =>
        generation.run(c.generation, () =>
          searchHost.query<ChunkFileResult>({
            query: retrievalQuery,
            context: {
              kind: "chunks",
              sourceKind: "file",
              fileScope,
              allowedFileIds,
              actor,
              retrievalQuery,
              vector,
              minScore: Math.min(c.ai_min_score, 0.45),
            },
            sources: [chunkSearchSource],
            limit: take,
          }),
        );
      // Public and personal membership depend on the live parent catalogue.
      // Keep matching copies for the final evidence and location checks in files.ts.
      let take = limit;
      let result = await retrieve(take);
      if (fileScope?.scope === "public" || fileScope?.scope === "personal") {
        while (
          take < 10000 &&
          !result.failures.length &&
          result.items.length === take &&
          new Set(result.items.map((item) => item.value.objectId)).size < limit
        ) {
          take = Math.min(10000, take * 2);
          result = await retrieve(take);
        }
      }
      if (
        result.failures.length ||
        (await config()).generation !== c.generation ||
        (!result.items.length &&
          !(await provider.resolveAlias(
            searchHost.indexNames(chunkSearchSource).alias,
          )))
      )
        return null;
      return result.items.map((item) => ({
        ...item.value,
        semantic: !!vector,
      }));
    } catch {
      return null;
    }
  }
  return {
    stop,
    drain,
    searchHost,
    rag: createRagService(
      db,
      new MeilisearchRagProvider({
        host: searchHost,
        config,
        generation,
        queryVector: embeddings.queryVector,
        ready: async (c) => !stopping && !indexing && sync.ready(c),
        indexRevision: () =>
          provider.chunkRevision(searchHost.indexNames(chunkSearchSource).alias),
        indexedHashes: (ids) =>
          provider.chunkHashes(searchHost.indexNames(chunkSearchSource).alias, ids),
      }),
      runtime.modelFetch,
    ),
    registerSource,
    knowledgeIndex,
    searchFileChunks,
    async searchFiles(
      query: string,
      fileIds: string[],
      mode: "keyword" | "ai",
      actor: Actor,
    ) {
      const hits = await searchFileChunks(
        actor,
        query,
        mode,
        undefined,
        fileIds.length,
        fileIds,
      );
      return hits?.flatMap((item) => item.fileIds) ?? null;
    },
    async search(
      actor: Actor,
      query: Parameters<typeof content.list>[1] & {
        mode?: "keyword" | "ai" | "auto";
        offset?: number;
      },
    ) {
      if (query.scope === "discover" || query.scope === "collected")
        return {
          ...(await content.list(actor, query)),
          engine: "database" as const,
          mode: "keyword",
        };
      const c = await config();
      const intent = searchIntent(query.q ?? "");
      const inferredFormat =
        intent.format && !/插入(?:一?个)?表格/u.test(query.q ?? "")
          ? intent.format
          : undefined;
      const scoped = {
        ...query,
        ...(inferredFormat && !query.format ? { format: inferredFormat } : {}),
      };
      const highlight = intent.topic || query.q;
      const empty = (mode: string) => ({
        items: [] as Awaited<ReturnType<typeof searchSummaries>>,
        total: 0,
        nextOffset: null as number | null,
        engine: "database" as const,
        mode,
      });
      const fallback = async (reason?: string) => {
        if (intent.requireEvidence) {
          const evidenced = await documentIdsForFileTopic(
            actor,
            intent,
            scoped,
          );
          if (!evidenced.length)
            return empty(query.mode === "ai" ? "ai" : "keyword");
          const page = await content.list(actor, {
            ...scoped,
            q: undefined,
            kind: "document",
            matchedIds: evidenced,
          });
          return {
            ...page,
            items: publicSummaries(
              await searchSummaries(db, actor, page.items, highlight),
            ),
            engine: "database",
            mode: query.mode === "ai" ? "ai" : "keyword",
            ...(reason ? { notice: reason } : {}),
          };
        }
        if (query.mode === "ai" && query.q?.trim())
          fail(
            503,
            reason ??
              "AI 搜索尚未就绪，请管理员配置并应用向量模型，或切换关键词搜索",
          );
        const page = await content.list(actor, {
          ...scoped,
          q: highlight,
          kind: "document",
        });
        return {
          ...page,
          items: publicSummaries(
            await searchSummaries(db, actor, page.items, highlight),
          ).sort(
            (a, b) =>
              titleMatchTier(b.title ?? "", highlight ?? "") -
              titleMatchTier(a.title ?? "", highlight ?? ""),
          ),
          engine: "database",
          mode: "keyword",
          ...(reason ? { notice: reason } : {}),
        };
      };
      if (!query.q?.trim() || intent.requireEvidence) return fallback();
      if (!c.enabled)
        return fallback(
          query.mode === "auto"
            ? "未启用 AI 搜索，已使用关键词搜索"
            : undefined,
        );
      try {
        if (indexing || !(await sync.ready(c)))
          return fallback("搜索索引尚未就绪，关键词搜索使用本地全文索引");
        let vector: number[] | undefined;
        let semanticFailed = false;
        const retrievalQuery = intent.topic || query.q;
        if (query.mode === "ai" || query.mode === "auto") {
          try {
            vector = await embeddings.queryVector(retrievalQuery, actor);
          } catch (error) {
            if (query.mode === "ai") throw error;
            semanticFailed = true;
          }
        }
        const fromFiles =
          intent.focus === "mixed"
            ? await documentIdsForFileTopic(actor, intent, scoped)
            : [];

        if (query.mode === "ai" && !vector) return fallback();
        // Fetch one extra authorized parent for pagination. Never expose a
        // provider hit count which may include revoked or out-of-scope rows.
        const start = query.offset ?? 0;
        const retrieve = () =>
          generation.run(c.generation, () =>
            searchHost.query<ChunkDocumentResult>({
              query: retrievalQuery,
              context: {
                kind: "chunks",
                sourceKind: "document",
                actor,
                scoped,
                retrievalQuery,
                highlight,
                vector,
                minScore: c.ai_min_score,
              },
              sources: [chunkSearchSource],
              offset: start,
              limit: 101,
            }),
          );
        let result = await retrieve();
        if (result.failures.length && vector && query.mode === "auto") {
          vector = undefined;
          semanticFailed = true;
          result = await retrieve();
        }
        if (
          result.failures.length ||
          (await config()).generation !== c.generation ||
          (!result.items.length &&
            !(await provider.resolveAlias(
              searchHost.indexNames(chunkSearchSource).alias,
            )))
        )
          throw new Error("文档搜索来源失败");
        const pageItems = result.items.slice(0, 100);
        const ranked = pageItems.map((item) => item.value.id);
        const values = new Map(
          pageItems.map((item) => [item.value.id, item.value]),
        );
        const relevant = new Set(
          pageItems
            .filter((item) => item.value.searchRelevant)
            .map((item) => item.value.id),
        );
        const evidenced = fromFiles.filter((id) => values.has(id));
        const ids: string[] = constrainedDocumentIds(
          ranked,
          evidenced,
          intent,
          relevant,
          !!vector,
        );
        if (!ids.length)
          return {
            items: [],
            total: 0,
            nextOffset: null,
            engine: "meilisearch",
            mode: vector ? "ai" : "keyword",
          };
        const summarized = ids.flatMap((id) => {
          const value = values.get(id);
          return value ? [value] : [];
        });
        if (vector) {
          const scores = new Map<string, number>(
            pageItems.map((item) => [item.value.id, item.providerScore]),
          );
          // Break close semantic matches using concrete terms in the current source.
          // The bounded boost never rescues a hit below the semantic threshold.
          summarized.sort(
            (a, b) =>
              (scores.get(b.id) ?? 0) +
              b.searchCoverage * 0.08 -
              ((scores.get(a.id) ?? 0) + a.searchCoverage * 0.08),
          );
        }
        summarized.sort(
          (a, b) =>
            titleMatchTier(b.title ?? "", highlight ?? "") -
            titleMatchTier(a.title ?? "", highlight ?? ""),
        );
        return {
          items: publicSummaries(summarized),
          total: start + result.items.length,
          nextOffset: result.items.length > 100 ? start + 100 : null,
          engine: "meilisearch",
          mode: vector ? "ai" : "keyword",
          ...(query.mode === "auto" && !vector
            ? {
                notice: semanticFailed
                  ? "向量服务暂不可用，已使用关键词搜索"
                  : "向量模型尚未生效，已使用关键词搜索",
              }
            : {}),
        };
      } catch {
        return fallback(
          query.mode === "ai"
            ? "AI 搜索暂不可用，请检查向量模型服务，或切换关键词搜索"
            : "Meilisearch 暂不可用，已使用基础搜索",
        );
      }
    },
  };
}
