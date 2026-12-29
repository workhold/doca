import { hubBindings } from "@core/modules/ai/hub.js";
import {
  searchSourceKey,
  type SearchHost,
  type SearchProjection,
} from "@smartdoca/search-host";
import type { DB } from "@db/index.js";
import { transact } from "@db/transactions.js";
import {
  enqueueProjection,
  enqueueProjectionOnce,
  processProjections,
} from "@core/modules/automation/jobs.js";
import {
  chunkInventoryHash,
  createSearchReconciler,
  resetSearchReconciliation,
  type SearchConfig,
} from "@core/modules/discovery/search-reconciliation.js";
import {
  allChunkProjections,
  chunkProjectionsForSource,
  chunkProjectionsForIds,
  chunkSearchSource,
  createChunkSource,
  type ChunkProjection,
} from "./chunk-source.js";
import type { createChunkEmbedder } from "./chunk-embedder.js";
import type {
  MeilisearchSearchProvider,
  MeilisearchChunk,
} from "./meilisearch-provider.js";
import {
  documentSearchSource,
  fileSearchSource,
  knowledgeSearchSource,
  type SearchQueryContext,
} from "./sources.js";

type Kind = "document" | "file";
type Receipt = { id: string; hash: string; fingerprint: string | null };
const source = chunkSearchSource;
const quietMs = 2000;

export function createChunkSync(
  db: DB,
  host: SearchHost<SearchQueryContext>,
  provider: MeilisearchSearchProvider<SearchConfig>,
  embeddings: ReturnType<typeof createChunkEmbedder>,
  config: () => Promise<SearchConfig>,
  stopping: () => boolean,
) {
  const alias = () => host.indexNames(source).alias;
  async function withLease(
    renew: () => Promise<void>,
    task: () => Promise<void>,
  ) {
    // Batched private-model calls can outlive a whole lease. A failed heartbeat
    // cannot authorize publication: guard renews synchronously before writing.
    const heartbeat = setInterval(() => void renew().catch(() => {}), 30000);
    try {
      await task();
    } finally {
      clearInterval(heartbeat);
    }
  }
  const enabled = {
    get documents() {
      return !!host.registry.get(documentSearchSource);
    },
    get files() {
      return !!host.registry.get(fileSearchSource);
    },
  };
  function active(kind: Kind) {
    return kind === "document" ? enabled.documents : enabled.files;
  }
  const reconciler = createSearchReconciler(db, {
    async current(tx, ids) {
      const rows = await chunkProjectionsForIds(tx, ids);
      return rows.filter((row) => active(row.metadata.source_kind));
    },
    list: (_c, offset, limit) => provider.listDocuments(alias(), offset, limit),
  });
  const version = async () =>
    "v2-" + ((await embeddings.modelFingerprint())?.slice(0, 28) ?? "keyword");
  async function ready(c: SearchConfig) {
    return !!(
      c.enabled &&
      c.chunk_index_version &&
      c.chunk_index_version === (await version())
    );
  }
  async function check(c: SearchConfig, v: string, incremental = false) {
    const current = await config();
    if (
      (incremental && current.chunk_index_version !== v) ||
      stopping() ||
      !current.enabled ||
      current.generation !== c.generation ||
      (await version()) !== v
    )
      throw new Error("搜索配置已变化，已中止索引写入");
  }
  async function record(receipts: Receipt[]) {
    // The body may have changed while Meilisearch was applying an asynchronous task.
    const now = new Date().toISOString();
    for (let i = 0; i < receipts.length; i += 100) {
      await transact(db, async (tx) => {
        for (const row of receipts.slice(i, i + 100))
          await tx
            .updateTable("knowledge_chunks")
            .set({
              vector_fingerprint: row.fingerprint,
              vector_synced_at: row.fingerprint ? now : null,
              vector_error: null,
            })
            .where("id", "=", row.id)
            .where("content_hash", "=", row.hash)
            .execute();
      });
    }
  }
  async function prepare(
    rows: ChunkProjection[],
    receipts: Receipt[],
    prior?: Map<string, MeilisearchChunk>,
  ): Promise<SearchProjection[]> {
    const inputs = rows.map(({ id, text, metadata: m }) => {
      const remote = prior?.get(id);
      return {
        id,
        text,
        content_hash: m.content_hash,
        vector_fingerprint:
          remote?.content_hash === m.content_hash &&
          remote.vector_fingerprint === m.vector_fingerprint
            ? m.vector_fingerprint
            : null,
      };
    });
    const vectors = await embeddings
      .embedChunks(inputs, !prior)
      .catch(async (error) => {
        await transact(db, async (tx) => {
          for (const row of inputs)
            await tx
              .updateTable("knowledge_chunks")
              .set({ vector_error: "向量化失败，将自动重试" })
              .where("id", "=", row.id)
              .where("content_hash", "=", row.content_hash)
              .execute();
        });
        throw error;
      });
    return rows.map((row) => {
      const m = row.metadata,
        fresh = vectors.get(row.id);
      const fingerprint =
        fresh?.fingerprint ?? (prior ? m.vector_fingerprint : null);
      if (fresh || fingerprint !== m.vector_fingerprint)
        receipts.push({ id: row.id, hash: m.content_hash, fingerprint });
      return {
        ...row,
        metadata: {
          ...m,
          vector_fingerprint: fingerprint,
          ...(fresh
            ? {
                _vectors: {
                  default: { embeddings: [fresh.vector], regenerate: false },
                },
              }
            : {}),
        },
      };
    });
  }
  let build: { receipts: Receipt[]; guard: () => Promise<void> } | undefined;
  const chunks = createChunkSource(db, enabled);
  chunks.projections = async function* () {
    if (!build) throw new Error("分块索引需要重建租约");
    for await (const batch of allChunkProjections(db, enabled)) {
      await build.guard();
      // A different replica can have restored the same ordinal after this
      // process tombstoned it. The current source snapshot takes precedence.
      await provider.deleteTombstones(
        searchSourceKey(source),
        batch.map((row) => row.id),
      );
      yield await prepare(batch, build.receipts);
    }
  };
  async function rebuild(c: SearchConfig, renew: () => Promise<void>) {
    const v = await version();
    // Disabling a Hub binding must stop outbound queries immediately. Keep
    // the displaced physical index when publishing the keyword-only successor.
    const retainVectors =
      v === "v2-keyword" &&
      c.chunk_index_version !== v &&
      !!(await hubBindings(db, ["embedding"])).embedding?.revision;
    const guard = async () => {
      await renew();
      await check(c, v);
    };
    await guard();
    await provider.probe(c);
    await guard();
    const receipts: Receipt[] = [];

    // Rebuild into a private physical index. Readers on every instance use FTS until publication.
    await db
      .updateTable("search_settings")
      .set({ chunk_index_version: null })
      .where("id", "=", "system")
      .where("generation", "=", c.generation)
      .execute();
    try {
      build = { receipts, guard };
      const result = await host.rebuild({
        source,
        context: { kind: "system" },
        retainPrevious: true,
        beforeSwap: guard,
      });
      await guard();
      const inventory = (await provider.listDocuments(alias(), 0, 1)) as {
        total: number;
      };
      if (inventory.total !== result.projectionCount)
        throw new Error("无法确认分块索引切换结果");
      await record(receipts);
      await guard();
      await transact(db, async (tx) => {
        const done = await tx
          .updateTable("search_settings")
          .set({ chunk_index_version: v })
          .where("id", "=", "system")
          .where("generation", "=", c.generation)
          .where("enabled", "=", 1)
          .executeTakeFirst();
        if (!done.numUpdatedRows) throw new Error("重建期间搜索配置已变化");
        await resetSearchReconciliation(tx, c.generation);
      });
      if (!retainVectors && result.previousIndex && result.previousIndex !== result.indexName)
        await provider.deleteIndex(result.previousIndex).catch(() => {}); // Swap already verified. Never retry a successful build for cleanup.
    } finally {
      build = undefined;
    }
    for (const item of host.registry.list()) {
      const d = item.descriptor;
      if (
        [
          source,
          documentSearchSource,
          fileSearchSource,
          knowledgeSearchSource,
        ].some((b) => b.pluginId === d.pluginId && b.sourceId === d.sourceId) ||
        !item.projections
      )
        continue;
      await host.rebuild({
        source: d,
        context: { kind: "system" },
        beforeSwap: guard,
      });
    }
  }
  async function schedule(kind: Kind, id: string) {
    if (active(kind))
      await enqueueProjection(
        db,
        "search-chunk",
        kind + ":" + id,
        { kind, id },
        quietMs,
      );
  }
  async function sync(
    c: SearchConfig,
    kind: Kind,
    id: string,
    renew: () => Promise<void>,
  ) {
    if (!active(kind)) return;
    const rows = await chunkProjectionsForSource(db, kind, id);
    const previous = await provider.sourceChunks(alias(), kind, id);
    const prior = new Map(previous.map((row) => [row.id, row]));
    const keys = new Set(rows.map((row) => row.id));
    const deleted = previous.filter((r) => !keys.has(r.id)).map((r) => r.id);
    const usesVectors = !!(await embeddings.modelFingerprint());
    const pending = rows.filter((row) => {
      const remote = prior.get(row.id);
      return (
        !remote ||
        chunkInventoryHash({ ...remote }) !==
          chunkInventoryHash(row.metadata) ||
        (usesVectors && !row.metadata.vector_fingerprint)
      );
    });
    const guard = async () => {
      await renew();
      await check(c, c.chunk_index_version!, true);
    };
    if (deleted.length) {
      await guard();
      await host.deleteProjections({ source, documentIds: deleted });
    }
    for (let i = 0; i < pending.length; i += 100) {
      const receipts: Receipt[] = [];
      await guard();
      const projections = await prepare(
        pending.slice(i, i + 100),
        receipts,
        prior,
      );
      await guard();
      await host.upsertProjections({ source, projections });
      await guard();
      await record(receipts);
    }
  }
  async function replace(removed: string[], docs: readonly { id: string }[]) {
    if (!(await config()).enabled) return;
    const keys = new Map<string, Kind>();
    for (let i = 0; i < docs.length; i += 100) {
      const rows = await db
        .selectFrom("knowledge_chunks")
        .select(["source_kind", "source_id"])
        .distinct()
        .where(
          "id",
          "in",
          docs.slice(i, i + 100).map((row) => row.id),
        )
        .execute();
      for (const row of rows)
        if (row.source_kind === "document" || row.source_kind === "file")
          keys.set(row.source_kind + ":" + row.source_id, row.source_kind);
    }
    for (const [key, kind] of keys)
      await schedule(kind, key.slice(kind.length + 1));
    for (const id of removed)
      await enqueueProjectionOnce(db, "search-repair", id, { chunkId: id });
  }
  async function drain(c: SearchConfig) {
    if (!(await provider.resolveAlias(alias()))) {
      await db
        .updateTable("search_settings")
        .set({ chunk_index_version: null })
        .where("id", "=", "system")
        .where("generation", "=", c.generation)
        .execute();
      return;
    }
    await reconciler.tick(c);
    await processProjections(db, "search", (p) =>
      schedule("document", String(p.resourceId)),
    );
    await processProjections(db, "search-file", (p) =>
      schedule("file", String(p.fileId)),
    );
    await processProjections(
      db,
      "search-chunk",
      (p, renew) =>
        withLease(renew, () =>
          sync(c, p.kind === "file" ? "file" : "document", String(p.id), renew),
        ),
      25,
      120000,
    );
    await processProjections(
      db,
      "search-repair",
      (p, renew) =>
        withLease(renew, async () => {
          const id = String(p.chunkId),
            token = await reconciler.repairToken(id);
          const row = await db
            .selectFrom("knowledge_chunks")
            .select(["source_kind", "source_id"])
            .where("id", "=", id)
            .executeTakeFirst();
          if (
            row &&
            (row.source_kind === "document" || row.source_kind === "file")
          ) {
            // A sweep may have observed an old ACL before the write quiet period.
            // Never let a repair race (or bypass) a newer source job. Waiting
            // will re-enqueue this receipt until the source has settled.
            const queued = await db
              .selectFrom("projection_jobs")
              .select("id")
              .where("id", "in", [
                "search-chunk:" + row.source_kind + ":" + row.source_id,
                (row.source_kind === "document" ? "search:" : "search-file:") +
                  row.source_id,
              ])
              .limit(1)
              .executeTakeFirst();
            if (queued) return;
            await sync(c, row.source_kind, row.source_id, renew);
          } else {
            await renew();
            await check(c, c.chunk_index_version!, true);
            await host.deleteProjections({ source, documentIds: [id] });
          }
          await reconciler.completeRepair(c, id, token);
        }),
      25,
      120000,
    );
  }
  return {
    chunks,
    reconciler,
    drain,
    rebuild: (c: SearchConfig, renew: () => Promise<void>) =>
      withLease(renew, () => rebuild(c, renew)),
    ready,
    replace,
  };
}
