import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createContent } from "@core/workflows/resources.js";
import { chunkProjectionsForSource } from "@server/services/search/chunk-source.js";
import type { DB } from "@db/index.js";
import { registerSearch } from "@server/routes/search.js";
import {
  maxRagChars,
  ragInput,
  ragReference,
} from "@server/services/rag/contract.js";
import { openTestDatabase } from "./database.js";
import { createChunkMeili } from "./fixtures/chunk-meili.js";
import {
  addFileCopies,
  addSearchUsers,
  resource,
} from "./fixtures/chunk-sources.js";

const owner = { id: "u", display_name: "Owner", admin: 0 };
const guest = { ...owner, id: "guest" };
const section = (name: string, size = 800) =>
  "# " + name + "\n" + "a".repeat(size);
const body = [section("Before"), section("Orchid"), section("After")].join(
  "\n",
);
const input = ragInput.parse({ query: "Orchid", includeNeighbors: true });
const live = process.env.TEST_DOCA_CHUNK_MEILI;
let db: DB;
let app: ReturnType<typeof Fastify>;
let meili: ReturnType<typeof createChunkMeili>;
let indexName: string;
let endpoint: string;
let created: Set<string>;

beforeEach(async () => {
  app = Fastify();
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  meili = createChunkMeili();
  indexName = "rag_" + randomUUID();
  endpoint = "http://127.0.0.1:7700";
  created = new Set();
  await addSearchUsers(db);
  await db.updateTable("search_settings").set({ rag_enabled: 1 }).execute();
  await addFileCopies(db);
  await db
    .updateTable("file_items")
    .set({ ai_description_override: "Orchid private copy" })
    .where("id", "=", "f")
    .execute();
  await db
    .updateTable("file_items")
    .set({ ai_description_override: "Orchid public copy" })
    .where("id", "=", "g")
    .execute();
  await addDoc("d", "Flowers", body);
});

afterEach(async () => {
  await app.close();
  await db.destroy();
  for (const uid of created)
    await fetch(endpoint + "/indexes/" + uid, {
      method: "DELETE",
      redirect: "error",
    });
});

async function addDoc(id: string, title: string, text: string) {
  await db.insertInto("resources").values(resource(id, title)).execute();
  await db
    .insertInto("document_states")
    .values({
      resource_id: id,
      text,
      codec: "plain",
      checkpoint: "",
      checkpoint_seq: 0,
      seq: 0,
      updated_at: new Date().toISOString(),
    })
    .execute();
}

async function publish(engine = "fixture") {
  if (engine === "live") endpoint = live!;
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint))
    throw new Error("Use an isolated loopback engine");
  const client: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin !== endpoint) throw new Error("Unexpected search origin");
    const uid =
      url.pathname === "/indexes" && init?.method === "POST"
        ? String(JSON.parse(String(init.body)).uid)
        : "";
    if (uid && !uid.startsWith(indexName + "__"))
      throw new Error("Unexpected index namespace");
    const res = await fetch(input, { ...init, redirect: "error" });
    if (uid && res.ok) created.add(uid);
    return res;
  };
  const service = await registerSearch(app, db, () => owner, {
    allowedOrigins: [endpoint],
    fetch: engine === "live" ? client : meili.fetch,
  });
  const res = await app.inject({
    method: "PUT",
    url: "/api/v1/admin/search",
    payload: {
      enabled: true,
      endpoint,
      indexName,
      imageRecognitionEnabled: false,
      reconcileIntervalHours: 6,
    },
  });
  expect(res.statusCode, res.body).toBe(200);
  await vi.waitFor(
    async () => {
      const current = await db
        .selectFrom("search_settings")
        .select("chunk_index_version")
        .executeTakeFirstOrThrow();
      expect(current.chunk_index_version).toBe("v2-keyword");
    },
    { timeout: 15000 },
  );
  return service.rag;
}

it.each(live ? ["fixture", "live"] : ["fixture"])(
  "retrieves only the authorized copy and bounded adjacent evidence (%s)",
  async (engine) => {
    await db
      .updateTable("resources")
      .set({ visibility: "invited" })
      .where("id", "=", "d")
      .execute();
    const access = createContent(db);
    await access.member(owner, "d", guest.id, { role: "reader", revision: 1 });
    const rag = await publish(engine);
    const { items } = await rag.retrieve(guest, input);
    const docs = items.filter((item) => item.sourceKind === "document");
    expect(docs.map((item) => [item.anchor.heading, item.neighbor])).toEqual([
      ["Orchid", false],
      ["Before", true],
      ["After", true],
    ]);
    expect(docs[0]!.score).toEqual(expect.any(Number));
    expect(docs[0]!.anchor).toMatchObject({
      ordinal: 1,
      content_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
      fingerprint: expect.stringMatching(/^[a-f0-9]{16}$/),
    });
    expect(docs[1]!.score).toBeNull();
    expect(items.filter((item) => item.sourceKind === "file")).toMatchObject([
      { sourceId: "g", text: expect.stringContaining("public copy") },
    ]);
    expect(JSON.stringify(items)).not.toContain("private copy");
    expect(
      await rag.retrieve(guest, input, { documentIds: [], fileIds: [] }),
    ).toEqual({ items: [] });
    const constrained = await rag.retrieve(
      guest,
      { ...input, maxChunksPerSource: 1 },
      { documentIds: ["d"], fileIds: [] },
    );
    expect(constrained.items).toHaveLength(1);
    expect(constrained.items[0]!.sourceId).toBe("d");
    expect(
      (await rag.retrieve(guest, { ...input, limit: 1 })).items,
    ).toHaveLength(1);
    await access.member(owner, "d", guest.id, { role: null, revision: 2 });
    expect(
      await rag.retrieve(guest, { ...input, sourceKind: "document" }),
    ).toEqual({ items: [] });
    const doc = docs[0]!;
    const reference = ragReference.parse({
      sourceKind: doc.sourceKind,
      sourceId: doc.sourceId,
      anchor: doc.anchor,
    });
    await expect(rag.resolve(guest, reference)).rejects.toMatchObject({
      status: 404,
    });
  },
  30000,
);

it("resolves an unambiguous moved citation only in scope and rejects stale or ambiguous evidence", async () => {
  const rag = await publish();
  const {
    items: [hit],
  } = await rag.retrieve(owner, { ...input, sourceKind: "document" });
  const ref = {
    sourceKind: hit!.sourceKind,
    sourceId: hit!.sourceId,
    anchor: hit!.anchor,
  };
  expect((await rag.resolve(owner, ref)).text).toBe(section("Orchid"));
  await expect(
    rag.resolve(owner, ref, { documentIds: [], fileIds: [] }),
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    rag.resolve(owner, {
      ...ref,
      anchor: { ...ref.anchor, fingerprint: "0123456789abcdef" },
    }),
  ).rejects.toMatchObject({ status: 409 });
  const edit = (text: string) =>
    db
      .updateTable("document_states")
      .set({ text })
      .where("resource_id", "=", "d")
      .execute();
  await edit(section("First") + "\n" + body);
  expect((await rag.resolve(owner, ref)).anchor.ordinal).toBe(2);
  await edit(body + "\n" + section("Orchid"));
  await expect(rag.resolve(owner, ref)).rejects.toMatchObject({ status: 409 });
  await edit(body.replace("Orchid", "Changed"));
  await expect(rag.resolve(owner, ref)).rejects.toMatchObject({ status: 409 });
  expect(
    await rag.retrieve(owner, { ...input, sourceKind: "document" }),
  ).toEqual({ items: [] });
});
it.each(live ? ["fixture", "live"] : ["fixture"])(
  "rejects an old ranked hit if a new local projection reuses its ordinal (%s)",
  async (engine) => {
    const rag = await publish(engine);
    const query = {
      ...input,
      sourceKind: "document" as const,
      includeNeighbors: false,
    };
    expect((await rag.retrieve(owner, query)).items).toHaveLength(1);
    // A local refresh has committed, but its remote upsert has yet to finish.
    await db
      .updateTable("document_states")
      .set({ text: body.replace("Orchid", "Jasmine") })
      .where("resource_id", "=", "d")
      .execute();
    await chunkProjectionsForSource(db, "document", "d");
    expect((await rag.retrieve(owner, query)).items).toEqual([]);
  },
);

it("validates each neighbor against the live projection, and imposes the total text budget", async () => {
  await addDoc(
    "long",
    "Long",
    Array.from({ length: 12 }, (_, i) => section("violet " + i, 3400)).join(
      "\n",
    ),
  );
  const rag = await publish();
  await db
    .updateTable("document_states")
    .set({ text: body.replace("Before", "New") })
    .where("resource_id", "=", "d")
    .execute();
  const neighbors = await rag.retrieve(owner, {
    ...input,
    sourceKind: "document",
  });
  expect(neighbors.items.map((it) => it.anchor.heading)).toEqual([
    "Orchid",
    "After",
  ]);
  const rows = await rag.retrieve(owner, {
    ...input,
    query: "violet",
    limit: 20,
    maxChunksPerSource: 8,
  });
  expect(rows.items).toHaveLength(7);
  expect(
    rows.items.reduce((n, item) => n + item.text.length, 0),
  ).toBeLessThanOrEqual(maxRagChars);
});
it("fails closed for an unavailable engine, missing alias, unconfigured AI or unfinished index", async () => {
  const rag = await publish();
  await expect(
    rag.retrieve(owner, { ...input, mode: "ai" }),
  ).rejects.toMatchObject({ status: 503 });
  meili.broken = true;
  await expect(rag.retrieve(owner, input)).rejects.toMatchObject({
    status: 503,
  });
  meili.broken = false;
  const original = meili.indexes;
  meili.indexes = new Map();
  await expect(rag.retrieve(owner, input)).rejects.toMatchObject({
    status: 503,
  });
  meili.indexes = original;
  await db
    .updateTable("search_settings")
    .set({ chunk_index_version: null })
    .execute();
  await expect(rag.retrieve(owner, input)).rejects.toMatchObject({
    status: 503,
  });
});

it("narrows partial tool scopes before querying and never borrows file metadata across copies", async () => {
  await db
    .updateTable("file_items")
    .set({ owner_id: "u" })
    .where("id", "=", "g")
    .execute();
  const rag = await publish();
  expect(await rag.retrieve(owner, input, { documentIds: [] })).toEqual({
    items: [],
  });
  const one = await rag.retrieve(owner, input, { fileIds: ["g"] });
  expect(one.items).toMatchObject([
    { sourceId: "g", text: expect.stringContaining("public copy") },
  ]);
  expect(JSON.stringify(one)).not.toContain("private copy");
  const copies = await rag.retrieve(owner, { ...input, sourceKind: "file" });
  expect(copies.items).toHaveLength(1);
  const { sourceKind, sourceId, anchor } = one.items[0]!;
  const ref = { sourceKind, sourceId, anchor };
  await expect(
    rag.resolve(owner, ref, { documentIds: ["d"] }),
  ).rejects.toMatchObject({ status: 404 });
  await db
    .updateTable("file_items")
    .set({ deleted_at: new Date().toISOString() })
    .where("id", "=", "g")
    .execute();
  await expect(rag.resolve(owner, ref)).rejects.toMatchObject({ status: 404 });
  expect(await rag.retrieve(owner, input, { fileIds: ["g"] })).toEqual({
    items: [],
  });
});
it("retries a changing remote index once, then refuses to mix revisions", async () => {
  const fixture = meili.fetch;
  let changes = 1;
  let stamp = 0;
  let searches = 0;
  meili.fetch = async (url, init) => {
    const response = await fixture(url, init);
    if (
      String(url).endsWith("/search") &&
      String(init?.body).includes("Orchid")
    ) {
      searches++;
      if (changes-- > 0) stamp++;
    }
    if (!init?.method || init.method === "GET") {
      const info = await response.clone().json();
      if (info.updatedAt)
        return Response.json({ ...info, updatedAt: String(stamp) });
    }
    return response;
  };
  const rag = await publish();
  const query = { ...input, sourceKind: "document" as const };
  expect((await rag.retrieve(owner, query)).items.length).toBeGreaterThan(0);
  expect(searches).toBe(2);
  changes = 2;
  await expect(rag.retrieve(owner, query)).rejects.toMatchObject({
    status: 503,
  });
  expect(searches).toBe(4);
});
it("rejects a successful search response when its connection generation changes during retrieval", async () => {
  const fetchFixture = meili.fetch;
  meili.fetch = async (url, init) => {
    const response = await fetchFixture(url, init);
    if (
      String(url).endsWith("/search") &&
      String(init?.body).includes("Orchid")
    ) {
      await db
        .updateTable("search_settings")
        .set((eb) => ({ generation: eb("generation", "+", 1) }))
        .execute();
    }
    return response;
  };
  const rag = await publish();
  await expect(
    rag.retrieve(owner, { ...input, sourceKind: "document" }),
  ).rejects.toMatchObject({ status: 503 });
});

it("uses the highest-ranked authorized copy for every chunk of one file object", async () => {
  await db
    .updateTable("file_items")
    .set({
      owner_id: "u",
      ai_description_override: [section("Description"), section("Orchid")].join(
        "\n",
      ),
    })
    .where("id", "=", "g")
    .execute();
  const rag = await publish();
  const { items } = await rag.retrieve(owner, {
    ...input,
    sourceKind: "file",
    includeNeighbors: false,
  });
  expect(items).toHaveLength(1);
});
