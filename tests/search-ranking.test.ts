import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openTestDatabase } from "./database.js";
import { randomUUID } from "node:crypto";
import { databaseDriver, type DB, type Schema } from "@db/index.js";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import { createApp } from "@server/app/create-app.js";
import { queryResourcePage } from "@core/modules/resources/queries.js";
import {
  rebuildKnowledge,
  searchKnowledgeChunks,
} from "@core/modules/knowledge/service.js";

let db: DB;
let actor: Actor;
const password = randomUUID();
const at = "2026-01-01T00:00:00.000Z";

function resource(id: string, title: string): Schema["resources"] {
  return {
    id,
    kind: "document",
    title,
    format: "rich_text",
    owner_id: actor.id,
    library_id: null,
    parent_id: null,
    access_mode: "custom",
    visibility: "public",
    version: 1,
    deleted_at: null,
    delete_batch: null,
    created_at: at,
    updated_at: at,
  };
}

beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  actor = {
    ...(await createUser(
      db,
      { login: "reader", displayName: "Reader", password },
      { bootstrap: true },
    )),
    admin: 1,
  };
});

afterEach(async () => {
  await db.destroy();
});

it("ranks before paginating and preserves date and id ordering across equal scores", async () => {
  const tied = Array.from({ length: 204 }, (_, i) => ({
    ...resource(
      "doc-" + i.toString().padStart(3, "0"),
      i < 120 ? "keyword keyword" : "keyword",
    ),
    updated_at: new Date(Date.parse(at) + Math.floor(i / 3)).toISOString(),
  }));
  // A stronger match must precede newer documents. Each timestamp also has
  // three tied rows, so at least one page boundary splits a complete tie.
  await db
    .insertInto("resources")
    .values([
      resource("best", "keyword keyword keyword keyword"),
      ...tied,
      {
        ...resource("second", "keyword keyword keyword"),
        updated_at: "2027-01-01T00:00:00.000Z",
      },
    ])
    .execute();
  for (const order of ["asc", "desc"]) {
    const input = { q: "keyword", order };
    const first = await queryResourcePage(db, actor, input);
    expect(first.total).toBe(206);
    expect(first.nextCursor).toBeTruthy();
    const second = await queryResourcePage(db, actor, {
      ...input,
      cursor: first.nextCursor!,
    });
    expect(second.nextCursor).toBeTruthy();
    const byOffset = await queryResourcePage(db, actor, { ...input, offset: 100 });
    expect(byOffset.items.map((r) => r.id)).toEqual(second.items.map((r) => r.id));
    const third = await queryResourcePage(db, actor, {
      ...input,
      cursor: second.nextCursor!,
    });
    expect(third.nextCursor).toBeNull();
    const continued = await queryResourcePage(db, actor, {
      ...input, offset: 100, cursor: byOffset.nextCursor!,
    });
    expect(continued.items.map((r) => r.id)).toEqual(third.items.map((r) => r.id));
    const expected = [...tied].sort(
      (a, b) =>
        b.title.length - a.title.length ||
        (order === "asc" ? 1 : -1) * a.updated_at.localeCompare(b.updated_at) ||
        a.id.localeCompare(b.id),
    );
    const ids = [first, second, third].flatMap((page) =>
      page.items.map((row) => row.id),
    );
    expect(ids).toEqual(["best", "second", ...expected.map((row) => row.id)]);
    expect(first.items[0]).not.toHaveProperty("cursorScore");
    const malformed = JSON.parse(
      Buffer.from(first.nextCursor!, "base64url").toString(),
    );
    malformed.value = JSON.stringify(["invalid-score", at]);
    await expect(
      queryResourcePage(db, actor, {
        ...input,
        cursor: Buffer.from(JSON.stringify(malformed)).toString("base64url"),
      }),
    ).rejects.toMatchObject({ status: 400 });
  }
});

it("finds library titles in listings, discovery and collections, excluding knowledge books", async () => {
  await db
    .updateTable("distribution_settings")
    .set({
      config: JSON.stringify({ publicModes: { library: "discover" } }),
    })
    .where("id", "=", "system")
    .execute();
  for (const id of ["library", "book"]) {
    await db
      .insertInto("resources")
      .values({ ...resource(id, "Atlas"), kind: "library" })
      .execute();
    await db
      .insertInto("resource_collections")
      .values({
        resource_kind: "library",
        resource_id: id,
        user_id: actor.id,
        created_at: at,
      })
      .execute();
  }
  // Even if a title was indexed before its book binding existed, the
  // listing must consult the current catalogue, including on discovery.
  const before = await queryResourcePage(db, actor, {
    titleOnly: true,
    q: "Atlas",
  });
  expect(before.items.map((row) => row.id).sort()).toEqual(["book", "library"]);
  await db
    .insertInto("knowledge_books")
    .values({
      id: "book",
      revision: 1,
      configuration: "{}",
      published_release_id: null,
      created_at: at,
      updated_at: at,
    })
    .execute();
  for (const input of [
    { titleOnly: true },
    { scope: "discover" },
    { scope: "collected" },
  ]) {
    const page = await queryResourcePage(db, actor, { ...input, q: "Atlas" });
    expect(
      page.items.map((row) => row.id),
      JSON.stringify(input),
    ).toEqual(["library"]);
  }
  expect((await queryResourcePage(db, actor, { q: "Atlas" })).items).toEqual(
    [],
  );
});

it("retains vector state on ACL-only changes and clears it for changed content", async () => {
  await db.insertInto("resources").values(resource("doc", "Title")).execute();
  await rebuildKnowledge(db, "document", "doc");
  const state = {
    vector_fingerprint: "model-v1",
    vector_synced_at: at,
    vector_error: "retry",
  };
  const chunk = () =>
    db
      .selectFrom("knowledge_chunks")
      .selectAll()
      .where("source_id", "=", "doc")
      .executeTakeFirstOrThrow();
  const original = await chunk();
  await db
    .updateTable("knowledge_chunks")
    .set(state)
    .where("id", "=", original.id)
    .execute();
  await db
    .updateTable("resources")
    .set({ visibility: "invited" })
    .where("id", "=", "doc")
    .execute();
  await rebuildKnowledge(db, "document", "doc");
  const refreshed = await chunk();
  expect(refreshed).toMatchObject({
    ...state,
    content_hash: original.content_hash,
  });
  expect(refreshed.acl_hash).not.toBe(original.acl_hash);
  await db
    .updateTable("resources")
    .set({ title: "Different" })
    .where("id", "=", "doc")
    .execute();
  await rebuildKnowledge(db, "document", "doc");
  expect(await chunk()).toMatchObject({
    vector_fingerprint: null,
    vector_synced_at: null,
    vector_error: null,
  });
});

it("scores title and body terms using the configured ranking function", async () => {
  await db
    .insertInto("resources")
    .values([resource("in-title", "Mission"), resource("in-body", "Archive")])
    .execute();
  await db
    .insertInto("document_states")
    .values(
      ["in-title", "in-body"].map((id) => ({
        resource_id: id,
        codec: "plain",
        checkpoint: "",
        checkpoint_seq: 0,
        seq: 0,
        text: id === "in-title" ? "archive notes" : "mission mission",
        updated_at: at,
      })),
    )
    .execute();
  const page = await queryResourcePage(db, actor, { q: "mission" });
  // SQLite gives title terms a 10:1 weight. PostgreSQL uses the default
  // ts_rank_cd density of the combined vector.
  expect(page.items.map((row) => row.id)).toEqual(
    databaseDriver(db) === "sqlite"
      ? ["in-title", "in-body"]
      : ["in-body", "in-title"],
  );
});

it("searches across file name and body without surfacing a book copy or stale chunks", async () => {
  await db
    .insertInto("resources")
    .values({ ...resource("book", "Atlas"), kind: "library" })
    .execute();
  await db
    .insertInto("storage_profiles")
    .values({ id: "profile", active: 0, created_at: at })
    .execute();
  await db
    .insertInto("file_storage_objects")
    .values({
      id: "archive",
      profile_id: "profile",
      object_key: "object",
      sha256: "0".repeat(64),
      size: 1,
      mime: "application/zip",
      ai_description: "轨道标记",
      created_at: at,
    })
    .execute();
  await db
    .insertInto("file_storage_objects")
    .values({
      id: "other",
      profile_id: "profile",
      object_key: "other",
      sha256: "1".repeat(64),
      size: 1,
      mime: "application/zip",
      created_at: at,
    })
    .execute();
  const item = {
    id: randomUUID(),
    owner_id: actor.id,
    parent_type: "system" as const,
    parent_id: "root",
    storage_object_id: "archive",
    name: "archive-plan.zip",
    mime: "application/zip",
    size: 1,
    metadata: "{}",
    ai_description_override: null,
    locked: 0,
    version: 1,
    created_at: at,
    updated_at: at,
    deleted_at: null,
    delete_batch: null,
  };
  const copyId = randomUUID();
  await db
    .insertInto("file_extracts")
    .values({
      storage_object_id: "archive",
      status: "ready",
      updated_at: at,
      error: null,
      result: JSON.stringify({
        parts: [{ type: "text", text: "正文".repeat(60) + " 末尾证据" }],
      }),
    })
    .execute();
  await db
    .insertInto("file_items")
    .values([
      item,
      { ...item, id: copyId, parent_type: "document", parent_id: "book" },
      // The one-character query must filter before taking the 150 newest hits.
      ...Array.from({ length: 151 }, (_, i) => ({
        ...item,
        id: randomUUID(),
        storage_object_id: "other",
        name: "other-" + i + ".zip",
        updated_at: "2027-01-01T00:00:00.000Z",
      })),
    ])
    .execute();
  expect((await rebuildKnowledge(db, "file", copyId)).chunks).toBeGreaterThan(
    0,
  );
  await db
    .insertInto("knowledge_books")
    .values({
      id: "book",
      revision: 1,
      configuration: "{}",
      published_release_id: null,
      created_at: at,
      updated_at: at,
    })
    .execute();
  const stale = await searchKnowledgeChunks(db, actor.id, "轨道标记");
  expect(stale.some((hit) => hit.sourceId === copyId)).toBe(false);
  const replace = vi.fn();
  await rebuildKnowledge(db, "file", copyId, {
    replace,
    search: async () => null,
  });
  expect(replace).toHaveBeenCalledWith([expect.any(String)], []);
  expect(
    await db
      .selectFrom("knowledge_chunks")
      .select("id")
      .where("source_id", "=", copyId)
      .execute(),
  ).toEqual([]);
  const origin = "http://localhost:39130";
  const app = await createApp(db, { origin });
  try {
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { host: "localhost:39130", origin },
      payload: { login: "reader", password },
    });
    expect(login.statusCode, login.body).toBe(200);
    const cookie = String(login.headers["set-cookie"]).split(";")[0]!;
    const search = async (q: string) => {
      const result = await app.inject({
        url: "/api/v1/files/search?q=" + encodeURIComponent(q),
        headers: { host: "localhost:39130", cookie },
      });
      expect(result.statusCode, result.body).toBe(200);
      return result.json().items;
    };
    expect(await search("!#$%")).toEqual([]);
    expect(await search("archive 末尾证据")).toMatchObject([{ id: item.id }]);
    expect(await search("轨")).toMatchObject([{ id: item.id }]);
    expect(await search("archive 轨道")).toMatchObject([
      { id: item.id, locations: [{ id: item.id }] },
    ]);
  } finally {
    await app.close();
  }
});
