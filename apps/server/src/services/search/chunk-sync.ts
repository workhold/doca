import { hasVectorHistory } from "./embedding-transition.js";
import { hubBindings } from "@core/modules/ai/hub.js";
import { embeddingIndexVersion } from "@core/modules/ai/embeddings.js";
import {
  lockSearchSettings,
  readsPaused,
  requireNoRebuild,
  writesPaused,
} from "@core/modules/ai/embedding-rebuild.js";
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
import {
  chunkVectorFingerprint,
  type createChunkEmbedder,
} from "./chunk-embedder.js";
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
    embeddingIndexVersion(await embeddings.modelFingerprint());
  // The legacy setting identifies an index to preserve, never a model to call.
  // Retained aliases may still serve ACL-checked lexical reads. No sync, repair
  // or ordinary rebuild may publish over them until the Hub swap is confirmed.
  async function retained(c: SearchConfig) {
    // A published keyword-only generation has no vector space. Avoid scanning
    // all chunk receipts on each tick of an ordinary keyword-only site.
    if (!c.embedding_model_id && c.chunk_index_version === "v2-keyword")
      return false;
    if ((await hubBindings(db, ["embedding"])).embedding?.modelId) return false;
    return hasVectorHistory(db, c);
  }
  async function readable(c: SearchConfig) {
    return !!(
      c.enabled &&
      c.chunk_index_version &&
      ((await ready(c)) || ((await retained(c)) && !(await readsPaused(db))))
    );
  }
  async function ready(c: SearchConfig) {
    return !!(
      c.enabled &&
      c.chunk_index_version &&
      c.chunk_index_version === (await version()) &&
      !(await readsPaused(db))
    );
  }
  async function check(c: SearchConfig, v: string, incremental = false) {
    if (!incremental) await requireNoRebuild(db);
    const current = await config();
    if (
      ((incremental || current.chunk_index_version !== null) &&
        current.chunk_index_version !== v) ||
      (incremental && (await writesPaused(db))) ||
      stopping() ||
      !current.enabled ||
      current.generation !== c.generation ||
      (await version()) !== v
    )
      throw new Error("搜索配置已变化，已中止索引写入");
  }
  async function record(c: SearchConfig, receipts: Receipt[]) {
    // The body may have changed while Meilisearch was applying an asynchronous task.
    const now = new Date().toISOString();
    for (let i = 0; i < receipts.length; i += 100) {
      await transact(db, async (tx) => {
        const current = await lockSearchSettings(tx);
        if (
          current.generation !== c.generation ||
          !current.enabled ||
          (await writesPaused(tx))
        )
          throw new Error("搜索配置已变化，已中止索引写入");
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
    c: SearchConfig,
    space: string | undefined,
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
          (!space?.startsWith("v3:") || remote.space_id === space) &&
          remote.vector_fingerprint === m.vector_fingerprint
            ? m.vector_fingerprint
            : null,
      };
    });
    const vectors = await embeddings
      .embedChunks(inputs, !prior)
      .catch(async (error) => {
        await transact(db, async (tx) => {
          if (
            (await lockSearchSettings(tx)).generation !== c.generation ||
            (await writesPaused(tx))
          )
            return;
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
        fresh?.fingerprint ?? (prior && space ? m.vector_fingerprint : null);
      if (
        space &&
        fingerprint !== chunkVectorFingerprint(space, m.content_hash)
      )
        throw new Error("向量与索引指纹不匹配");
      if (fresh || fingerprint !== m.vector_fingerprint)
        receipts.push({ id: row.id, hash: m.content_hash, fingerprint });
      return {
        ...row,
        metadata: {
          ...m,
          ...(space?.startsWith("v3:") ? { space_id: space } : {}),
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
  let build:
    | {
        config: SearchConfig;
        space: string | undefined;
        receipts: Receipt[];
        guard: () => Promise<void>;
      }
    | undefined;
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
      yield await prepare(build.config, build.space, batch, build.receipts);
    }
  };

  // A count alone cannot distinguish two equally large vector spaces. Read
  // just the inventory (no body or vector values) before committing receipts.
  async function verifyPublished(
    count: number,
    space: string | undefined,
    receipts: Receipt[],
    guard: () => Promise<void>,
  ) {
    const expected = new Map(receipts.map((row) => [row.id, row]));
    const invalid = () => new Error("无法确认分块索引切换结果");
    if (space && expected.size !== count) throw invalid();
    const limit = space ? 200 : 1;
    for (let offset = 0; ; offset += limit) {
      await guard();
      const page = (await provider.listDocuments(alias(), offset, limit)) as {
        results: MeilisearchChunk[];
        total: number;
      };
      if (page.total !== count) throw invalid();
      if (!space) return;
      for (const row of page.results) {
        const receipt = expected.get(row.id);
        if (
          !receipt ||
          receipt.hash !== row.content_hash ||
          receipt.fingerprint !== row.vector_fingerprint ||
          (space.startsWith("v3:") && row.space_id !== space)
        )
          throw invalid();
        expected.delete(row.id);
      }
      if (offset + limit >= count) break;
    }
    if (expected.size) throw invalid();
  }

  async function rebuild(c: SearchConfig, renew: () => Promise<void>) {
    const space = await embeddings.modelFingerprint();
    const v = embeddingIndexVersion(space);
    if (c.chunk_index_version !== null && c.chunk_index_version !== v)
      throw new Error("向量索引与模型配置不匹配");
    const guard = async () => {
      await renew();
      await check(c, v);
    };
    await guard();
    await provider.probe(c);
    await guard();
    const receipts: Receipt[] = [];

    // A matched legacy marker selects the v2 digest algorithm. Clearing it
    // would change vector identity in the middle of an ordinary rebuild.
    if (!space || space.startsWith("v3:")) {
      await transact(db, async (tx) => {
        const current = await lockSearchSettings(tx);
        await requireNoRebuild(tx);
        if (
          current.generation !== c.generation ||
          current.chunk_index_version !== c.chunk_index_version
        )
          throw new Error("重建期间搜索配置已变化");
        await tx
          .updateTable("search_settings")
          .set({ chunk_index_version: null })
          .where("id", "=", "system")
          .execute();
      });
    }
    try {
      build = { config: c, space, receipts, guard };
      const result = await host.rebuild({
        source,
        context: { kind: "system" },
        retainPrevious: true,
        beforeSwap: guard,
      });
      await verifyPublished(result.projectionCount, space, receipts, guard);
      await record(c, receipts);
      await guard();
      await transact(db, async (tx) => {
        await lockSearchSettings(tx);
        await requireNoRebuild(tx);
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
    const space = await embeddings.modelFingerprint();
    const pending = rows.filter((row) => {
      const remote = prior.get(row.id);
      return (
        !remote ||
        chunkInventoryHash({ ...remote }) !==
          chunkInventoryHash(row.metadata) ||
        (space?.startsWith("v3:") && remote.space_id !== space) ||
        (space &&
          row.metadata.vector_fingerprint !==
            chunkVectorFingerprint(space, row.metadata.content_hash))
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
        c,
        space,
        pending.slice(i, i + 100),
        receipts,
        prior,
      );
      await guard();
      await host.upsertProjections({ source, projections });
      await guard();
      await record(c, receipts);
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
    if (!(await ready(c)) || (await writesPaused(db))) return;
    if (!(await provider.resolveAlias(alias()))) {
      await transact(db, async (tx) => {
        const current = await lockSearchSettings(tx);
        await requireNoRebuild(tx);
        if (
          current.generation !== c.generation ||
          current.chunk_index_version !== c.chunk_index_version
        )
          return;
        await tx
          .updateTable("search_settings")
          .set({ chunk_index_version: null })
          .where("id", "=", "system")
          .execute();
      });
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
    enabled,
    chunks,
    reconciler,
    drain,
    rebuild: (c: SearchConfig, renew: () => Promise<void>) =>
      withLease(renew, () => rebuild(c, renew)),
    ready,
    retained,
    readable,
    replace,
  };
}
