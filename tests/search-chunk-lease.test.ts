import { setTimeout as wait } from "node:timers/promises";
import Fastify from "fastify";
import { expect, it, vi } from "vitest";
import { enqueueProjection } from "@core/modules/automation/jobs.js";
import { registerSearch } from "@server/routes/search.js";
import { chunkSearchSource } from "@server/services/search/chunk-source.js";
import { openTestDatabase } from "./database.js";
import { createChunkMeili } from "./fixtures/chunk-meili.js";
import { addSearchUsers, resource } from "./fixtures/chunk-sources.js";

const endpoint = "http://127.0.0.1:7700";
const alternate = "http://127.0.0.1:7701";
const actor = { id: "u", display_name: "U", admin: 1 };
const adminPath = "/api/v1/admin/search";

async function setup(cleanup: (fn: () => Promise<void>) => void) {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  const mock = createChunkMeili(),
    other = createChunkMeili();
  const servers = [Fastify(), Fastify()];
  cleanup(async () => {
    try {
      await Promise.all(servers.map((server) => server.close()));
    } finally {
      vi.useRealTimers();
      await db.destroy();
    }
  });
  await addSearchUsers(db);
  await db
    .updateTable("users")
    .set({ admin: 1 })
    .where("id", "=", actor.id)
    .execute();
  await db
    .insertInto("resources")
    .values(resource("car", "Automobile"))
    .execute();
  await db
    .updateTable("search_settings")
    .set({ enabled: 1, endpoint, index_name: "doca" })
    .where("id", "=", "system")
    .execute();

  // Drive the two workers explicitly. No background timer should claim a job.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const workers = await Promise.all(
    servers.map(async (server) => {
      const worker = await registerSearch(server, db, () => actor, {
        allowedOrigins: [endpoint, alternate],
        fetch: (input, init) =>
          new URL(String(input)).origin === endpoint
            ? mock.fetch(input, init)
            : other.fetch(input, init),
      });
      await server.ready();
      const reindex = async () => {
        const res = await server.inject({
          method: "POST",
          url: adminPath + "/reindex",
        });
        expect(res.statusCode, res.body).toBe(200);
        for (let i = 0; i < 200; i++) {
          const response = await server.inject({ url: adminPath });
          if (response.json().indexing === false) return;
          await wait(25);
        }
        throw new Error("Manual rebuild did not settle");
      };
      return { ...worker, reindex };
    }),
  );
  const [a, b] = [workers[0]!, workers[1]!];
  const alias = "doca__" + a.searchHost.indexNames(chunkSearchSource).alias;
  const index = () => mock.indexes.get(alias)!;
  const enqueue = () =>
    enqueueProjection(db, "search-chunk", "document:car", {
      kind: "document",
      id: "car",
    });
  await a.drain();
  expect(index()?.size).toBe(1);
  return { db, mock, other, a, b, index, alias, enqueue };
}

it("retries a manual rebuild after a failed probe without resetting its backoff or discarding the active index", async ({
  onTestFinished,
}) => {
  const { db, mock, b, index } = await setup(onTestFinished);
  const current = index();
  const job = () =>
    db
      .selectFrom("projection_jobs")
      .selectAll()
      .where("id", "=", "search-rebuild:system")
      .executeTakeFirst();
  mock.broken = true;
  await b.reindex();
  const retry = await job();
  expect(retry).toMatchObject({ attempts: 1, status: "retry" });
  expect(index()).toBe(current);
  mock.broken = false;
  const later = new Date(Date.now() + 60_000).toISOString();
  await db
    .updateTable("projection_jobs")
    .set({ available_at: later })
    .where("id", "=", retry!.id)
    .execute();
  await b.drain();
  expect(await job()).toMatchObject({
    revision: retry!.revision,
    attempts: 1,
    available_at: later,
  });
  expect(index()).toBe(current);
  await db
    .updateTable("projection_jobs")
    .set({ available_at: new Date(0).toISOString() })
    .where("id", "=", retry!.id)
    .execute();
  await b.drain();
  expect(await job()).toBeUndefined();
  expect(index()).not.toBe(current);
  expect(index().size).toBe(1);
});

it("does not replay replica A's old tombstone after B restores a chunk and A rebuilds", async ({
  onTestFinished,
}) => {
  const { db, a, b, index, enqueue } = await setup(onTestFinished);
  const original = [...index().keys()];
  await db
    .updateTable("resources")
    .set({ deleted_at: new Date().toISOString() })
    .where("id", "=", "car")
    .execute();
  await enqueue();
  await a.drain();
  expect(index().size).toBe(0);
  await db
    .updateTable("resources")
    .set({ deleted_at: null })
    .where("id", "=", "car")
    .execute();
  await enqueue();
  await b.drain();
  expect([...index().keys()]).toEqual(original);
  const before = index();
  await a.reindex();
  expect(index()).not.toBe(before);
  expect([...index().keys()]).toEqual(original);
  expect(
    await a.search(actor, { q: "Automobile", mode: "keyword" }),
  ).toMatchObject({ engine: "meilisearch", items: [{ id: "car" }] });
});

it("does not send an in-flight incremental write to a newly configured endpoint", async ({
  onTestFinished,
}) => {
  const { a, db, mock, other, alias, enqueue } = await setup(onTestFinished);
  await db
    .updateTable("resources")
    .set({ title: "Private edit" })
    .where("id", "=", "car")
    .execute();
  await enqueue();
  const original = mock.fetch;
  let fetched = false,
    rotated = false;
  mock.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    const response = await original(input, init);
    if (path.endsWith("/documents/fetch")) fetched = true;
    if (
      fetched &&
      !rotated &&
      path === "/indexes/" + alias &&
      init?.method === "GET"
    ) {
      rotated = true;
      await db
        .updateTable("search_settings")
        .set((eb) => ({
          endpoint: alternate,
          generation: eb("generation", "+", 1),
          chunk_index_version: null,
        }))
        .where("id", "=", "system")
        .execute();
    }
    return response;
  };
  await a.drain();
  expect(rotated).toBe(true);
  expect(other.calls.filter((call) => call.method !== "GET")).toEqual([]);
  expect(
    await db
      .selectFrom("projection_jobs")
      .select("id")
      .where("id", "=", "search-chunk:document:car")
      .executeTakeFirst(),
  ).toBeDefined();
});

it("keeps the previous version and falls back if a successful swap exposes a damaged snapshot", async ({
  onTestFinished,
}) => {
  const { db, mock, a, index, alias } = await setup(onTestFinished);
  const previous = index();
  const original = mock.fetch;
  mock.fetch = async (input, init) => {
    const response = await original(input, init);
    if (new URL(String(input)).pathname === "/swap-indexes")
      mock.indexes.get(alias)!.clear();
    return response;
  };
  await a.reindex();
  expect(index().size).toBe(0);
  expect([...mock.indexes.values()]).toContain(previous);
  expect(previous.size).toBe(1);
  const settings = await db
    .selectFrom("search_settings")
    .select("chunk_index_version")
    .where("id", "=", "system")
    .executeTakeFirstOrThrow();
  expect(settings.chunk_index_version).toBeNull();
  expect(
    await a.search(actor, { q: "Automobile", mode: "keyword" }),
  ).toMatchObject({ engine: "database", items: [{ id: "car" }] });
});

it("refuses to publish a superseded incremental projection even within one configuration generation", async ({
  onTestFinished,
}) => {
  const { a, db, mock, index, enqueue } = await setup(onTestFinished);
  await db
    .updateTable("resources")
    .set({ title: "Outdated draft" })
    .where("id", "=", "car")
    .execute();
  await enqueue();
  const original = mock.fetch;
  let superseded = false;
  mock.fetch = async (input, init) => {
    const response = await original(input, init);
    if (
      !superseded &&
      new URL(String(input)).pathname.endsWith("/documents/fetch")
    ) {
      superseded = true;
      await db
        .updateTable("resources")
        .set({ title: "New revision" })
        .where("id", "=", "car")
        .execute();
      await enqueueProjection(
        db,
        "search-chunk",
        "document:car",
        { kind: "document", id: "car" },
        60000,
      );
    }
    return response;
  };
  await a.drain();
  expect(superseded).toBe(true);
  expect([...index().values()].map((row) => row.title)).toEqual(["Automobile"]);
  expect(
    await db
      .selectFrom("projection_jobs")
      .selectAll()
      .where("id", "=", "search-chunk:document:car")
      .executeTakeFirst(),
  ).toMatchObject({ status: "queued", attempts: 0, lease_token: null });
});
