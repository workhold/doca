import { randomUUID } from "node:crypto";
import {
  searchSourceKey,
  type SearchAliasSwap,
  type SearchIndexMetadata,
  type SearchProjection,
  type SearchProvider,
  type SearchProviderHit,
  type SearchProviderQuery,
  type SearchSourceDescriptor,
  type SearchTombstone,
} from "@smartdoca/search-host";
import {
  embeddingInventory,
  embeddingSwapState,
  type EmbeddingReceipt,
} from "./meilisearch-embedding.js";

export class EmbeddingSwapNotSent extends Error {}
interface EmbeddingStage {
  dimensions: number;
  onTask: (uid: number) => Promise<void>;
}

export interface MeilisearchConnection {
  readonly endpoint: string;
  readonly index_name: string;
}

export class SearchRequestError extends Error {
  constructor(
    readonly status: number,
    readonly detail = "",
  ) {
    super(
      detail
        ? `Meilisearch 请求失败（${status}）：${detail}`
        : `Meilisearch 请求失败（${status}）`,
    );
    this.name = "SearchRequestError";
  }
}

export interface MeilisearchSearchProviderOptions<
  TConnection extends MeilisearchConnection,
> {
  readonly config: () => Promise<TConnection>;
  readonly request: (
    config: TConnection,
    path: string,
    method?: string,
    body?: unknown,
    timeoutMs?: number,
  ) => Promise<any>;
  readonly waitTask: (config: TConnection, task: any) => Promise<void>;
  readonly dimensions?: () => Promise<number | undefined>;
  readonly vectorSpace?: () => Promise<string | undefined>;
}

export interface MeilisearchChunk {
  readonly id: string;
  readonly content_hash?: string;
  readonly acl_hash?: string;
  readonly vector_fingerprint?: string | null;
  readonly space_id?: string | null;
  readonly parent_key?: string;
  readonly source_kind?: string;
  readonly source_id?: string;
  readonly title?: string;
  readonly heading?: string;
  readonly anchor?: string;
  readonly format?: string;
  readonly library_id?: string | null;
  readonly owner_id?: string;
  readonly updated_at_ts?: number;
}

const chunkFields = [
  "id",
  "source_kind",
  "source_id",
  "content_hash",
  "acl_hash",
  "vector_fingerprint",
  "space_id",
  "parent_key",
  "title",
  "heading",
  "anchor",
  "format",
  "library_id",
  "owner_id",
  "updated_at_ts",
] satisfies (keyof MeilisearchChunk)[];

function isChunkSource(descriptor?: SearchSourceDescriptor): boolean {
  return (
    descriptor?.pluginId === "doca.documents" &&
    descriptor.sourceId === "chunks"
  );
}

function encoded(value: string): string {
  return encodeURIComponent(value);
}

function copyDescriptor(
  descriptor: SearchSourceDescriptor,
): SearchSourceDescriptor {
  return {
    pluginId: descriptor.pluginId,
    sourceId: descriptor.sourceId,
    schemaVersion: descriptor.schemaVersion,
    renderer: { ...descriptor.renderer },
  };
}

/**
 * Meilisearch has atomic index swaps but no aliases. Stable active indexes
 * emulate aliases while versioned indexes retain the previous contents after
 * a swap. Chunks always have a separate physical alias, leaving the old
 * document index and its remote embedding configuration untouched.
 */
export class MeilisearchSearchProvider<
  TConnection extends MeilisearchConnection,
> implements SearchProvider {
  readonly #options: MeilisearchSearchProviderOptions<TConnection>;
  readonly #aliasDescriptors = new Map<string, SearchSourceDescriptor>();
  readonly #metadata = new Map<string, SearchSourceDescriptor>();
  // A configuration change on another replica must never redirect a staged
  // write, swap or cleanup to a different Meilisearch installation.
  readonly #chunkVersions = new Map<string, TConnection>();
  readonly #embeddingStages = new Map<string, EmbeddingStage>();
  readonly #configuredSources = new Set<string>();
  readonly #physicalOverrides = new Map<string, string>();
  readonly #initializedConfiguredTargets = new Set<string>();
  readonly #tombstones = new Map<string, Map<string, SearchTombstone>>();
  #probe?: {
    target: string;
    expiresAt: number;
    promise: Promise<{ version: string }>;
  };

  constructor(options: MeilisearchSearchProviderOptions<TConnection>) {
    this.#options = options;
  }

  stageEmbedding(name: string, stage: EmbeddingStage) {
    if (this.#embeddingStages.has(name) || this.#aliasDescriptors.has(name))
      throw new Error("Invalid embedding stage");
    this.#embeddingStages.set(name, stage);
    return () => {
      if (this.#embeddingStages.get(name) === stage)
        this.#embeddingStages.delete(name);
    };
  }

  async physicalName(name: string) {
    return this.#physical(await this.#options.config(), name);
  }

  async #inventory(
    name: string,
    verify?: Parameters<typeof embeddingInventory>[1],
  ) {
    const config = await this.#options.config();
    const path = "/indexes/" + encoded(this.#physical(config, name));
    return embeddingInventory(
      (suffix, method, body) =>
        this.#options.request(config, path + suffix, method, body),
      verify,
    );
  }

  embeddingSnapshot(name: string) {
    return this.#inventory(name);
  }

  async embeddingInventory(name: string) {
    return (await this.embeddingSnapshot(name)).records;
  }

  async verifyEmbedding(
    name: string,
    dimensions: number,
    expected: ReadonlyMap<string, EmbeddingReceipt>,
    space: string,
  ) {
    await this.#inventory(name, { dimensions, expected, space });
  }

  async embeddingSwapState(alias: string, staging: string, uid: number | null) {
    const config = await this.#options.config();
    return embeddingSwapState(
      (path) => this.#options.request(config, path),
      this.#physical(config, alias),
      this.#physical(config, staging),
      uid,
    );
  }

  bindAlias(
    alias: string,
    descriptor: SearchSourceDescriptor,
    options: { useConfiguredIndex?: boolean } = {},
  ): void {
    this.#aliasDescriptors.set(alias, copyDescriptor(descriptor));
    if (options.useConfiguredIndex && !isChunkSource(descriptor))
      this.#configuredSources.add(searchSourceKey(descriptor));
  }

  /** Never run at construction or on the query path. Coalesce management checks. */
  async probe(config: TConnection): Promise<{ version: string }> {
    const target = this.#target(config);
    if (this.#probe?.target === target && this.#probe.expiresAt > Date.now())
      return this.#probe.promise;
    const current = {
      target,
      expiresAt: Infinity,
      promise: this.#checkCapabilities(config),
    };
    this.#probe = current;
    try {
      const result = await current.promise;
      current.expiresAt = Date.now() + 300_000;
      return result;
    } catch (error) {
      if (this.#probe === current) this.#probe = undefined;
      throw error;
    }
  }

  async #checkCapabilities(config: TConnection): Promise<{ version: string }> {
    const version = (await this.#options.request(config, "/version"))
      ?.pkgVersion;
    const parsed =
      typeof version === "string" &&
      /^(\d+)\.(\d+)\.\d+(?:[-+].*)?$/.exec(version);
    if (
      !parsed ||
      Number(parsed[1]) < 1 ||
      (Number(parsed[1]) === 1 && Number(parsed[2]) < 10)
    )
      throw new SearchRequestError(400, "需要 Meilisearch 1.10 或更高版本");
    const uid = config.index_name + "__probe_" + randomUUID();
    const path = "/indexes/" + encoded(uid);
    const task = async (suffix: string, method: string, body?: unknown) => {
      await this.#options.waitTask(
        config,
        await this.#options.request(config, suffix, method, body),
      );
    };
    await task("/indexes", "POST", { uid, primaryKey: "id" });
    try {
      await task(path + "/settings", "PATCH", {
        filterableAttributes: ["parent_key"],
        embedders: { default: { source: "userProvided", dimensions: 2 } },
      });
      // The query has no lexical match. The first two vectors share a
      // parent, so only a working hybrid+distinct search yields both groups.
      await task(
        path + "/documents?primaryKey=id",
        "PUT",
        [
          [1, 0],
          [0.8, 0.2],
          [0.2, 0.8],
        ].map((vector, i) => ({
          id: String(i),
          parent_key: i === 2 ? "b" : "a",
          text: "probe",
          _vectors: { default: { embeddings: [vector], regenerate: false } },
        })),
      );
      const result = await this.#options.request(
        config,
        path + "/search",
        "POST",
        {
          q: "unmatched",
          vector: [1, 0],
          hybrid: { embedder: "default", semanticRatio: 0.8 },
          distinct: "parent_key",
          attributesToRetrieve: ["id"],
          limit: 3,
        },
      );
      const hits = result?.hits;
      if (
        !Array.isArray(hits) ||
        hits.length !== 2 ||
        !hits.some((hit) => hit?.id === "2") ||
        !hits.some((hit) => hit?.id === "0" || hit?.id === "1")
      )
        throw new SearchRequestError(
          400,
          "Meilisearch 不支持分块混合检索和去重",
        );
      const related = await this.#options.request(
        config,
        path + "/similar",
        "POST",
        {
          id: "0",
          embedder: "default",
          attributesToRetrieve: ["id"],
          limit: 1,
        },
      );
      if (!["1", "2"].includes(related?.hits?.[0]?.id))
        throw new SearchRequestError(400, "Meilisearch 不支持相似分块检索");
      return { version };
    } finally {
      await task(path, "DELETE");
    }
  }

  async createIndex(
    name: string,
    descriptor: SearchSourceDescriptor,
  ): Promise<void> {
    const config = await this.#options.config();
    if (isChunkSource(descriptor)) {
      if (this.#chunkVersions.has(name))
        throw new Error("Chunk staging index already exists");
      await this.probe(config);
    }
    const target = this.#target(config);
    const sourceKey = searchSourceKey(descriptor);
    let physical = this.#physical(config, name);
    if (
      this.#configuredSources.has(sourceKey) &&
      !this.#initializedConfiguredTargets.has(target)
    ) {
      // Bootstrap may populate a new configured index directly. An existing
      // active index must survive a failed rebuild: write a separate version
      // and publish it through the atomic swap only after all tasks succeed.
      if (!(await this.#exists(config, config.index_name))) {
        physical = config.index_name;
        this.#physicalOverrides.set(this.#logicalKey(config, name), physical);
      }
      this.#initializedConfiguredTargets.add(target);
    }
    const exists = await this.#exists(config, physical);
    if (exists && isChunkSource(descriptor))
      throw new Error("Chunk staging index already exists");
    if (!exists) {
      await this.#options.waitTask(
        config,
        await this.#options.request(config, "/indexes", "POST", {
          uid: physical,
          primaryKey: "id",
        }),
      );
    }
    try {
      await this.#configureIndex(
        config,
        physical,
        descriptor,
        this.#embeddingStages.get(name)?.dimensions,
      );
    } catch (error) {
      // createIndex has not returned, so the host cannot clean up this staging index.
      if (!exists && isChunkSource(descriptor))
        await this.#options.waitTask(
          config,
          await this.#options.request(
            config,
            "/indexes/" + encoded(physical),
            "DELETE",
          ),
        );
      throw error;
    }
    if (isChunkSource(descriptor)) this.#chunkVersions.set(name, { ...config });
    this.#metadata.set(
      this.#logicalKey(config, name),
      copyDescriptor(descriptor),
    );
  }

  async deleteIndex(name: string): Promise<void> {
    const config =
      this.#chunkVersions.get(name) ?? (await this.#options.config());
    const physical = this.#physical(config, name);
    try {
      await this.#options.waitTask(
        config,
        await this.#options.request(
          config,
          `/indexes/${encoded(physical)}`,
          "DELETE",
        ),
      );
    } catch (error) {
      // DELETE can return a task even for an already missing index. A failed
      // poll is safe to ignore only when this same target is confirmed absent.
      if (await this.#exists(config, physical)) throw error;
    }
    this.#chunkVersions.delete(name);
    this.#metadata.delete(this.#logicalKey(config, name));
    this.#physicalOverrides.delete(this.#logicalKey(config, name));
  }

  async inspectIndex(name: string): Promise<SearchIndexMetadata | undefined> {
    const config = await this.#options.config();
    const physical = this.#physical(config, name);
    if (!(await this.#exists(config, physical))) return undefined;
    const descriptor =
      this.#metadata.get(this.#logicalKey(config, name)) ??
      this.#aliasDescriptors.get(name);
    if (!descriptor) return undefined;
    return {
      name,
      descriptor: copyDescriptor(descriptor),
      createdAt: new Date(0).toISOString(),
    };
  }

  async resolveAlias(alias: string): Promise<string | undefined> {
    const config = await this.#options.config();
    const physical = this.#physical(config, alias);
    if (!(await this.#exists(config, physical))) return undefined;
    const descriptor = this.#aliasDescriptors.get(alias);
    if (descriptor && this.#configuredSources.has(searchSourceKey(descriptor)))
      this.#initializedConfiguredTargets.add(this.#target(config));
    return alias;
  }

  async swapAlias(alias: string, indexName: string): Promise<SearchAliasSwap> {
    const config = await this.#options.config();
    const indexPhysical = this.#physical(config, indexName);
    const aliasPhysical = this.#physical(config, alias);
    const targetDescriptor = this.#metadata.get(
      this.#logicalKey(config, indexName),
    );
    const stage = this.#embeddingStages.get(indexName);
    if (
      stage &&
      (!isChunkSource(targetDescriptor) || aliasPhysical === indexPhysical)
    )
      throw new EmbeddingSwapNotSent("Invalid embedding swap target");
    if (aliasPhysical === indexPhysical) {
      if (targetDescriptor)
        this.#metadata.set(
          this.#logicalKey(config, alias),
          copyDescriptor(targetDescriptor),
        );
      return { activeIndex: alias };
    }

    const aliasExists = await this.#exists(config, aliasPhysical);
    if (!aliasExists) {
      if (stage)
        throw new EmbeddingSwapNotSent("Missing active embedding index");
      await this.#options.waitTask(
        config,
        await this.#options.request(config, "/indexes", "POST", {
          uid: aliasPhysical,
          primaryKey: "id",
        }),
      );
      // Meilisearch swaps settings together with documents. The placeholder
      // does not need the staged chunk embedder or a second model lookup.
      if (!isChunkSource(targetDescriptor))
        await this.#configureIndex(config, aliasPhysical, targetDescriptor);
    }
    const task = await this.#options.request(config, "/swap-indexes", "POST", [
      { indexes: [aliasPhysical, indexPhysical] },
    ]);
    if (stage) {
      if (!Number.isSafeInteger(task?.taskUid) || task.taskUid < 0)
        throw new Error("Invalid embedding swap acknowledgement");
      await stage.onTask(task.taskUid);
    }
    await this.#options.waitTask(config, task);

    const previousDescriptor =
      this.#metadata.get(this.#logicalKey(config, alias)) ??
      this.#aliasDescriptors.get(alias);
    if (targetDescriptor)
      this.#metadata.set(
        this.#logicalKey(config, alias),
        copyDescriptor(targetDescriptor),
      );
    if (previousDescriptor)
      this.#metadata.set(
        this.#logicalKey(config, indexName),
        copyDescriptor(previousDescriptor),
      );

    if (!aliasExists) {
      await this.deleteIndex(indexName);
      return { activeIndex: alias };
    }
    return { activeIndex: alias, previousIndex: indexName };
  }

  async upsertProjections(
    indexName: string,
    projections: readonly SearchProjection[],
  ): Promise<void> {
    if (!projections.length) return;
    const config = await this.#options.config();
    const physical = this.#physical(config, indexName);
    if (this.#chunks(config, indexName)) {
      // A matching content hash does not mean the ACL is unchanged. PUT
      // preserves existing vectors when the host sends only metadata.
      await this.#options.waitTask(
        config,
        await this.#options.request(
          config,
          `/indexes/${encoded(physical)}/documents?primaryKey=id`,
          "PUT",
          projections.map(({ metadata, id, text }) => ({
            ...metadata,
            id,
            text,
          })),
        ),
      );
      return;
    }
    const changed: SearchProjection[] = [];
    // Compare lightweight fingerprints concurrently, with a fixed bound so a
    // large rebuild does not create one request per document at once. Preserve
    // source order and finish the whole batch before propagating a read failure.
    for (let offset = 0; offset < projections.length; offset += 8) {
      const batch = projections.slice(offset, offset + 8);
      const results = await Promise.allSettled(
        batch.map(async (projection) => {
          const contentHash = projection.metadata?.content_hash;
          if (typeof contentHash !== "string") return true;
          try {
            const indexed = await this.#options.request(
              config,
              `/indexes/${encoded(physical)}/documents/${encoded(projection.id)}?fields=id,content_hash`,
            );
            return indexed?.content_hash !== contentHash;
          } catch (error) {
            if (this.#notFound(error)) return true;
            throw error;
          }
        }),
      );
      for (const [index, result] of results.entries()) {
        if (result.status === "rejected") throw result.reason;
        if (result.value) changed.push(batch[index]!);
      }
    }
    if (!changed.length) return;
    await this.#options.waitTask(
      config,
      await this.#options.request(
        config,
        `/indexes/${encoded(physical)}/documents?primaryKey=id`,
        "POST",
        changed.map((projection) => ({
          ...(projection.metadata ?? {}),
          id: projection.id,
          text: projection.text,
        })),
      ),
    );
  }

  async deleteProjections(
    indexName: string,
    documentIds: readonly string[],
  ): Promise<void> {
    if (!documentIds.length) return;
    const config = await this.#options.config();
    const physical = this.#physical(config, indexName);
    if (this.#chunks(config, indexName)) {
      await this.#options.waitTask(
        config,
        await this.#options.request(
          config,
          `/indexes/${encoded(physical)}/documents/delete-batch`,
          "POST",
          documentIds,
        ),
      );
      return;
    }
    for (const id of documentIds) {
      try {
        await this.#options.waitTask(
          config,
          await this.#options.request(
            config,
            `/indexes/${encoded(physical)}/documents/${encoded(id)}`,
            "DELETE",
          ),
        );
      } catch (error) {
        if (!this.#notFound(error)) throw error;
      }
    }
  }

  async queryIndex(
    indexName: string,
    request: SearchProviderQuery,
  ): Promise<readonly SearchProviderHit[]> {
    const config = await this.#options.config();
    const physical = this.#physical(config, indexName);
    const { vector, distinct, offset } = request;
    if (vector && (!vector.length || !vector.every(Number.isFinite)))
      throw new TypeError("Invalid search query vector");
    const candidates = request.candidateIds
      ? [...new Set(request.candidateIds)]
      : undefined;
    if (candidates && !candidates.length) return [];
    const ids = candidates ? `id IN ${JSON.stringify(candidates)}` : undefined;
    const space =
      vector && this.#chunks(config, indexName)
        ? await this.#options.vectorSpace?.()
        : undefined;
    const filters = [...(request.filter ?? [])];
    if (space?.startsWith("v3:"))
      filters.push("space_id = " + JSON.stringify(space));
    const filter = filters.length ? [...filters, ...(ids ? [ids] : [])] : ids;
    const data = await this.#options.request(
      config,
      `/indexes/${encoded(physical)}/search`,
      "POST",
      {
        q: request.query,
        limit: request.limit ?? candidates?.length ?? 100,
        attributesToRetrieve: ["id"],
        ...(offset === undefined ? {} : { offset }),
        ...(filter ? { filter } : {}),
        ...(distinct ? { distinct } : {}),
        ...(vector || this.#chunks(config, indexName)
          ? { showRankingScore: true }
          : {}),
        ...(vector
          ? {
              vector,
              hybrid: { embedder: "default", semanticRatio: 0.8 },
              ...(request.rankingScoreThreshold === undefined
                ? {}
                : { rankingScoreThreshold: request.rankingScoreThreshold }),
            }
          : {}),
      },
    );
    if (!Array.isArray(data.hits))
      throw new Error("Meilisearch returned invalid search hits");
    return data.hits.flatMap((hit: any, index: number) => {
      if (typeof hit?.id !== "string") return [];
      const score =
        typeof hit._rankingScore === "number" &&
        Number.isFinite(hit._rankingScore)
          ? hit._rankingScore
          : request.overfetch
            ? 1 / (1 + (offset ?? 0) + index)
            : data.hits.length - index;
      if (
        vector &&
        request.rankingScoreThreshold !== undefined &&
        score < request.rankingScoreThreshold
      )
        return [];
      return [{ id: hit.id, score }];
    });
  }

  async putTombstones(tombstones: readonly SearchTombstone[]): Promise<void> {
    for (const tombstone of tombstones) {
      let source = this.#tombstones.get(tombstone.sourceKey);
      if (!source) {
        source = new Map();
        this.#tombstones.set(tombstone.sourceKey, source);
      }
      source.set(tombstone.documentId, { ...tombstone });
    }
  }

  async deleteTombstones(
    sourceKey: string,
    documentIds: readonly string[],
  ): Promise<void> {
    const source = this.#tombstones.get(sourceKey);
    if (!source) return;
    for (const id of documentIds) source.delete(id);
    if (!source.size) this.#tombstones.delete(sourceKey);
  }

  async listTombstones(sourceKey: string): Promise<readonly SearchTombstone[]> {
    return [...(this.#tombstones.get(sourceKey)?.values() ?? [])].map(
      (value) => ({ ...value }),
    );
  }

  async chunkRevision(alias: string): Promise<string> {
    const config = await this.#options.config();
    const physical = this.#physical(config, alias);
    const info = await this.#options.request(
      config,
      `/indexes/${encoded(physical)}`,
    );
    if (typeof info?.updatedAt !== "string" || !info.updatedAt)
      throw new Error("Missing Meilisearch index revision");
    return info.updatedAt;
  }

  async similarChunks(
    alias: string,
    id: string,
    filter: string[],
    offset: number,
    limit: number,
  ): Promise<SearchProviderHit[]> {
    const config = await this.#options.config();
    const physical = this.#physical(config, alias);
    const data = await this.#options.request(
      config,
      `/indexes/${encoded(physical)}/similar`,
      "POST",
      {
        id,
        embedder: "default",
        filter,
        attributesToRetrieve: ["id"],
        showRankingScore: true,
        offset,
        limit,
      },
    );
    if (!Array.isArray(data?.hits) || data.hits.length > limit)
      throw new Error("Invalid Meilisearch similar results");
    return data.hits.map((hit: any): SearchProviderHit => {
      if (typeof hit?.id !== "string" || !Number.isFinite(hit._rankingScore))
        throw new Error("Invalid Meilisearch similarity score");
      return { id: hit.id, score: hit._rankingScore };
    });
  }

  /** Search only exposes IDs. Read hashes for the authorized shortlist,
   * without changing displayed attributes or fetching indexed text. */
  async chunkHashes(
    alias: string,
    ids: string[],
  ): Promise<Map<string, string>> {
    const versions = await this.chunkVersions(alias, ids);
    return new Map([...versions].map(([id, { hash }]) => [id, hash]));
  }

  async chunkVersions(alias: string, ids: string[]) {
    const config = await this.#options.config();
    const physical = this.#physical(config, alias);
    const versions = new Map<
      string,
      { hash: string; fingerprint: string | null }
    >();
    if (!ids.length) return versions;
    const page = await this.#options.request(
      config,
      `/indexes/${encoded(physical)}/documents/fetch`,
      "POST",
      {
        fields: ["id", "content_hash", "vector_fingerprint"],
        filter: [`id IN ${JSON.stringify(ids)}`],
        limit: ids.length,
      },
    );
    if (
      !Array.isArray(page?.results) ||
      page.total !== page.results.length ||
      page.total > ids.length
    )
      throw new Error("Invalid Meilisearch hash response");
    for (const row of page.results) {
      if (
        !ids.includes(row?.id) ||
        versions.has(row.id) ||
        typeof row.content_hash !== "string"
      )
        throw new Error("Invalid Meilisearch chunk identity");
      versions.set(row.id, {
        hash: row.content_hash,
        fingerprint: row.vector_fingerprint,
      });
    }
    return versions;
  }

  /** Filter on both parts of the source key. A failed or partial read must
   * never be mistaken for an empty source when reconciling stale chunks. */
  async sourceChunks(
    alias: string,
    kind: string,
    id: string,
  ): Promise<MeilisearchChunk[]> {
    const config = await this.#options.config();
    const physical = this.#physical(config, alias);
    const rows = new Map<string, MeilisearchChunk>();
    const filter = [
      `source_kind = ${JSON.stringify(kind)}`,
      `source_id = ${JSON.stringify(id)}`,
    ];
    let total: number | undefined;
    do {
      const page = await this.#options.request(
        config,
        `/indexes/${encoded(physical)}/documents/fetch`,
        "POST",
        {
          fields: chunkFields,
          filter,
          offset: rows.size,
          limit: 100,
        },
      );
      if (
        !Array.isArray(page?.results) ||
        !Number.isSafeInteger(page.total) ||
        page.total < 0 ||
        page.total > 10000 ||
        (total !== undefined && total !== page.total) ||
        (!page.results.length && page.total > rows.size)
      )
        throw new Error("Invalid or incomplete Meilisearch chunk listing");
      total = page.total;
      for (const row of page.results) {
        if (
          typeof row?.id !== "string" ||
          !row.id ||
          rows.has(row.id) ||
          row.source_kind !== kind ||
          row.source_id !== id
        )
          throw new Error("Unexpected Meilisearch chunk in listing");
        rows.set(row.id, row);
      }
      if (rows.size > page.total)
        throw new Error("Invalid Meilisearch chunk count");
    } while (rows.size !== total);
    return [...rows.values()];
  }

  async listDocuments(
    indexName: string,
    offset: number,
    limit: number,
  ): Promise<unknown> {
    const config = await this.#options.config();
    const physical = this.#physical(config, indexName);
    const chunks = this.#chunks(config, indexName);
    if (!chunks && !(await this.#exists(config, physical)))
      return { results: [], total: 0 };
    const fields = chunks ? chunkFields.join(",") : "id,content_hash";
    const page = await this.#options.request(
      config,
      `/indexes/${encoded(physical)}/documents?offset=${offset}&limit=${limit}&fields=${fields}`,
    );
    if (
      chunks &&
      (!Array.isArray(page?.results) ||
        !Number.isSafeInteger(page.total) ||
        page.total < 0 ||
        page.results.length !==
          Math.max(0, Math.min(limit, page.total - offset)))
    )
      throw new Error("Invalid or incomplete Meilisearch inventory page");
    return page;
  }

  #target(config: TConnection): string {
    return `${config.endpoint}\n${config.index_name}`;
  }

  #logicalKey(config: TConnection, logical: string): string {
    return `${this.#target(config)}\n${logical}`;
  }

  #physical(config: TConnection, logical: string): string {
    const version = this.#chunkVersions.get(logical);
    if (version && this.#target(config) !== this.#target(version))
      throw new Error("Chunk index target changed during rebuild");
    const override = this.#physicalOverrides.get(
      this.#logicalKey(config, logical),
    );
    if (override) return override;
    const descriptor = this.#aliasDescriptors.get(logical);
    if (descriptor && this.#configuredSources.has(searchSourceKey(descriptor)))
      return config.index_name;
    return `${config.index_name}__${logical}`;
  }

  async #exists(config: TConnection, physical: string): Promise<boolean> {
    try {
      await this.#options.request(config, `/indexes/${encoded(physical)}`);
      return true;
    } catch (error) {
      if (this.#notFound(error)) return false;
      throw error;
    }
  }

  #notFound(error: unknown): boolean {
    return error instanceof SearchRequestError && error.status === 404;
  }

  #chunks(config: TConnection, logical: string): boolean {
    return isChunkSource(
      this.#metadata.get(this.#logicalKey(config, logical)) ??
        this.#aliasDescriptors.get(logical),
    );
  }

  async #configureIndex(
    config: TConnection,
    physical: string,
    descriptor?: SearchSourceDescriptor,
    candidateDimensions?: number,
  ): Promise<void> {
    const chunks = isChunkSource(descriptor);
    const dimensions = chunks
      ? (candidateDimensions ?? (await this.#options.dimensions?.()))
      : undefined;
    if (
      dimensions !== undefined &&
      (!Number.isSafeInteger(dimensions) || dimensions < 1)
    )
      throw new TypeError("Invalid embedding dimensions");
    await this.#options.waitTask(
      config,
      await this.#options.request(
        config,
        `/indexes/${encoded(physical)}/settings`,
        "PATCH",
        {
          filterableAttributes: chunks
            ? [
                "id",
                "reader_ids",
                "source_kind",
                "source_id",
                "parent_key",
                "format",
                "library_id",
                "owner_id",
                "updated_at_ts",
                "acl_hash",
                "space_id",
              ]
            : ["id", "reader_ids"],
          searchableAttributes: ["title", "text"],
          displayedAttributes: ["id"],
          pagination: { maxTotalHits: 10000 },
          ...(dimensions
            ? { embedders: { default: { source: "userProvided", dimensions } } }
            : {}),
        },
      ),
    );
  }
}
