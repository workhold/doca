import { afterEach, beforeEach, expect, it } from "vitest";
import { sql } from "kysely";
import { openTestDatabase } from "./database.js";
import {
  ensureSearchFallbackSchema,
  rebuildSearchFallbackIndex,
  syncSearchFallbackIndex,
  validateSearchFallbackSchema,
} from "@db/search-fallback.js";
import {
  postgresSearchQuery,
  searchQuery,
  searchTokens,
  tokenizeSearchText,
} from "@db/search-tokenizer.js";
import { databaseDriver, transact, type DB } from "@db/index.js";

let db: DB;
const now = () => new Date().toISOString();
const sqlite = () => databaseDriver(db) === "sqlite";

beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  await db
    .insertInto("users")
    .values({
      id: "u",
      login: "u",
      display_name: "U",
      password_hash: "x",
      admin: 1,
      status: "active",
      created_at: now(),
    })
    .execute();
});

afterEach(async () => {
  await db.destroy();
});

function resource(
  id: string,
  title: string,
  kind: "document" | "library" = "document",
) {
  return {
    id,
    kind,
    format: "rich_text",
    title,
    owner_id: "u",
    library_id: null,
    parent_id: null,
    access_mode: "custom",
    visibility: "public",
    version: 1,
    deleted_at: null,
    delete_batch: null,
    purged_at: null,
    created_at: now(),
    updated_at: now(),
    last_editor_id: null,
    last_edited_at: null,
    requests_enabled: 0,
    tree_order: 0,
    authz_revision: 1,
    history_readers: 0,
    discoverable: 1,
    public_role: "reader",
    content_bytes: 0,
    share_links_enabled: 0,
    page_width: "a4",
    cover_asset_id: null,
  } as const;
}

async function addDocument(id: string, title: string, text: string) {
  await db.insertInto("resources").values(resource(id, title)).execute();
  await db
    .insertInto("document_states")
    .values({
      resource_id: id,
      codec: "plain",
      checkpoint: "",
      checkpoint_seq: 0,
      seq: 0,
      text,
      updated_at: now(),
    })
    .execute();
}

async function matches(text: string) {
  const result = sqlite()
    ? await sql<{
        source_key: string;
      }>`select source_key from search_fts_docs where search_fts_docs match ${searchQuery(text)} order by source_key`.execute(
        db,
      )
    : await sql<{
        source_key: string;
      }>`select source_key from search_text_index where (title_tokens || body_tokens) @@ plainto_tsquery('simple', ${postgresSearchQuery(text)}) order by source_key`.execute(
        db,
      );
  return result.rows.map((row) => row.source_key);
}

function pending() {
  return db
    .selectFrom("search_fts_pending")
    .selectAll()
    .orderBy("source_key")
    .execute();
}

it("coalesces edits and refreshes the indexed body after state changes and deletions", async () => {
  await addDocument("r", "中文标题", "这是中文搜索测试");
  expect(await pending()).toEqual([
    { source_kind: "document", source_key: "r" },
  ]);
  await syncSearchFallbackIndex(db);
  expect(await matches("搜索测试")).toEqual(["r"]);

  await db
    .updateTable("document_states")
    .set({ text: "完全不同的内容" })
    .where("resource_id", "=", "r")
    .execute();
  await syncSearchFallbackIndex(db);
  expect(await matches("搜索测试")).toEqual([]);
  expect(await matches("不同")).toEqual(["r"]);
  await db
    .deleteFrom("document_states")
    .where("resource_id", "=", "r")
    .execute();
  await syncSearchFallbackIndex(db);
  expect(await matches("不同")).toEqual([]);
  expect(await matches("中文标题")).toEqual(["r"]);
});

it("updates and removes only the dirty source, including when the caller rolls back", async () => {
  await addDocument("r1", "Alpha", "First");
  await addDocument("r2", "Beta", "Second");
  await syncSearchFallbackIndex(db);
  // An explicit rebuild would overwrite this sentinel with the canonical body.
  if (sqlite())
    await sql`update search_fts_docs set body_tokens='sentinel' where source_key='r2'`.execute(
      db,
    );
  else
    await sql`update search_text_index set body_text='sentinel' where source_key='r2'`.execute(
      db,
    );
  await db
    .updateTable("document_states")
    .set({ text: "Changed" })
    .where("resource_id", "=", "r1")
    .execute();
  expect(await pending()).toEqual([
    { source_kind: "document", source_key: "r1" },
  ]);
  await expect(
    transact(db, async (tx) => {
      await syncSearchFallbackIndex(tx);
      throw new Error("rollback");
    }),
  ).rejects.toThrow("rollback");
  expect(await pending()).toEqual([
    { source_kind: "document", source_key: "r1" },
  ]);
  expect(await matches("Changed")).toEqual([]);
  await syncSearchFallbackIndex(db);
  expect(await matches("Changed")).toEqual(["r1"]);
  await db
    .deleteFrom("document_states")
    .where("resource_id", "=", "r1")
    .execute();
  await db.deleteFrom("resources").where("id", "=", "r1").execute();
  await syncSearchFallbackIndex(db);
  expect(await matches("Alpha")).toEqual([]);
  expect(await matches("sentinel")).toEqual(["r2"]);
  await rebuildSearchFallbackIndex(db);
  expect(await matches("sentinel")).toEqual([]);
  expect(await matches("Second")).toEqual(["r2"]);
});

it("drains a backlog of ordinary libraries while excluding knowledge books", async () => {
  for (let i = 0; i < 3; i++)
    await db
      .insertInto("resources")
      .values(
        Array.from({ length: 50 }, (_, n) =>
          resource(`lib${i * 50 + n}`, "Library", "library"),
        ),
      )
      .execute();
  await db
    .insertInto("knowledge_books")
    .values({
      id: "lib0",
      revision: 1,
      configuration: "{}",
      published_release_id: null,
      created_at: now(),
      updated_at: now(),
    })
    .execute();
  await syncSearchFallbackIndex(db);
  expect(await pending()).toEqual([]);
  const ids = await matches("Library");
  expect(ids).toHaveLength(149);
  expect(ids).not.toContain("lib0");
  await db
    .updateTable("resources")
    .set({ title: "Renamed" })
    .where("id", "=", "lib1")
    .execute();
  expect(await pending()).toEqual([
    { source_kind: "library", source_key: "lib1" },
  ]);
  await syncSearchFallbackIndex(db);
  expect(await matches("Renamed")).toEqual(["lib1"]);
});

async function addFileCopies() {
  const at = now();
  await db
    .insertInto("storage_profiles")
    .values({ id: "p", active: 1, created_at: at })
    .execute();
  await db
    .insertInto("file_storage_objects")
    .values({
      id: "o",
      profile_id: "p",
      object_key: "object",
      sha256: "hash",
      size: 1,
      mime: "text/plain",
      category: "text",
      ai_description: null,
      ai_status: "done",
      ai_model: null,
      ai_generated_at: null,
      created_at: at,
    })
    .execute();
  await db
    .insertInto("file_items")
    .values(
      ["f", "g"].map((id) => ({
        id,
        storage_namespace: "host",
        owner_id: "u",
        parent_type: "system" as const,
        parent_id: "root",
        storage_object_id: "o",
        name: "Shared notes.txt",
        mime: "text/plain",
        size: 1,
        metadata: "{}",
        ai_description_override: null,
        locked: 0,
        version: 1,
        created_at: at,
        updated_at: at,
        deleted_at: null,
        delete_batch: null,
      })),
    )
    .execute();
}

it("finds shared files by base name, full filename or extension", async () => {
  await addFileCopies();
  await syncSearchFallbackIndex(db);
  expect(await matches("notes")).toEqual(["f", "g"]);
  expect(await matches("notes.txt")).toEqual(["f", "g"]);
  expect(await matches("txt")).toEqual(["f", "g"]);
});

it("invalidates a library and only its attached files on book binding and removal", async () => {
  await db
    .insertInto("resources")
    .values([
      resource("lib", "Atlas", "library"),
      resource("other", "Atlas", "library"),
    ])
    .execute();
  await addFileCopies();
  // Both copies share a storage object. Only f is attached to the library.
  await db
    .updateTable("file_items")
    .set({ parent_type: "document", parent_id: "lib" })
    .where("id", "=", "f")
    .execute();
  await syncSearchFallbackIndex(db);
  expect(await matches("Atlas")).toEqual(["lib", "other"]);
  expect(await matches("Shared")).toEqual(["f", "g"]);
  const affected = [
    { source_kind: "file", source_key: "f" },
    { source_kind: "library", source_key: "lib" },
  ];
  await db
    .insertInto("knowledge_books")
    .values({
      id: "lib",
      revision: 1,
      configuration: "{}",
      published_release_id: null,
      created_at: now(),
      updated_at: now(),
    })
    .execute();
  expect(await pending()).toEqual(affected);
  await syncSearchFallbackIndex(db);
  expect(await matches("Atlas")).toEqual(["other"]);
  expect(await matches("Shared")).toEqual(["g"]);
  await db
    .updateTable("knowledge_books")
    .set({ revision: 2 })
    .where("id", "=", "lib")
    .execute();
  expect(await pending()).toEqual([]);
  await db.deleteFrom("knowledge_books").where("id", "=", "lib").execute();
  expect(await pending()).toEqual(affected);
  await syncSearchFallbackIndex(db);
  expect(await matches("Atlas")).toEqual(["lib", "other"]);
  expect(await matches("Shared")).toEqual(["f", "g"]);
});

it("refreshes all file references when extraction, object description or file status changes", async () => {
  const at = now();
  await addFileCopies();
  await syncSearchFallbackIndex(db);
  await db
    .insertInto("file_extracts")
    .values({
      storage_object_id: "o",
      status: "ready",
      result: JSON.stringify({ parts: [{ type: "text", text: "秘密关键字" }] }),
      error: null,
      updated_at: at,
    })
    .execute();
  expect(await pending()).toEqual(
    ["f", "g"].map((source_key) => ({ source_kind: "file", source_key })),
  );
  await syncSearchFallbackIndex(db);
  expect(await matches("秘密")).toEqual(["f", "g"]);
  await db
    .updateTable("file_extracts")
    .set({ status: "failed" })
    .where("storage_object_id", "=", "o")
    .execute();
  await db
    .updateTable("file_storage_objects")
    .set({ ai_description: "Description" })
    .where("id", "=", "o")
    .execute();
  await syncSearchFallbackIndex(db);
  expect(await matches("秘密")).toEqual([]);
  expect(await matches("Description")).toEqual(["f", "g"]);
  await db
    .deleteFrom("file_extracts")
    .where("storage_object_id", "=", "o")
    .execute();
  expect(await pending()).toHaveLength(2);
  await db
    .updateTable("file_items")
    .set({ deleted_at: at })
    .where("id", "=", "g")
    .execute();
  await syncSearchFallbackIndex(db);
  expect(await matches("Description")).toEqual(["f"]);
});

it("refuses to resume after a trigger has been removed or disabled", async () => {
  if (sqlite()) await sql`drop trigger search_fts_states_ad`.execute(db);
  else
    await sql`alter table document_states disable trigger search_fts_states`.execute(
      db,
    );
  await expect(validateSearchFallbackSchema(db)).rejects.toThrow(
    /search_fts_states/,
  );
  await expect(ensureSearchFallbackSchema(db)).rejects.toThrow(
    /search_fts_states/,
  );
});

it.skipIf(!process.env.DOCA_TEST_POSTGRES)(
  "rejects a same-name GIN index on the wrong expression",
  async () => {
    await sql`drop index search_text_index_combined_gin`.execute(db);
    await sql`create index search_text_index_combined_gin on search_text_index using gin(body_tokens)`.execute(
      db,
    );
    await expect(validateSearchFallbackSchema(db)).rejects.toThrow(
      /search_text_index_combined_gin/,
    );
    await expect(ensureSearchFallbackSchema(db)).rejects.toThrow(
      /search_text_index_combined_gin/,
    );
  },
);

it.skipIf(process.env.DOCA_TEST_POSTGRES)(
  "preserves both SQLite identities when two keys share a rowid range",
  async () => {
    // Aa and BB have equal 31-based string hashes. Neither may mask the other.
    await addDocument("Aa", "Alpha", "First");
    await addDocument("BB", "Beta", "Second");
    await syncSearchFallbackIndex(db);
    async function indexed() {
      return (
        await sql<{
          rowid: number;
          source_key: string;
          body_tokens: string;
        }>`select rowid,source_key,body_tokens from search_fts_docs order by source_key`.execute(
          db,
        )
      ).rows;
    }
    const original = await indexed();
    expect(original).toHaveLength(2);
    expect(original[0]!.rowid).toBeGreaterThan(1);
    expect(original[1]!.rowid).toBe(original[0]!.rowid + 1);
    await db
      .updateTable("document_states")
      .set({ text: "Changed" })
      .where("resource_id", "=", "Aa")
      .execute();
    await syncSearchFallbackIndex(db);
    const changed = await indexed();
    expect(changed[1]).toEqual(original[1]);
    expect(await matches("Changed")).toEqual(["Aa"]);
    await rebuildSearchFallbackIndex(db);
    expect(await indexed()).toEqual(changed);
    await db
      .deleteFrom("document_states")
      .where("resource_id", "=", "Aa")
      .execute();
    await db.deleteFrom("resources").where("id", "=", "Aa").execute();
    await syncSearchFallbackIndex(db);
    expect(await indexed()).toEqual([original[1]]);
    // The surviving key must still be found past the newly freed slot.
    await db
      .updateTable("document_states")
      .set({ text: "Final" })
      .where("resource_id", "=", "BB")
      .execute();
    await syncSearchFallbackIndex(db);
    expect(await matches("Second")).toEqual([]);
    expect(await matches("Final")).toEqual(["BB"]);
    expect(await indexed()).toHaveLength(1);
  },
);

for (const operation of ["update", "delete"] as const) {
  it.skipIf(process.env.DOCA_TEST_POSTGRES)(
    `clears all duplicate SQLite entries on ${operation} without removing a colliding key`,
    async () => {
      await addDocument("Aa", "Alpha", "Original");
      await addDocument("BB", "Beta", "Independent");
      await syncSearchFallbackIndex(db);
      // Aa and BB occupy the first two slots in one range. Simulate a stale
      // extra entry for Aa in that same range without modifying its source.
      await sql`insert into search_fts_docs(rowid,source_kind,source_key,title_tokens,body_tokens)
        select rowid+2,source_kind,source_key,title_tokens,'stale'
        from search_fts_docs where source_kind='document' and source_key='Aa'`.execute(
        db,
      );
      expect(await matches("Alpha")).toEqual(["Aa", "Aa"]);
      if (operation === "update") {
        await db
          .updateTable("document_states")
          .set({ text: "Fresh" })
          .where("resource_id", "=", "Aa")
          .execute();
      } else {
        await db
          .deleteFrom("document_states")
          .where("resource_id", "=", "Aa")
          .execute();
        await db.deleteFrom("resources").where("id", "=", "Aa").execute();
      }
      await syncSearchFallbackIndex(db);
      expect(await matches("Independent")).toEqual(["BB"]);
      expect(await matches("Alpha")).toEqual(
        operation === "update" ? ["Aa"] : [],
      );
      expect(await matches("Fresh")).toEqual(
        operation === "update" ? ["Aa"] : [],
      );
      expect(await matches("Original")).toEqual([]);
      expect(await matches("stale")).toEqual([]);
    },
  );
}

it("retains dotted filename terms in order but ignores bare punctuation", () => {
  expect(tokenizeSearchText("Notes.TXT ... notes.txt")).toBe(
    "notes txt notes txt",
  );
  expect(searchTokens("Notes.TXT ... notes.txt")).toEqual(["notes", "txt"]);
  expect(searchTokens("... !?")).toEqual([]);
});

it("keeps complete indexed text and term frequency separate from bounded queries", () => {
  const terms = Array.from({ length: 60 }, (_, i) => `word${i}`);
  const text = `中文 中文 ${terms.join(" ")} 最后的正文标记`;
  const indexed = tokenizeSearchText(text).split(" ");
  expect(indexed.slice(0, 4)).toEqual(["中", "文", "中", "文"]);
  expect(indexed.slice(4, 64)).toEqual(terms);
  expect(indexed.at(-1)).toBe("记");
  expect(searchTokens(text)).toEqual(["中", "文", ...terms.slice(0, 30)]);
  expect(postgresSearchQuery("中文 搜索")).toBe("中 文 搜 索");
});
