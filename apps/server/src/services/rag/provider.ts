import type { AsyncLocalStorage } from "node:async_hooks";
import type { SearchHost } from "@smartdoca/search-host";
import type { SearchConfig } from "@core/modules/discovery/search-reconciliation.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { fail } from "@core/shared/errors.js";
import { chunkSearchSource, type ChunkMatch } from "../search/chunk-source.js";
import type { SearchQueryContext } from "../search/sources.js";
import type { RagInput, RagReference, RagScope } from "./contract.js";
import type { AssistantAttributionBase } from "@core/modules/ai/usage.js";

type Kind = RagReference["sourceKind"];
export type Candidate = ChunkMatch & { id: string; kind: Kind; score: number };

export interface RagProvider {
  search(
    actor: Actor,
    input: RagInput,
    scope?: RagScope,
    signal?: AbortSignal,
    execution?: { attribution?: AssistantAttributionBase },
  ): Promise<{
    hits: Candidate[];
    checkCurrent(): Promise<void>;
  }>;
}

type SearchRuntime = {
  host: SearchHost<SearchQueryContext>;
  config(): Promise<SearchConfig>;
  ready(config: SearchConfig): Promise<boolean>;
  retained?(config: SearchConfig): Promise<boolean>;
  indexRevision(): Promise<string>;
  indexedHashes(ids: string[]): Promise<Map<string, string>>;
  generation: AsyncLocalStorage<number>;
  queryVector(
    query: string,
    actor: Actor,
    signal?: AbortSignal,
    attribution?: AssistantAttributionBase,
  ): Promise<number[] | undefined>;
};

function unavailable(): never {
  fail(503, "检索索引暂未就绪，请稍后重试", { code: "rag_unavailable" });
}

export class MeilisearchRagProvider implements RagProvider {
  constructor(private readonly runtime: SearchRuntime) {}

  async search(
    actor: Actor,
    input: RagInput,
    scope?: RagScope,
    signal?: AbortSignal,
    execution?: { attribution?: AssistantAttributionBase },
  ) {
    signal?.throwIfAborted();
    const runtime = this.runtime;
    const config = await runtime.config();
    if (!(await runtime.ready(config))) unavailable();
    const kinds = (["document", "file"] as const).filter(
      (kind) =>
        (!input.sourceKind || input.sourceKind === kind) &&
        (!scope ||
          (kind === "document" ? scope.documentIds : scope.fileIds)?.length),
    );
    const query = input.query;
    const checkCurrent = async () => {
      const current = await runtime.config();
      if (
        current.generation !== config.generation ||
        current.chunk_index_version !== config.chunk_index_version ||
        !(await runtime.ready(current))
      )
        unavailable();
    };
    if (!kinds.length) return { hits: [], checkCurrent };
    const vector =
      input.mode === "keyword"
        ? undefined
        : await runtime
            .queryVector(
              query,
              actor,
              signal,
              execution?.attribution
                ? { ...execution.attribution, slot: "embedding" }
                : undefined,
            )
            .catch((error) => {
              signal?.throwIfAborted();
              if (input.mode === "ai") throw error;
              return undefined;
            });
    if (!vector && input.mode === "ai" && !(await runtime.retained?.(config)))
      unavailable();

    // Keep several candidates per final slot so repeated chunks from one
    // source do not consume the whole response before source balancing.
    const limit = Math.min(100, Math.max(40, input.limit * 5));
    const retrieve = (vector?: number[]) =>
      runtime.generation.run(config.generation, async () => {
        signal?.throwIfAborted();
        const revision = await runtime.indexRevision();
        signal?.throwIfAborted();
        const batches = await Promise.all(
          kinds.map(async (kind) => {
            const result = await runtime.host.query<ChunkMatch>({
              query,
              limit,
              sources: [chunkSearchSource],
              context: {
                kind: "chunks",
                actor,
                sourceKind: kind,
                retrievalQuery: query,
                chunkResults: true,
                scoped: { matchedIds: scope?.documentIds },
                allowedFileIds: scope?.fileIds,
                vector,
                minScore: config.ai_min_score,
                limit,
              },
            });
            if (result.failures.length) unavailable();
            return result.items.map(({ id, providerScore: score, value }) => ({
              ...value,
              kind,
              id,
              score,
            }));
          }),
        );
        const hits = batches.flat().sort((a, b) => b.score - a.score);
        // A chunk ID can be reused at the same ordinal while the index lags.
        // Never join two different index revisions across search and fetch.
        signal?.throwIfAborted();
        const hashes = await runtime.indexedHashes(hits.map((hit) => hit.id));
        if (revision !== (await runtime.indexRevision())) return null;
        return hits.filter((hit) => hashes.get(hit.id) === hit.hash);
      });
    const stable = async (vector?: number[]) =>
      (await retrieve(vector)) ?? (await retrieve(vector)) ?? unavailable();
    try {
      const hits = await stable(vector).catch((error) => {
        signal?.throwIfAborted();
        if (!vector || input.mode !== "auto") throw error;
        return stable();
      });
      return { hits, checkCurrent };
    } catch {
      signal?.throwIfAborted();
      return unavailable();
    }
  }
}
