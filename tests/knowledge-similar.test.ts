import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { expect, it, onTestFinished } from "vitest";
import { aiDefaults, saveAIConfig } from "@core/modules/ai/config.js";
import { knowledgeGraph } from "@core/modules/knowledge/service.js";
import { AppError } from "@core/shared/errors.js";
import { createContent } from "@core/workflows/resources.js";
import { registerSearch } from "@server/routes/search.js";
import { registerKnowledge } from "@server/routes/knowledge.js";
import { openTestDatabase } from "./database.js";
import { createChunkMeili } from "./fixtures/chunk-meili.js";
import {
  resource,
  addSearchUsers,
  addFileCopies,
} from "./fixtures/chunk-sources.js";

const live = process.env.TEST_DOCA_CHUNK_MEILI;
const actor = { id: "guest", display_name: "Guest", admin: 0 };
const owner = { id: "u", display_name: "Owner", admin: 0 };
const source = randomUUID(),
  target = randomUUID(),
  denied = randomUUID(),
  file = randomUUID();

async function setup(
  engine = "fixture",
  body?: string,
  targetTitle = "Vehicle",
) {
  const endpoint = engine === "live" ? live! : "http://127.0.0.1:7700";
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint))
    throw new Error("Use a disposable loopback instance");
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  const server = Fastify();
  const index = "similar_" + randomUUID();
  const created = new Set<string>();
  onTestFinished(async () => {
    await server.close();
    await db.destroy();
    if (engine === "live")
      for (const uid of created)
        await fetch(endpoint + "/indexes/" + encodeURIComponent(uid), {
          method: "DELETE",
          redirect: "error",
        });
  });
  await addSearchUsers(db);
  await addFileCopies(db);
  await db
    .updateTable("file_items")
    .set({ id: file })
    .where("id", "=", "g")
    .execute();
  await db
    .insertInto("resources")
    .values([
      { ...resource(source, "Automobile"), visibility: "invited" },
      { ...resource(target, targetTitle), visibility: "invited" },
      { ...resource(denied, "Private"), visibility: "invited" },
    ])
    .execute();
  if (body)
    await db
      .insertInto("document_states")
      .values({
        resource_id: source,
        text: body,
        codec: "plain",
        checkpoint: "",
        checkpoint_seq: 0,
        seq: 0,
        updated_at: new Date().toISOString(),
      })
      .execute();
  const access = createContent(db);
  for (const id of [source, target])
    await access.member(owner, id, actor.id, { role: "reader", revision: 1 });
  await saveAIConfig(
    db,
    {
      ...aiDefaults,
      display: "real",
      vendors: [
        {
          id: "local",
          name: "Local",
          provider: "ollama",
          baseUrl: "http://localhost:11434/v1",
          apiKey: "",
          enabled: true,
        },
      ],
      models: [
        {
          id: "test",
          alias: "Test",
          vendorId: "local",
          model: "test-embedding",
          enabled: true,
          tools: false,
          maxInput: 8000,
          maxOutput: 32,
          embedding: true,
          embeddingDimensions: 3,
        },
      ],
    },
    0,
  );
  await db
    .updateTable("search_settings")
    .set({
      enabled: 1,
      endpoint,
      index_name: index,
      embedding_model_id: "test",
    })
    .execute();
  const mock = createChunkMeili();
  const wire = engine === "live" ? fetch : mock.fetch;
  const requests: { filter: string[]; id: string }[] = [];
  const hooks: { afterSimilar?: () => Promise<void>; indexChanged?: boolean } =
    {};
  const client: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (url.origin === "http://localhost:11434")
      return Response.json({
        data: body.input.map((_: string, index: number) => ({
          index,
          embedding: [1, 0, 0],
        })),
        usage: { prompt_tokens: 5 },
      });
    if (url.origin !== endpoint) throw new Error("Unexpected host");
    const create = url.pathname === "/indexes" && init?.method === "POST";
    if (create && !body.uid.startsWith(index + "__"))
      throw new Error("Unexpected index namespace");
    const response = await wire(input, { ...init, redirect: "error" });
    if (create && response.ok) created.add(body.uid);
    if (
      hooks.indexChanged &&
      init?.method === "GET" &&
      /^\/indexes\/[^/]+$/.test(url.pathname)
    )
      return Response.json({
        ...(await response.json()),
        updatedAt: "2026-12-28T00:00:00Z",
      });
    if (url.pathname.endsWith("/similar") && body.id.startsWith("kc_")) {
      requests.push(body);
      await hooks.afterSimilar?.();
    }
    return response;
  };
  server.setErrorHandler((error, _req, reply) => {
    if (error instanceof AppError)
      return reply.code(error.status).send({ message: error.message });
    throw error;
  });
  const service = await registerSearch(server, db, () => actor, {
    allowedOrigins: [endpoint],
    fetch: client,
  });
  registerKnowledge(server, db, () => actor, {
    indexer: service.knowledgeIndex,
  });
  await service.drain();
  const current = await db
    .selectFrom("search_settings")
    .select("chunk_index_version")
    .executeTakeFirstOrThrow();
  expect(current.chunk_index_version).toMatch(/^v3-[a-f0-9]{29}$/);
  const post = (path: string, payload: object) =>
    server.inject({
      method: "POST",
      url: "/api/v1/knowledge/" + path,
      payload,
    });
  const related = (id = source) =>
    post("related", { id, kind: id === file ? "file" : "document" });
  const graph = async () => {
    const response = await server.inject({ url: "/api/v1/knowledge/graph" });
    expect(response.statusCode, response.body).toBe(200);
    return response.json();
  };
  return { db, post, related, graph, requests, hooks, mock };
}

it.each(live ? ["fixture", "live"] : ["fixture"])(
  "recommends documents and concrete file copies with no lexical overlap, preserving hidden links (%s)",
  async (engine) => {
    const { db, post, related, requests } = await setup(engine);
    expect((await related(denied)).statusCode).toBe(404);
    expect(requests).toHaveLength(0);
    const response = await related();
    expect(response.statusCode, response.body).toBe(200);
    const { links } = response.json();
    expect(links).toHaveLength(2);
    expect(links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from_id: source,
          to_kind: "document",
          to_id: target,
          toTitle: "Vehicle",
          relation: "similar",
        }),
        expect.objectContaining({
          from_id: source,
          to_kind: "file",
          to_id: file,
        }),
      ]),
    );
    expect(requests[0]!.filter).toEqual(
      expect.arrayContaining([
        'reader_ids IN ["guest","visibility:authenticated","visibility:public"]',
        'parent_key != "doc:' + source + '"',
      ]),
    );
    expect(response.body).not.toContain("Private");
    const hide = await post("links/" + links[0].id + "/hide", {});
    expect(hide.statusCode).toBe(200);
    expect(
      (await post("rebuild", { kind: "document", id: source })).statusCode,
    ).toBe(200);
    expect((await related()).json().links).toMatchObject([{ id: links[1].id }]);
    await db
      .updateTable("file_items")
      .set({ owner_id: actor.id })
      .where("id", "=", "f")
      .execute();
    const fromFile = await related(file);
    expect(fromFile.statusCode, fromFile.body).toBe(200);
    expect(
      fromFile
        .json()
        .links.map((l: { to_id: string }) => l.to_id)
        .sort(),
    ).toEqual([source, target].sort());
  },
  30000,
);

it("discards revoked or changed targets and rejects a source revoked during ranking", async () => {
  const { db, hooks, related } = await setup();
  hooks.afterSimilar = async () => {
    await createContent(db).member(owner, target, actor.id, {
      role: null,
      revision: 2,
    });
    await db
      .updateTable("file_items")
      .set({ name: "Changed.txt" })
      .where("id", "=", file)
      .execute();
  };
  expect((await related()).json()).toEqual({ links: [] });
  hooks.afterSimilar = async () => {
    await createContent(db).member(owner, source, actor.id, {
      role: null,
      revision: 2,
    });
  };
  expect((await related()).statusCode).toBe(404);
  expect(await db.selectFrom("knowledge_links").selectAll().execute()).toEqual(
    [],
  );
});

it("rejects stale source vectors and never incorporates a stale indexed target", async () => {
  const { related, mock } = await setup();
  const indexed = [...mock.indexes.values()].flatMap((rows) => [
    ...rows.values(),
  ]);
  indexed.find((row) => row.source_id === target).content_hash = "old";
  indexed.find((row) => row.source_id === file).vector_fingerprint = "old";
  expect((await related()).json()).toEqual({ links: [] });
  indexed.find((row) => row.source_id === source).content_hash = "old";
  expect((await related()).statusCode).toBe(503);
});

it("refuses mixed generations and does not fall back to stored edges during an outage", async () => {
  const { db, hooks, related, mock } = await setup();
  expect((await related()).json().links).toHaveLength(2);
  hooks.afterSimilar = async () => {
    await db
      .updateTable("search_settings")
      .set((eb) => ({ generation: eb("generation", "+", 1) }))
      .execute();
  };
  expect((await related()).statusCode).toBe(503);
  mock.broken = true;
  expect((await related()).statusCode).toBe(503);
});

it("only computes lexical links on rebuild in installations without vector recommendations", async () => {
  const { db, post, related } = await setup();
  await db
    .updateTable("resources")
    .set({ title: "Cedar North Report" })
    .where("id", "in", [source, target])
    .execute();
  for (const id of [source, target])
    expect((await post("rebuild", { kind: "document", id })).statusCode).toBe(
      200,
    );
  expect(await db.selectFrom("knowledge_links").selectAll().execute()).toEqual(
    [],
  );
  await db
    .updateTable("search_settings")
    .set({ embedding_model_id: null })
    .execute();
  expect((await related()).json().links).toMatchObject([
    { to_id: target, reason: expect.stringContaining("共用") },
  ]);
});

it("continues past a full page of stale candidates and excludes duplicate file objects", async () => {
  const { db, related, mock, requests } = await setup();
  const index = [...mock.indexes.values()].find((rows) =>
    [...rows.values()].some((row) => row.source_id === target),
  )!;
  const rows = [...index.values()];
  const stale = rows.find((row) => row.source_id === target);
  index.clear();
  for (let i = 0; i < 45; i++) {
    const id = "stale_" + i;
    index.set(id, { ...stale, id });
  }
  await db
    .updateTable("file_items")
    .set({ owner_id: actor.id })
    .where("id", "=", "f")
    .execute();
  for (const row of rows) index.set(row.id, { ...row, reader_ids: [actor.id] });
  const { links } = (await related()).json();
  expect(links).toHaveLength(2);
  expect(
    links.filter((link: { to_kind: string }) => link.to_kind === "file"),
  ).toHaveLength(1);
  expect(requests.length).toBeGreaterThan(1);
});

it("samples a long source without self-recommendation and refuses a change in a ranked seed", async () => {
  const text = Array.from(
    { length: 5 },
    (_, i) => "# Section " + i + "\n" + "x".repeat(800),
  ).join("\n");
  const { db, requests, related, hooks } = await setup("fixture", text);
  const rows = await db
    .selectFrom("knowledge_chunks")
    .select("id")
    .where("source_id", "=", source)
    .orderBy("ordinal")
    .execute();
  expect(rows).toHaveLength(5);
  expect((await related()).json().links).toHaveLength(2);
  expect(requests.map((row) => row.id).sort()).toEqual(
    [rows[0]!.id, rows[2]!.id, rows[4]!.id].sort(),
  );
  hooks.afterSimilar = async () => {
    await db
      .updateTable("document_states")
      .set({ text: text.replace("Section 4", "New heading") })
      .where("resource_id", "=", source)
      .execute();
  };
  expect((await related()).statusCode).toBe(503);
});

it("fails closed if the active index changes between ranking and hash retrieval", async () => {
  const { db, related, hooks } = await setup();
  hooks.afterSimilar = async () => {
    hooks.indexChanged = true;
  };
  expect((await related()).statusCode).toBe(503);
  expect(await db.selectFrom("knowledge_links").selectAll().execute()).toEqual(
    [],
  );
});

it("includes visible non-similarity links in both directions alongside fresh recommendations", async () => {
  const { db, post, related, graph } = await setup();
  const outgoing = {
    id: randomUUID(),
    from_kind: "document",
    from_id: source,
    to_kind: "document",
    to_id: target,
    relation: "organize",
    reason: "A",
    score: 0.7,
    created_at: new Date().toISOString(),
  };
  const incoming = {
    ...outgoing,
    id: randomUUID(),
    from_kind: "file",
    from_id: file,
    to_id: source,
    reason: "B",
  };
  const hidden = {
    ...incoming,
    id: randomUUID(),
    from_kind: "document",
    from_id: target,
    reason: "hidden",
  };
  await db
    .insertInto("knowledge_links")
    .values([
      outgoing,
      incoming,
      hidden,
      { ...outgoing, id: randomUUID(), to_id: denied, reason: "private" },
      {
        ...outgoing,
        id: randomUUID(),
        from_id: target,
        to_kind: "file",
        to_id: file,
        reason: "unrelated",
      },
      {
        ...incoming,
        id: randomUUID(),
        relation: "similar",
        reason: "obsolete keywords",
      },
    ])
    .execute();
  expect((await post("links/" + hidden.id + "/hide", {})).statusCode).toBe(200);
  const response = await related();
  expect(response.statusCode, response.body).toBe(200);
  const { links } = response.json();
  expect(
    links.filter((row: { relation: string }) => row.relation === "similar"),
  ).toHaveLength(2);
  expect(
    links.filter((row: { relation: string }) => row.relation !== "similar"),
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: outgoing.id,
        fromTitle: "Automobile",
        toTitle: "Vehicle",
      }),
      expect.objectContaining({
        id: incoming.id,
        fromTitle: "Shared notes.txt",
        toTitle: "Automobile",
      }),
    ]),
  );
  expect(links).toHaveLength(4);
  const visible = await graph();
  expect(
    visible.links.map((row: { reason: string }) => row.reason).sort(),
  ).toEqual(["A", "B", "unrelated"]);
});

it("keeps old scores out of graph links and topics after the ranking changes without deleting hides", async () => {
  const { db, post, related, graph } = await setup();
  const { links } = (await related()).json();
  const hidden = links.find((row: { to_id: string }) => row.to_id === file);
  expect((await post("links/" + hidden.id + "/hide", {})).statusCode).toBe(200);
  await db.updateTable("search_settings").set({ ai_min_score: 0.95 }).execute();
  expect((await related()).json().links).toEqual([]);
  const visible = await graph();
  expect(visible.links).toEqual([]);
  expect(
    visible.topics.every(
      (topic: { sources: unknown[] }) => topic.sources.length === 1,
    ),
  ).toBe(true);
  await db
    .updateTable("search_settings")
    .set({ embedding_model_id: null })
    .execute();
  expect((await graph()).links).toEqual([]);
  expect(
    (await post("rebuild", { kind: "document", id: source })).statusCode,
  ).toBe(200);
  expect(
    await db.selectFrom("knowledge_link_hides").select("link_id").execute(),
  ).toEqual([{ link_id: hidden.id }]);
});

it("preserves per-reader hides when a semantic match becomes lexical, disappears and returns", async () => {
  const shared = "Cedar North";
  const { db, post, related } = await setup("fixture", shared, shared);
  const pair = (link: { from_id: string; to_id: string }) =>
    link.from_id === source && link.to_id === target;
  const hidden = (await related()).json().links.find(pair);
  expect((await post("links/" + hidden.id + "/hide", {})).statusCode).toBe(200);
  await db
    .updateTable("search_settings")
    .set({ embedding_model_id: null })
    .execute();
  const checkHidden = async () => {
    const response = await related();
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().links.some(pair)).toBe(false);
    expect(
      await db.selectFrom("knowledge_link_hides").select("link_id").execute(),
    ).toEqual([{ link_id: hidden.id }]);
  };
  const otherReader = async () =>
    (await knowledgeGraph(db, owner.id)).links.find(pair);
  for (let i = 0; i < 2; i++) {
    await checkHidden();
    expect(await otherReader()).toMatchObject({
      id: hidden.id,
      reason: expect.stringContaining("共用"),
    });
  }
  const edit = (text: string) =>
    db
      .updateTable("document_states")
      .set({ text })
      .where("resource_id", "=", source)
      .execute();
  await edit("Zoology");
  await checkHidden();
  expect(await otherReader()).toBeUndefined();
  await edit(shared);
  await checkHidden();
  expect(await otherReader()).toMatchObject({ id: hidden.id });
});
