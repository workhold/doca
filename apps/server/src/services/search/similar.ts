import { hubBindings } from "@core/modules/ai/hub.js";
import type { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { SearchHost, SearchProviderHit } from "@smartdoca/search-host";
import { activeActor } from "@core/modules/access/queries.js";
import type { SearchConfig } from "@core/modules/discovery/search-reconciliation.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import {
  buildKnowledgeChunks,
  readerTokensFor,
  semanticSimilarityReason,
  withRelatedLinks,
  type KnowledgeChunk,
  type KnowledgeIndexer,
} from "@core/modules/knowledge/service.js";
import { fail } from "@core/shared/errors.js";
import { readSnapshot, transact, type DB } from "@db/index.js";
import { chunkVectorFingerprint } from "./chunk-embedder.js";
import { authorizedChunkRecords, chunkSearchSource } from "./chunk-source.js";
import type { MeilisearchSearchProvider } from "./meilisearch-provider.js";
import {
  documentSearchSource,
  fileSearchSource,
  type SearchQueryContext,
} from "./sources.js";

type Kind = "document" | "file";
type Runtime = {
  host: SearchHost<SearchQueryContext>;
  provider: MeilisearchSearchProvider<SearchConfig>;
  config(): Promise<SearchConfig>;
  ready(config: SearchConfig): Promise<boolean>;
  modelFingerprint(): Promise<string | undefined>;
  generation: AsyncLocalStorage<number>;
};

function unavailable(): never {
  fail(503, "检索索引暂未就绪，请稍后重试", { code: "rag_unavailable" });
}

// Reuse the chunk source's exact-copy authorization, including file search
// policy and live parent visibility, in the caller's database snapshot.
async function visibleChunks(tx: DB, actor: Actor, kind: Kind, ids: string[]) {
  const { records } = await authorizedChunkRecords(
    tx,
    { kind: "chunks", sourceKind: kind, actor, retrievalQuery: "" },
    ids,
  );
  return new Map(
    [...records].map(([id, record]) => [
      id,
      buildKnowledgeChunks(kind, record),
    ]),
  );
}

type Versions = Awaited<ReturnType<Runtime["provider"]["chunkVersions"]>>;
const pageSize = 40,
  maxPages = 10,
  maxLinks = 6;

async function verifiedChunks(
  tx: DB,
  host: Runtime["host"],
  actor: Actor,
  kind: Kind,
  id: string,
  versions: Versions,
  model: string,
) {
  if (!versions.size) unavailable();
  const rows = await tx
    .selectFrom("knowledge_chunks")
    .select([
      "id",
      "source_kind",
      "source_id",
      "ordinal",
      "content_hash",
      "vector_fingerprint",
      "parent_key",
    ])
    .where("id", "in", [...versions.keys()])
    .execute();
  const verified = new Map<string, KnowledgeChunk>();
  for (const k of ["document", "file"] as const) {
    const batch = rows.filter((row) => row.source_kind === k);
    const ids = new Set(batch.map((row) => row.source_id));
    if (k === kind) ids.add(id);
    if (!ids.size) continue;
    const registered = host.registry.get(
      k === "document" ? documentSearchSource : fileSearchSource,
    );
    const live = registered
      ? await visibleChunks(tx, actor, k, [...ids])
      : new Map<string, KnowledgeChunk[]>();
    if (k === kind && !live.has(id)) fail(404, "资源不存在或无权访问");
    for (const row of batch) {
      const chunk = live.get(row.source_id)?.[row.ordinal];
      const indexed = versions.get(row.id)!;
      if (
        !chunk ||
        chunk.id !== row.id ||
        chunk.parentKey !== row.parent_key ||
        chunk.hash !== row.content_hash ||
        chunk.hash !== indexed.hash ||
        indexed.fingerprint !== row.vector_fingerprint ||
        indexed.fingerprint !== chunkVectorFingerprint(model, chunk.hash)
      )
        continue;
      verified.set(row.id, chunk);
    }
  }
  return verified;
}

async function selectHits(
  tx: DB,
  userId: string,
  source: KnowledgeChunk,
  hits: SearchProviderHit[],
  verified: Map<string, KnowledgeChunk>,
) {
  const hidden = await tx
    .selectFrom("knowledge_link_hides as h")
    .innerJoin("knowledge_links as l", "l.id", "h.link_id")
    .select(["l.to_kind", "l.to_id"])
    .where("h.user_id", "=", userId)
    .where("l.from_kind", "=", source.kind)
    .where("l.from_id", "=", source.sourceId)
    .where("l.relation", "=", "similar")
    .execute();
  const seen = new Set([source.parentKey]);
  const selected: SearchProviderHit[] = [];
  for (const hit of hits) {
    const target = verified.get(hit.id);
    if (!target || seen.has(target.parentKey)) continue;
    seen.add(target.parentKey);
    if (
      hidden.some(
        (row) => row.to_kind === target.kind && row.to_id === target.sourceId,
      )
    )
      continue;
    selected.push(hit);
    if (selected.length === maxLinks) break;
  }
  return selected;
}

async function saveLinks(
  tx: DB,
  source: KnowledgeChunk,
  selected: SearchProviderHit[],
  verified: Map<string, KnowledgeChunk>,
) {
  const links = [];
  for (const hit of selected) {
    const target = verified.get(hit.id)!;
    // Replacing a pair would cascade-delete the per-user hide records.
    const link = await tx
      .insertInto("knowledge_links")
      .values({
        id: randomUUID(),
        from_kind: source.kind,
        from_id: source.sourceId,
        to_kind: target.kind,
        to_id: target.sourceId,
        relation: "similar",
        reason: semanticSimilarityReason,
        score: hit.score,
        created_at: new Date().toISOString(),
      })
      .onConflict((oc) =>
        oc
          .columns(["from_kind", "from_id", "to_kind", "to_id", "relation"])
          .doUpdateSet({ score: hit.score, reason: semanticSimilarityReason }),
      )
      .returningAll()
      .executeTakeFirstOrThrow();
    links.push({ ...link, fromTitle: source.title, toTitle: target.title });
  }
  return links;
}

export function createRecommendations(
  db: DB,
  runtime: Runtime,
): NonNullable<KnowledgeIndexer["recommendations"]> {
  const { host, provider } = runtime;
  return {
    async enabled() {
      const c = await runtime.config();
      return !!(
        c.enabled && (await hubBindings(db, ["embedding"])).embedding?.modelId
      );
    },
    async links(actor, kind, id) {
      const c = await runtime.config();
      const seeds = await readSnapshot(db, async (tx) => {
        await activeActor(tx, actor);
        const chunks = (await visibleChunks(tx, actor, kind, [id])).get(id);
        if (
          !chunks ||
          !host.registry.get(
            kind === "document" ? documentSearchSource : fileSearchSource,
          )
        )
          fail(404, "资源不存在或无权访问");
        if (!chunks.length) unavailable();
        // Sample the beginning, middle and end, bounding fan-out on long sources.
        return [
          ...new Set([
            chunks[0]!,
            chunks[Math.floor(chunks.length / 2)]!,
            chunks.at(-1)!,
          ]),
        ];
      });
      const filter = [
        `reader_ids IN ${JSON.stringify(readerTokensFor(actor.id))}`,
        `parent_key != ${JSON.stringify(seeds[0]!.parentKey)}`,
      ];

      const { model, alias, revision } = await runtime.generation
        .run(c.generation, async () => {
          const model = await runtime.modelFingerprint();
          if (!model || !(await runtime.ready(c))) unavailable();
          const alias = host.indexNames(chunkSearchSource).alias;
          return {
            model,
            alias,
            revision: await provider.chunkRevision(alias),
          };
        })
        .catch(unavailable);
      let prior: SearchProviderHit[] = [];
      for (let page = 0; page < maxPages; page++) {
        const { hits, versions, more } = await runtime.generation
          .run(c.generation, async () => {
            const pages = await Promise.all(
              seeds.map((seed) =>
                provider.similarChunks(
                  alias,
                  seed.id,
                  filter,
                  page * pageSize,
                  pageSize,
                ),
              ),
            );
            const hits = [...prior, ...pages.flat()]
              .filter((hit) => hit.score >= c.ai_min_score)
              .sort((a, b) => b.score - a.score);
            const ids = [
              ...new Set([...seeds, ...hits].map((item) => item.id)),
            ];
            const versions = await provider.chunkVersions(alias, ids);
            if (
              revision !== (await provider.chunkRevision(alias)) ||
              !(await runtime.ready(c))
            )
              unavailable();
            const more =
              page + 1 < maxPages &&
              pages.some(
                (batch) =>
                  batch.length === pageSize &&
                  batch.at(-1)!.score >= c.ai_min_score,
              );
            return { hits, versions, more };
          })
          .catch(unavailable);

        // No external calls under the DB transaction. Revalidate any retained
        // candidates in the same snapshot as the new page and the link writes.
        const result = await transact(db, async (tx) => {
          await activeActor(tx, actor);
          const current = await tx
            .selectFrom("search_settings")
            .select([
              "enabled",
              "generation",
              "chunk_index_version",
              "embedding_model_id",
            ])
            .where("id", "=", "system")
            .executeTakeFirstOrThrow();
          if (
            !current.enabled ||
            current.generation !== c.generation ||
            current.chunk_index_version !== c.chunk_index_version ||
            current.embedding_model_id !== c.embedding_model_id
          )
            unavailable();
          const verified = await verifiedChunks(
            tx,
            host,
            actor,
            kind,
            id,
            versions,
            model,
          );
          if (seeds.some((seed) => verified.get(seed.id)?.hash !== seed.hash))
            unavailable();
          const source = verified.get(seeds[0]!.id)!;
          const selected = await selectHits(
            tx,
            actor.id,
            source,
            hits,
            verified,
          );
          if (more && selected.length < maxLinks) return { selected };
          const ranked = await saveLinks(tx, source, selected, verified);
          return {
            links: await withRelatedLinks(tx, actor.id, source, ranked),
          };
        });
        if (result.links) return result.links;
        prior = result.selected;
      }
      return [];
    },
  };
}
