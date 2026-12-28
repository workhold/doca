import { describe, expect, it, vi } from "vitest";
import {
  InMemorySearchProvider,
  createSearchHost,
  type SearchProviderQuery,
  type SearchSource,
} from "../packages/search-host/src/index.js";

const descriptor = {
  pluginId: "app",
  sourceId: "chunks",
  schemaVersion: 1,
  renderer: { kind: "chunk" },
};

async function setup(
  query: Partial<SearchProviderQuery>,
  behavior: Partial<SearchSource<null>> = {},
) {
  const provider = new InMemorySearchProvider();
  const host = createSearchHost<null>(provider);
  const source = {
    descriptor,
    prepareQuery: () => ({
      query: "topic",
      overfetch: true,
      limit: 2,
      ...query,
    }),
    authorize: ({ candidateIds }) => candidateIds,
    hydrate: ({ ids }) => new Map(ids.map((id) => [id, id])),
    ...behavior,
  } satisfies SearchSource<null>;
  host.registry.register(source);
  await host.upsertProjections({
    source: descriptor,
    projections: Array.from({ length: 9 }, (_, n) => ({
      id: String(n),
      text: "topic",
      metadata: { parent_key: String(Math.floor(n / 2)) },
    })),
  });
  return { host, provider, source };
}

describe("bounded SearchHost overfetch", () => {
  it("applies distinct before provider offset, checks every page and counts only hydrated values", async () => {
    const authorized: string[][] = [];
    const hydrated: string[][] = [];
    const { host, provider } = await setup(
      { distinct: "parent_key", offset: 1 },
      {
        authorize: ({ candidateIds }) => {
          authorized.push([...candidateIds]);
          return [...candidateIds.filter((id) => id !== "2"), "forged"];
        },
        hydrate: ({ ids }) => {
          hydrated.push([...ids]);
          return new Map(
            ["2", "forged", ...ids.filter((id) => id !== "4")].map((id) => [
              id,
              id,
            ]),
          );
        },
      },
    );
    const spy = vi.spyOn(provider, "queryIndex");
    const result = await host.query({
      query: "topic",
      context: null,
      offset: 1,
      limit: 1,
    });
    expect(result.failures).toEqual([]);
    expect(result.items.map((x) => x.id)).toEqual(["8"]);
    expect(result.total).toBe(2);
    expect(authorized).toEqual([
      ["2", "4"],
      ["6", "8"],
    ]);
    expect(hydrated).toEqual([["4"], ["6", "8"]]);
    expect(spy.mock.calls.map(([, q]) => q.offset)).toEqual([1, 3]);
  });

  it("continues beyond 1,500 revoked candidates, preserving filters and vectors across pages", async () => {
    const { host, provider } = await setup(
      {
        limit: 100,
        filter: ['reader_ids = "u"'],
        vector: [1, 0],
        distinct: "parent_key",
      },
      {
        authorize: ({ candidateIds }) =>
          candidateIds.filter((id) => Number(id) >= 1500),
      },
    );
    const query = vi
      .spyOn(provider, "queryIndex")
      .mockImplementation(async (_, q) => {
        expect(q.filter).toEqual(['reader_ids = "u"']);
        expect(q.vector).toEqual([1, 0]);
        expect(q.distinct).toBe("parent_key");
        return Array.from({ length: q.limit! }, (_, i) => ({
          id: String((q.offset ?? 0) + i),
          score: 2000 - (q.offset ?? 0) - i,
        }));
      });
    const result = await host.query({
      query: "topic",
      context: null,
      limit: 2,
    });
    expect(result.items.map((x) => x.id)).toEqual(["1500", "1501"]);
    expect(query).toHaveBeenCalledTimes(16);
  });

  it("deduplicates IDs even if the provider disregards offsets", async () => {
    const { host, provider, source } = await setup({});
    const authorize = vi.spyOn(source, "authorize");
    const query = vi.spyOn(provider, "queryIndex").mockResolvedValue([
      { id: "a", score: 1 },
      { id: "b", score: 0.5 },
    ]);
    const result = await host.query({
      query: "topic",
      context: null,
      limit: 10,
    });
    expect(result.items.map((x) => x.id)).toEqual(["a", "b"]);
    expect(query).toHaveBeenCalledTimes(2);
    expect(authorize).toHaveBeenCalledTimes(1);
  });

  it("discards partial results if a later page fails its live checks", async () => {
    const { host } = await setup(
      {},
      {
        authorize: ({ candidateIds }) => {
          if (candidateIds.includes("2")) throw new Error("ACL unavailable");
          return candidateIds;
        },
      },
    );
    const result = await host.query({
      query: "topic",
      context: null,
      limit: 3,
    });
    expect(result.items).toEqual([]);
    expect(result.failures[0]?.stage).toBe("authorize");
  });

  it("rejects invalid provider offsets before making any request", async () => {
    const { host, provider } = await setup({ offset: -1 });
    const query = vi.spyOn(provider, "queryIndex");
    const result = await host.query({ query: "topic", context: null });
    expect(result.failures[0]?.stage).toBe("prepare");
    expect(query).not.toHaveBeenCalled();
  });

  it("gives simultaneous rebuilds unique physical indexes across replicas", async () => {
    const rebuild = async () => {
      const host = createSearchHost(new InMemorySearchProvider(), {
        now: () => new Date(1000),
      });
      host.registry.register({
        descriptor,
        projections: () => [],
        authorize: () => [],
        hydrate: () => [],
      });
      return (await host.rebuild({ source: descriptor, context: null }))
        .indexName;
    };
    const [a, b] = await Promise.all([rebuild(), rebuild()]);
    expect(a).not.toEqual(b);
  });

  it("preserves earlier pages when later batches have tied scores and lower IDs", async () => {
    const { host, provider } = await setup({});
    vi.spyOn(provider, "queryIndex").mockImplementation(async (_, q) =>
      ["z", "y", "b", "a"]
        .slice(q.offset!, q.offset! + q.limit!)
        .map((id) => ({ id, score: 1 })),
    );
    const page = async (offset: number) =>
      (
        await host.query({ context: null, query: "topic", offset, limit: 2 })
      ).items.map((hit) => hit.id);
    expect(new Set([...(await page(0)), ...(await page(2))])).toEqual(
      new Set(["z", "y", "b", "a"]),
    );
  });

  it("rejects a provider exceeding the authorized batch size", async () => {
    const { host, provider, source } = await setup({ limit: 1 });
    const authorize = vi.spyOn(source, "authorize");
    vi.spyOn(provider, "queryIndex").mockResolvedValue([
      { id: "a", score: 1 },
      { id: "b", score: 1 },
    ]);
    const result = await host.query({
      context: null,
      query: "topic",
      limit: 10,
    });
    expect(result.failures[0]?.stage).toBe("query");
    expect(authorize).not.toHaveBeenCalled();
  });
});
