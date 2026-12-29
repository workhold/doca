import { createHash } from "node:crypto";
import {
  createSearchHost,
  type SearchProjection,
} from "@smartdoca/search-host";
import type { DB } from "@db/index.js";
import type { EmbeddingRebuild } from "@core/modules/ai/embedding-rebuild.js";
import {
  chunkInventoryHash,
  type SearchConfig,
} from "@core/modules/discovery/search-reconciliation.js";
import {
  allChunkProjections,
  chunkSearchSource,
  createChunkSource,
  type ChunkProjection,
} from "./chunk-source.js";
import {
  chunkVectorFingerprint,
  type createChunkEmbedder,
} from "./chunk-embedder.js";
import { chunkIndexes } from "./embedding-transition.js";
import type { EmbeddingReceipt } from "./meilisearch-embedding.js";
import type { MeilisearchSearchProvider } from "./meilisearch-provider.js";
import type { SearchQueryContext } from "./sources.js";

export type RebuildRuntime = {
  db: DB;
  provider: MeilisearchSearchProvider<SearchConfig>;
  embeddings: ReturnType<typeof createChunkEmbedder>;
  enabled: { documents: boolean; files: boolean };
  stopping: () => boolean;
};

type Records = ReadonlyMap<string, EmbeddingReceipt>;

// Only a digest and counters go in the journal. Sort the identities because a
// physical index can return documents in a different order after a swap.
function digest(rows: Records) {
  const hash = createHash("sha256");
  for (const id of [...rows.keys()].sort()) {
    const row = rows.get(id)!;
    hash.update(
      JSON.stringify([
        id,
        row.hash,
        row.fingerprint,
        row.acl,
        [...row.readers].sort(),
      ]),
    );
  }
  return hash.digest("hex");
}

export async function verifyDisplaced(
  provider: RebuildRuntime["provider"],
  op: EmbeddingRebuild,
) {
  const snapshot = JSON.parse(op.validation_json!);
  const old = await provider.embeddingSnapshot(chunkIndexes.version(op.id));
  if (
    old.dimensions !== snapshot.previousDimensions ||
    digest(old.records) !== snapshot.previousDigest
  )
    throw new Error("Unconfirmed previous embedding index");
}

export async function verifyPublished(
  provider: RebuildRuntime["provider"],
  op: EmbeddingRebuild,
) {
  const snapshot = JSON.parse(op.validation_json!);
  const rows = await provider.embeddingInventory(chunkIndexes.alias);
  if (rows.size !== snapshot.count || digest(rows) !== snapshot.digest)
    throw new Error("Unconfirmed active embedding index");
  await provider.verifyEmbedding(
    chunkIndexes.alias,
    op.dimensions,
    rows,
    op.target_fingerprint,
  );
  await verifyDisplaced(provider, op);
  return rows;
}

// A private SearchHost gives this build an independent write queue. Its
// provider has no live-host tombstones and uses the same source descriptor.
export async function stageEmbedding(
  { db, provider, embeddings, enabled }: RebuildRuntime,
  op: EmbeddingRebuild,
  leaseToken: string,
  hooks: {
    created: () => Promise<void>;
    guard: () => Promise<void>;
    drain: () => Promise<void>;
    swap: (validation: string) => Promise<void>;
    task: (uid: number) => Promise<void>;
  },
) {
  const host = createSearchHost<SearchQueryContext>(provider);
  const staging = chunkIndexes.version(op.id);
  const receipts = new Map<string, EmbeddingReceipt>();
  const metadata = new Map<string, string>();
  const inventory = (row: ChunkProjection) =>
    chunkInventoryHash({ ...row.metadata, vector_fingerprint: null });
  async function prepare(rows: ChunkProjection[]): Promise<SearchProjection[]> {
    await hooks.guard();
    const inputs = rows
      .filter((row) => receipts.get(row.id)?.hash !== row.metadata.content_hash)
      .map(({ id, text, metadata: m }) => ({
        id,
        text,
        content_hash: m.content_hash,
      }));
    const batch = inputs.length
      ? await embeddings.embedCandidate(op.id, leaseToken, inputs)
      : undefined;
    await hooks.guard();
    return rows.map((row) => {
      const m = row.metadata,
        fresh = batch?.get(row.id);
      const fingerprint = chunkVectorFingerprint(
        op.target_fingerprint,
        m.content_hash,
      );
      if (
        (fresh?.fingerprint ?? receipts.get(row.id)?.fingerprint) !==
        fingerprint
      )
        throw new Error("Candidate vector identity changed");
      receipts.set(row.id, {
        hash: m.content_hash,
        acl: m.acl_hash,
        readers: m.reader_ids,
        fingerprint,
      });
      metadata.set(row.id, inventory(row));
      return {
        ...row,
        metadata: {
          ...m,
          vector_fingerprint: fingerprint,
          space_id: op.target_fingerprint,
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
  const source = createChunkSource(db, enabled);
  source.projections = async function* () {
    // SearchHost enters this iterator only after creating our private index.
    await hooks.created();
    for await (const rows of allChunkProjections(db, enabled))
      yield await prepare(rows);
  };
  host.registry.register(source);
  const unstage = provider.stageEmbedding(staging, {
    dimensions: op.dimensions,
    onTask: hooks.task,
  });
  try {
    await host.rebuild({
      source: chunkSearchSource,
      context: { kind: "system" },
      version: op.id,
      retainPrevious: true,
      async beforeSwap() {
        await hooks.drain();
        // Re-read canonical bodies and ACLs after fencing incremental writers.
        // Reconcile removals even when another host processed their tombstones.
        const removed = new Set(receipts.keys());
        for await (const rows of allChunkProjections(db, enabled)) {
          await hooks.guard();
          const changed = rows.filter((row) => {
            removed.delete(row.id);
            return metadata.get(row.id) !== inventory(row);
          });
          if (changed.length)
            await provider.upsertProjections(staging, await prepare(changed));
        }
        const ids = [...removed];
        for (let i = 0; i < ids.length; i += 100) {
          await hooks.guard();
          await provider.deleteProjections(staging, ids.slice(i, i + 100));
        }
        for (const id of removed) receipts.delete(id);
        await provider.verifyEmbedding(
          staging,
          op.dimensions,
          receipts,
          op.target_fingerprint,
        );
        const old = await provider.embeddingSnapshot(chunkIndexes.alias);
        await hooks.swap(
          JSON.stringify({
            created: true,
            count: receipts.size,
            dimensions: op.dimensions,
            digest: digest(receipts),
            previousDimensions: old.dimensions,
            previousDigest: digest(old.records),
            fingerprints: true,
            acl: true,
            recall: receipts.size ? "verified" : "empty",
          }),
        );
      },
    });
  } finally {
    unstage();
    await host.dispose();
  }
}
