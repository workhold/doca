import { hubBindings } from "@core/modules/ai/hub.js";
import { createHash } from "node:crypto";
import { activeActor } from "@core/modules/access/queries.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import {
  buildKnowledgeChunks,
  type KnowledgeChunk,
} from "@core/modules/knowledge/service.js";
import { fail } from "@core/shared/errors.js";
import { readSnapshot, type DB } from "@db/index.js";
import { authorizedChunkRecords } from "../search/chunk-source.js";
import {
  maxRagChars,
  type RagChunk,
  type RagInput,
  type RagReference,
  type RagScope,
  type RagService,
  type QueryableRagService,
} from "./contract.js";
import type { Candidate, RagProvider } from "./provider.js";

import { rerankPassages } from "../ai/rerank.js";
import { answerQuestion } from "./query.js";

type Kind = RagReference["sourceKind"];

function evidence(
  kind: Kind,
  chunk: KnowledgeChunk,
  score: number | null,
  neighbor = false,
): RagChunk {
  const { sourceId, title, text, format, hash, heading, ordinal } = chunk;
  return {
    sourceKind: kind,
    sourceId,
    title,
    text,
    format,
    score,
    neighbor,
    anchor: {
      heading,
      ordinal,
      content_hash: hash,
      fingerprint: createHash("sha256")
        .update(text.slice(0, 128))
        .digest("hex")
        .slice(0, 16),
    },
  };
}

async function visible(
  tx: DB,
  actor: Actor,
  kind: Kind,
  ids: string[],
  scope?: RagScope,
) {
  const allowed = kind === "document" ? scope?.documentIds : scope?.fileIds;
  const selected = scope ? ids.filter((id) => allowed?.includes(id)) : ids;
  if (!selected.length) return new Map<string, KnowledgeChunk[]>();
  const { records } = await authorizedChunkRecords(
    tx,
    {
      kind: "chunks",
      sourceKind: kind,
      actor,
      retrievalQuery: "",
    },
    selected,
  );
  return new Map(
    [...records].map(([id, record]) => [
      id,
      buildKnowledgeChunks(kind, record),
    ]),
  );
}

/** Recheck source permissions and the indexed hash for each original and
 * adjacent chunk in one live snapshot, never hydrating from provider text. */
async function verifiedChunks(
  tx: DB,
  actor: Actor,
  hits: Candidate[],
  scope?: RagScope,
) {
  await activeActor(tx, actor);
  const verified = new Map<
    string,
    { chunk: KnowledgeChunk; siblings: KnowledgeChunk[] }
  >();
  for (const kind of ["document", "file"] as const) {
    const ids = [
      ...new Set(
        hits.filter((hit) => hit.kind === kind).map((hit) => hit.sourceId),
      ),
    ];
    const sources = await visible(tx, actor, kind, ids, scope);
    if (!sources.size) continue;
    const rows = await tx
      .selectFrom("knowledge_chunks")
      .select(["id", "source_id", "ordinal", "content_hash"])
      .where("source_kind", "=", kind)
      .where("source_id", "in", [...sources.keys()])
      .execute();
    for (const row of rows) {
      const siblings = sources.get(row.source_id);
      const chunk = siblings?.[row.ordinal];
      if (
        chunk &&
        siblings &&
        chunk.id === row.id &&
        chunk.hash === row.content_hash
      )
        verified.set(chunk.id, { chunk, siblings });
    }
  }
  return verified;
}

function select(
  input: RagInput,
  hits: Candidate[],
  verified: Awaited<ReturnType<typeof verifiedChunks>>,
) {
  const items: RagChunk[] = [];
  let remaining = maxRagChars;
  // One physical file can have several readable copies with different descriptions.
  // Keep the best matching copy and never mix its ordinal space with another.
  const parents = new Map<string, { sourceId: string; count: number }>();
  const seen = new Set<string>();
  const neighbors: { kind: Kind; chunk: KnowledgeChunk }[] = [];
  function add(kind: Kind, chunk: KnowledgeChunk, score: number | null) {
    const parent = parents.get(chunk.parentKey);
    if (
      seen.has(chunk.id) ||
      (parent &&
        (parent.sourceId !== chunk.sourceId ||
          parent.count >= input.maxChunksPerSource)) ||
      items.length >= input.limit ||
      chunk.text.length > remaining
    )
      return false;
    items.push(evidence(kind, chunk, score, score === null));
    remaining -= chunk.text.length;
    parents.set(chunk.parentKey, {
      sourceId: chunk.sourceId,
      count: (parent?.count ?? 0) + 1,
    });
    seen.add(chunk.id);
    return true;
  }
  for (const hit of hits) {
    const entry = verified.get(hit.id);
    if (
      !entry ||
      entry.chunk.hash !== hit.hash ||
      entry.chunk.sourceId !== hit.sourceId ||
      entry.chunk.kind !== hit.kind
    )
      continue;
    const { chunk, siblings } = entry;
    if (!add(hit.kind, chunk, hit.score) || !input.includeNeighbors) continue;
    for (const ordinal of [chunk.ordinal - 1, chunk.ordinal + 1]) {
      const nearby = siblings[ordinal];
      if (nearby && verified.has(nearby.id))
        neighbors.push({ kind: hit.kind, chunk: nearby });
    }
  }
  for (const { kind, chunk } of neighbors) add(kind, chunk, null);
  return { items, ids: [...seen] };
}

export function createRagService(
  db: DB,
  provider: RagProvider,
  fetcher?: typeof fetch,
): QueryableRagService {
  const retrieve =
    (
      purpose: "retrieve" | "query",
      signal?: AbortSignal,
    ): RagService["retrieve"] =>
    async (actor, input, scope, execution) => {
      signal?.throwIfAborted();
      const { hits, checkCurrent } = await provider.search(
        actor,
        input,
        scope,
        signal,
        execution,
      );
      signal?.throwIfAborted();
      const verify = () =>
        readSnapshot(db, (tx) => verifiedChunks(tx, actor, hits, scope));
      let verified = await verify();
      let ordered = hits;
      const { rerank_model_id } = await db
        .selectFrom("search_settings")
        .select("rerank_model_id")
        .where("id", "=", "system")
        .executeTakeFirstOrThrow();
      const modelId =
        (await hubBindings(db, ["rerank"])).rerank?.modelId ?? rerank_model_id;
      if (modelId && hits.length > 1) {
        // Exclude neighbors from ranking. Enforce the same host evidence budget
        // and file-copy policy before sharing anything with the selected model.
        const { items: candidates, ids } = select(
          { ...input, limit: 20, includeNeighbors: false },
          hits,
          verified,
        );
        if (candidates.length > 1) {
          await checkCurrent();
          await execution?.beforeSharing(candidates);
          const { order, status } = await rerankPassages(
            db,
            {
              userId: actor.id,
              jobId: execution?.jobId,
              modelId,
              query: input.query,
              purpose,
              documents: candidates.map((item) => item.text),
              signal,
              attribution: execution?.attribution
                ? { ...execution.attribution, slot: "rerank" }
                : undefined,
            },
            fetcher,
          );
          if (status === "ranked") {
            // select preserves insertion order. Only IDs, never model output,
            // identify entries in the original set of authorized candidates.
            const priority = new Map(
              order.map((index, pos) => [ids[index]!, pos] as const),
            );
            const rank = (hit: Candidate) =>
              priority.get(hit.id) ?? order.length;
            ordered = [...hits].sort((a, b) => rank(a) - rank(b));
          }
          // Permissions and source text may change while the provider is running.
          verified = await verify();
        }
      }
      signal?.throwIfAborted();
      const { items } = select(input, ordered, verified);
      await checkCurrent();
      return { items };
    };
  const service: QueryableRagService = {
    retrieve: retrieve("retrieve"),
    query(actor, question, signal, attribution) {
      return answerQuestion(
        db,
        actor,
        question,
        signal,
        { retrieve: retrieve("query", signal), resolve: service.resolve },
        fetcher,
        attribution,
      );
    },
    async resolve(actor, { sourceKind, sourceId, anchor }, scope) {
      return readSnapshot(db, async (tx) => {
        await activeActor(tx, actor);
        const chunks = (
          await visible(tx, actor, sourceKind, [sourceId], scope)
        ).get(sourceId);
        if (!chunks) fail(404, "引用来源不可用");
        // Only re-anchor an ordinal moved by edits if exactly one match remains.
        const matches = chunks.filter(
          (chunk) =>
            chunk.heading === anchor.heading &&
            chunk.hash === anchor.content_hash,
        );
        if (matches.length === 1) {
          const hit = evidence(sourceKind, matches[0]!, null);
          if (hit.anchor.fingerprint === anchor.fingerprint) return hit;
        }
        fail(409, "引用内容已更新或失效", { code: "rag_reference_stale" });
      });
    },
  };
  return service;
}
