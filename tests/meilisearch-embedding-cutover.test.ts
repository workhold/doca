import { randomUUID } from "node:crypto";
import { createSearchHost } from "@smartdoca/search-host";
import {
  MeilisearchSearchProvider,
  EmbeddingSwapNotSent,
  SearchRequestError,
} from "@server/services/search/meilisearch-provider.js";
import { waitForSearchTask } from "@server/services/search/wait-task.js";
import { expect, it } from "vitest";
import { createChunkMeili } from "./fixtures/chunk-meili.js";

const source = {
  pluginId: "doca.documents",
  sourceId: "chunks",
  schemaVersion: 1,
  renderer: { kind: "chunk" },
};
const space = "v3:" + "a".repeat(64);
const old = "v3:" + "b".repeat(64);
const expected = new Map([
  [
    "one",
    {
      hash: "h",
      fingerprint: "v3:" + "c".repeat(64),
      acl: "acl",
      readers: ["reader"],
    },
  ],
]);
const project = (id: string, dimension = 2) => ({
  id,
  text: "Synthetic",
  metadata: {
    source_kind: "document",
    source_id: "test",
    content_hash: "h",
    acl_hash: "acl",
    reader_ids: ["reader"],
    vector_fingerprint: expected.get("one")!.fingerprint,
    space_id: space,
    _vectors: {
      default: {
        embeddings: [[1, ...Array(dimension - 1).fill(0)]],
        regenerate: false,
      },
    },
  },
});
function setup(endpoint?: string) {
  const mock = createChunkMeili();
  const c = {
    endpoint: endpoint ?? "http://mock.invalid",
    index_name: "test_" + randomUUID(),
  };
  const created = new Set<string>();
  const events: string[] = [];
  let swaps = 0,
    loseAck = false;
  async function request(
    _config: typeof c,
    path: string,
    method = "GET",
    body?: any,
  ) {
    const response = await (endpoint ? fetch : mock.fetch)(c.endpoint + path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new SearchRequestError(response.status);
    const result = await response.json();
    if (path === "/indexes") {
      expect(body.uid.startsWith(c.index_name + "__")).toBe(true);
      created.add(body.uid);
    }
    if (path === "/swap-indexes") {
      swaps++;
      if (loseAck) {
        await wait(c, result);
        throw new Error("lost acknowledgement");
      }
    }
    return result;
  }
  async function wait(_config: typeof c, task: { taskUid: number }) {
    events.push("poll-" + task.taskUid);
    await waitForSearchTask(
      task,
      (path) => request(c, path),
      () => false,
    );
  }
  let querySpace: string | undefined = space;
  function start() {
    const provider = new MeilisearchSearchProvider({
      config: async () => c,
      request,
      waitTask: wait,
      dimensions: async () => 3,
      vectorSpace: async () => querySpace,
    });
    const host = createSearchHost(provider);
    host.registry.register({
      descriptor: source,
      authorize: ({ candidateIds }) => candidateIds,
      hydrate: ({ ids }) => new Map(ids.map((id) => [id, id])),
      projections: () => [project("one")],
    });
    const { alias, version } = host.indexNames(source);
    provider.bindAlias(alias, source);
    return { provider, host, alias, stage: version("candidate") };
  }
  async function cleanup() {
    for (const uid of created) {
      try {
        await request(c, "/indexes/" + uid);
        await wait(c, await request(c, "/indexes/" + uid, "DELETE"));
      } catch (e) {
        if (!(e instanceof SearchRequestError && e.status === 404)) throw e;
      }
    }
  }
  const initial = start();
  const { host, alias, provider, stage } = initial;
  async function publish(drop: boolean) {
    await host.upsertProjections({
      source,
      projections: [project("before", 3)],
    });
    loseAck = drop;
    let uid: number | null = null;
    const clear = provider.stageEmbedding(stage, {
      dimensions: 2,
      onTask: async (id) => {
        uid = id;
        events.push("persist-" + id);
      },
    });
    try {
      const run = host.rebuild({
        source,
        context: null,
        version: "candidate",
        retainPrevious: true,
        beforeSwap: () => provider.verifyEmbedding(stage, 2, expected, space),
      });
      if (drop) await expect(run).rejects.toThrow("lost acknowledgement");
      else expect((await run).previousIndex).toBe(stage);
      expect(swaps).toBe(2);
      if (!drop)
        expect(events.slice(-2)).toEqual(["persist-" + uid, "poll-" + uid]);
      else expect(uid).toBeNull();
      return uid;
    } finally {
      clear();
    }
  }
  return {
    ...initial,
    mock,
    publish,
    start,
    cleanup,
    setSpace: (value: string | undefined) => (querySpace = value),
  };
}

const live = process.env.DOCA_TEST_MEILISEARCH_URL;
it.runIf(live)(
  "verifies actual vector data, identifies a lost swap task after restart and retains the old live index",
  async () => {
    if (!live || !/^http:\/\/127\.0\.0\.1:\d+$/.test(live))
      throw new Error("Only isolated loopback Meilisearch is allowed");
    const app = setup(live);
    try {
      await app.publish(true);
      const { provider, alias, stage } = app.start();
      expect(await provider.embeddingSwapState(alias, stage, null)).toBe(
        "succeeded",
      );
      expect(await provider.embeddingInventory(alias)).toEqual(expected);
      await provider.verifyEmbedding(alias, 2, expected, space);
      expect([...(await provider.embeddingInventory(stage)).keys()]).toEqual([
        "before",
      ]);
      await provider.deleteIndex(stage);
      await expect(provider.embeddingInventory(stage)).rejects.toThrow();
      // Recovery may arrive after SearchHost already removed an unpublished stage.
      await provider.deleteIndex(stage);
      await provider.verifyEmbedding(alias, 2, expected, space);
    } finally {
      await app.cleanup();
    }
  },
  60_000,
);

it("records the actual swap UID before polling and refuses missing, unrelated and repeated swap identities", async () => {
  const app = setup();
  const uid = await app.publish(false);
  const { alias, stage, provider } = app.start();
  expect(await provider.embeddingSnapshot(alias)).toEqual({
    dimensions: 2,
    records: expected,
  });
  const prior = app.mock.indexes
    .get(await provider.physicalName(stage))!
    .get("before");
  delete prior.space_id;
  prior.vector_fingerprint = "2".repeat(64);
  const snapshot = await provider.embeddingSnapshot(stage);
  expect(snapshot.dimensions).toBe(3);
  expect(snapshot.records.get("before")?.fingerprint).toBe(
    prior.vector_fingerprint,
  );
  expect(await provider.embeddingSwapState(alias, stage, uid)).toBe(
    "succeeded",
  );
  expect(await provider.embeddingSwapState(alias, stage, null)).toBe(
    "succeeded",
  );
  expect(await provider.embeddingSwapState(alias, stage, 0)).toBe("unknown");
  expect(await provider.embeddingSwapState(alias, stage + "wrong", uid)).toBe(
    "unknown",
  );
  await app.provider.swapAlias(alias, stage);
  expect(await provider.embeddingSwapState(alias, stage, null)).toBe("unknown");
});

it("resolves a same-dimension empty swap only from an exact, terminal task", async () => {
  const { provider, host, alias, stage, mock } = setup();
  await host.upsertProjections({ source, projections: [] });
  const clear = provider.stageEmbedding(stage, {
    dimensions: 3,
    onTask: async () => {},
  });
  await provider.createIndex(stage, source);
  await provider.swapAlias(alias, stage);
  clear();
  for (const name of [alias, stage])
    await provider.verifyEmbedding(name, 3, new Map(), space);
  const evidence = await mock.fetch(
    "http://mock.invalid/tasks?types=indexSwap",
  );
  const data = await evidence.json();
  const latest = data.results[0];
  const transport = mock.fetch;
  mock.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname !== "/tasks") return transport(input, init);
    return Response.json(
      url.searchParams.has("from")
        ? { results: [latest], next: null }
        : { results: [data.results[1]], next: latest.uid },
    );
  };
  const check = () => provider.embeddingSwapState(alias, stage, null);
  expect(await check()).toBe("succeeded");
  latest.status = "processing";
  expect(await check()).toBe("unknown");
  latest.status = "failed";
  expect(await check()).toBe("failed");
  latest.details.swaps[0].rename = true;
  expect(await check()).toBe("unknown");
});

it("verifies the tail of the vector inventory and rejects a corrupted later page", async () => {
  const { provider, stage, mock } = setup();
  const clear = provider.stageEmbedding(stage, {
    dimensions: 2,
    onTask: async () => {},
  });
  await provider.createIndex(stage, source);
  clear();
  const rows = Array.from({ length: 201 }, (_, n) => project(String(n)));
  const receipts = new Map(rows.map((row) => [row.id, expected.get("one")!]));
  await provider.upsertProjections(stage, rows);
  expect(await provider.embeddingInventory(stage)).toEqual(receipts);
  await provider.verifyEmbedding(stage, 2, receipts, space);
  const docs = mock.indexes.get(await provider.physicalName(stage))!;
  docs.get("200")._vectors.default.embeddings[0] = [1, 0, 0];
  await expect(
    provider.verifyEmbedding(stage, 2, receipts, space),
  ).rejects.toThrow();
});

it("validates physical dimensions even without rows, and checks each vector, identity and ACL before swap", async () => {
  const { provider, stage, mock, alias } = setup();
  const clear = provider.stageEmbedding(stage, {
    dimensions: 2,
    onTask: async () => {},
  });
  await provider.createIndex(stage, source);
  await expect(provider.swapAlias(alias, stage)).rejects.toBeInstanceOf(
    EmbeddingSwapNotSent,
  );
  expect(mock.indexes.size).toBe(1);
  expect(mock.calls.filter((c) => c.path === "/swap-indexes")).toHaveLength(0);
  clear();
  const check = () => provider.verifyEmbedding(stage, 2, expected, space);
  await provider.verifyEmbedding(stage, 2, new Map(), space);
  await expect(
    provider.verifyEmbedding(stage, 3, new Map(), space),
  ).rejects.toThrow();
  await expect(check()).rejects.toThrow();
  await provider.upsertProjections(stage, [project("one")]);
  const docs = mock.indexes.get(await provider.physicalName(stage))!;
  const row = docs.get("one");
  for (const patch of [
    { content_hash: "replaced" },
    { acl_hash: "changed" },
    { reader_ids: ["unauthorized"] },
    { vector_fingerprint: "different" },
    { space_id: old },
    { _vectors: undefined },
    { _vectors: { default: { embeddings: [[1, 2, 3]], regenerate: false } } },
  ]) {
    docs.set("one", { ...row, ...patch });
    await expect(check()).rejects.toThrow();
  }
  docs.set("one", row);
  await check();
  mock.hits = () => [];
  await expect(check()).rejects.toThrow();
  mock.hits = () => [{ id: "one" }];
  await expect(check()).rejects.toThrow();
});

it("appends full space filters only to v3 vector queries without displacing ACLs", async () => {
  const { alias, provider, publish, setSpace } = setup();
  await publish(false);
  const query = (reader: string, vector?: number[]) =>
    provider.queryIndex(alias, {
      query: "Synthetic",
      filter: ['reader_ids IN ["' + reader + '"]'],
      vector,
    });
  expect(await provider.sourceChunks(alias, "document", "test")).toMatchObject([
    { id: "one", space_id: space },
  ]);
  expect(await query("reader", [1, 0])).toHaveLength(1);
  expect(await query("denied", [1, 0])).toHaveLength(0);
  setSpace(old);
  expect(await query("reader", [1, 0])).toHaveLength(0);
  expect(await query("reader")).toHaveLength(1);
  setSpace("v2");
  expect(await query("reader", [1, 0])).toHaveLength(1);
});
