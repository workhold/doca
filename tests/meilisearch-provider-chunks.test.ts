import { createChunkMeili } from "./fixtures/chunk-meili.js";
import { describe, expect, it, vi } from "vitest";
import { createSearchHost } from "@smartdoca/search-host";
import {
  MeilisearchSearchProvider,
  SearchRequestError,
} from "@server/services/search/meilisearch-provider.js";

const config = { endpoint: "http://localhost:7700", index_name: "doca" };
const descriptor = {
  pluginId: "doca.documents",
  sourceId: "chunks",
  schemaVersion: 1,
  renderer: { kind: "chunk" },
};
function setup(version = "1.16.0") {
  const fixture = createChunkMeili({ version });
  const { indexes, settings } = fixture;
  const request = vi.fn(
    async (
      _c: typeof config,
      path: string,
      method = "GET",
      body?: any,
    ): Promise<any> => {
      const response = await fixture.fetch(new URL(path, config.endpoint), {
        method,
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new SearchRequestError(response.status);
      return response.json();
    },
  );
  const waitTask = vi.fn(
    async (_c: typeof config, task: { taskUid: number }) => {
      expect(task.taskUid).toBeGreaterThan(0);
    },
  );
  const connection = { ...config };
  const provider = new MeilisearchSearchProvider({
    config: async () => ({ ...connection }),
    request,
    waitTask,
    dimensions: async () => 3,
  });
  const host = createSearchHost(provider);
  host.registry.register({
    descriptor,
    authorize: ({ candidateIds }) => candidateIds,
    hydrate: ({ ids }) => new Map(ids.map((id) => [id, id])),
    projections: () => [
      {
        id: "chunk",
        text: "text",
        metadata: {
          source_id: 'a"b',
          source_kind: "document",
          acl_hash: "before",
          content_hash: "same",
          parent_key: "doc:a",
          _vectors: { default: { embeddings: [[1, 0, 0]], regenerate: false } },
        },
      },
    ],
  });
  const alias = host.indexNames(descriptor).alias;
  provider.bindAlias(alias, descriptor);
  return {
    provider,
    alias,
    request,
    host,
    waitTask,
    indexes,
    settings,
    connection,
  };
}
describe("Meilisearch chunk provider", () => {
  it("rejects unsupported engines before creating a scratch index", async () => {
    const { provider, request } = setup("1.9.9");
    await expect(provider.probe(config)).rejects.toThrow(/1\.10/);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("shares successful probes and removes the temporary index on failure", async () => {
    const { provider, request, indexes } = setup();
    const original = request.getMockImplementation()!;
    request.mockImplementation(async (...args) => {
      if (args[1].endsWith("/similar")) throw new SearchRequestError(404);
      return original(...args);
    });
    await expect(provider.probe(config)).rejects.toThrow();
    expect(indexes.size).toBe(0);
    request.mockImplementation(original);
    const [a, b] = await Promise.all([
      provider.probe(config),
      provider.probe(config),
    ]);
    expect(a.version).toBe("1.16.0");
    expect(b).toEqual(a);
    await provider.probe(config);
    expect(request.mock.calls.filter(([, p]) => p === "/version")).toHaveLength(
      2,
    );
    expect(indexes.size).toBe(0);
  });
  it("refuses providers ignoring per-query distinct and cleans up their probes", async () => {
    const { provider, request, indexes } = setup();
    const original = request.getMockImplementation()!;
    request.mockImplementation(async (...args) => {
      if (args[1].endsWith("/search")) delete args[3].distinct;
      return original(...args);
    });
    await expect(provider.probe(config)).rejects.toThrow();
    expect(indexes.size).toBe(0);
  });
  it("publishes a separate alias, applies ACL-only partial updates and forwards hybrid queries", async () => {
    const { provider, host, request, alias, indexes, settings } = setup();
    const { indexName } = await host.rebuild({
      source: descriptor,
      context: null,
      retainPrevious: true,
    });
    expect(indexName).toBe(alias);
    const name = "doca__" + alias;
    expect([...indexes.keys()]).toEqual([name]);
    expect([...settings.values()]).toContainEqual(
      expect.objectContaining({
        embedders: { default: { source: "userProvided", dimensions: 3 } },
        filterableAttributes: expect.arrayContaining([
          "source_kind",
          "source_id",
          "reader_ids",
          "format",
          "parent_key",
          "library_id",
          "owner_id",
          "updated_at_ts",
          "acl_hash",
        ]),
        pagination: { maxTotalHits: 10000 },
      }),
    );
    const input = {
      id: "chunk",
      text: "text",
      metadata: {
        acl_hash: "after",
        reader_ids: ["member"],
        content_hash: "same",
      },
    };
    await host.upsertProjections({ source: descriptor, projections: [input] });
    expect(indexes.get(name)?.get("chunk")).toMatchObject({
      _vectors: { default: { embeddings: [[1, 0, 0]], regenerate: false } },
      reader_ids: ["member"],
      acl_hash: "after",
    });
    expect(await provider.sourceChunks(alias, "document", 'a"b')).toMatchObject(
      [{ id: "chunk", acl_hash: "after", content_hash: "same" }],
    );
    expect(request.mock.calls.at(-1)?.[3]).toMatchObject({
      filter: [
        'source_kind = "document"',
        "source_id = " + JSON.stringify('a"b'),
      ],
      fields: expect.arrayContaining([
        "id",
        "source_id",
        "acl_hash",
        "vector_fingerprint",
      ]),
    });
    await provider.listDocuments(alias, 0, 10);
    expect(request.mock.calls.at(-1)?.[1]).toContain("acl_hash");
    const options = {
      query: "topic",
      distinct: "parent_key",
      filter: ['reader_ids IN ["member"]'],
      vector: [1, 0, 0],
      offset: 0,
      limit: 10,
      rankingScoreThreshold: 0.3,
    };
    expect(await provider.queryIndex(alias, options)).toEqual([
      { id: "chunk", score: 0.9 },
    ]);
    expect(request.mock.calls.at(-1)?.[3]).toMatchObject({
      q: "topic",
      filter: options.filter,
      distinct: options.distinct,
      vector: options.vector,
      offset: 0,
      limit: 10,
      hybrid: { embedder: "default", semanticRatio: 0.8 },
      rankingScoreThreshold: 0.3,
      attributesToRetrieve: ["id"],
    });
    expect(
      await provider.queryIndex(alias, { ...options, offset: 100 }),
    ).toEqual([]);
    expect(request.mock.calls.at(-1)?.[3]).toMatchObject({ offset: 100 });
    expect(
      request.mock.calls.some(([, p]) => p.endsWith("/settings/embedders")),
    ).toBe(false);
    await expect(
      provider.sourceChunks("unknown", "document", "a"),
    ).rejects.toThrow();
  });

  it("preserves prior data until publication and rejects stale rebuilds", async () => {
    const { host, indexes, alias, request } = setup();
    const source = { source: descriptor, context: null, retainPrevious: true };
    await host.rebuild(source);
    const old = indexes.get("doca__" + alias);
    const beforeSwap = vi.fn(async () => {
      expect(indexes.size).toBe(2);
      expect(indexes.get("doca__" + alias)).toBe(old);
      throw new Error("lost lease");
    });
    await expect(host.rebuild({ ...source, beforeSwap })).rejects.toThrow(
      /lost lease/,
    );
    expect(indexes.size).toBe(1);
    expect(beforeSwap).toHaveBeenCalledOnce();
    const result = await host.rebuild(source);
    expect(indexes.get("doca__" + result.previousIndex)).toBe(old);
    expect(indexes.get("doca__" + alias)).not.toBe(old);
    const original = request.getMockImplementation()!;
    request.mockImplementation(async (...args) => {
      const response = await original(...args);
      if (args[1] === "/swap-indexes")
        throw new Error("lost swap acknowledgement");
      return response;
    });
    const previous = indexes.get("doca__" + alias);
    await expect(host.rebuild(source)).rejects.toThrow(/acknowledgement/);
    expect([...indexes.values()]).toContain(previous);
  });
  it("distinguishes empty from incomplete or out-of-scope manifests", async () => {
    const { host, provider, alias, request } = setup();
    await host.rebuild({ source: descriptor, context: null });
    expect(await provider.sourceChunks(alias, "document", "absent")).toEqual(
      [],
    );
    request.mockResolvedValueOnce({ results: [], total: 10 });
    await expect(
      provider.sourceChunks(alias, "document", "absent"),
    ).rejects.toThrow();
    request.mockResolvedValueOnce({
      results: [{ id: "unexpected", source_kind: "file", source_id: "absent" }],
      total: 1,
    });
    await expect(
      provider.sourceChunks(alias, "document", "absent"),
    ).rejects.toThrow();
  });

  it("pins staged writes and cleanup to the original target when another replica changes the connection", async () => {
    const { provider, alias, request, connection, indexes } = setup();
    await provider.createIndex("staging", descriptor);
    connection.index_name = "other";
    indexes.set("other__staging", new Map());
    request.mockClear();
    await expect(
      provider.upsertProjections("staging", [{ id: "a", text: "private" }]),
    ).rejects.toThrow(/target/);
    await expect(provider.deleteProjections("staging", ["a"])).rejects.toThrow(
      /target/,
    );
    await expect(provider.swapAlias(alias, "staging")).rejects.toThrow(
      /target/,
    );
    expect(request).not.toHaveBeenCalled();
    await provider.deleteIndex("staging");
    expect(request.mock.calls.at(-1)?.[0]).toEqual(config);
    expect([...indexes.keys()]).toEqual(["other__staging"]);
  });

  it("does not treat a missing chunk alias or a truncated inventory as a valid empty page", async () => {
    const { provider, alias, request } = setup();
    await expect(provider.listDocuments(alias, 0, 100)).rejects.toMatchObject({
      status: 404,
    });
    request.mockResolvedValue({ results: [], total: 2 });
    await expect(provider.listDocuments(alias, 0, 100)).rejects.toThrow();
  });
});
