import { afterEach, beforeEach, expect, it } from "vitest";
import { sql } from "kysely";
import { databaseDriver, transact, type DB, type Resource } from "@db/index.js";
import {
  rebuildSearchFallbackIndex,
  syncSearchFallbackIndex,
} from "@db/search-fallback.js";
import {
  queryResourcePage,
  type ResourceQuery,
} from "@core/modules/resources/queries.js";
import { openTestDatabase } from "./database.js";

let db: DB;
const actor = { id: "owner", display_name: "Owner", admin: 0 };
const at = "2026-01-01T00:00:00.000Z";

beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  await db
    .insertInto("users")
    .values(
      [actor.id, "other"].map((id) => ({
        id,
        login: id,
        display_name: id,
        password_hash: "x",
        admin: 0,
        status: "active",
        created_at: at,
      })),
    )
    .execute();
});

afterEach(async () => {
  await db.destroy();
});

function resource(id: string, title: string): Resource {
  return {
    id,
    title,
    kind: "document",
    format: "rich_text",
    owner_id: actor.id,
    library_id: null,
    parent_id: null,
    access_mode: "custom",
    visibility: "invited",
    version: 1,
    deleted_at: null,
    delete_batch: null,
    created_at: at,
    updated_at: at,
  };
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
      updated_at: at,
    })
    .execute();
}

async function ids(q: string, options: ResourceQuery = {}) {
  const page = await queryResourcePage(db, actor, { ...options, q });
  return page.items.map((row) => row.id);
}

// Observe the actual blocker instead of sleeping and assuming worker timing.
async function waitForBlockedWorker(tx: DB) {
  await expect
    .poll(async () => {
      const { rows } = await sql<{ blocked: boolean }>`
      select exists(select from pg_locks
        where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))) as blocked`.execute(
        tx,
      );
      return rows[0]?.blocked;
    })
    .toBe(true);
}

it.skipIf(!process.env.DOCA_TEST_POSTGRES)(
  "commits other dirty keys before waiting for a locked key and returns fresh results",
  async () => {
    await addDocument("a", "Alpha", "before");
    await addDocument("b", "Beta", "before");
    await syncSearchFallbackIndex(db);
    await db.updateTable("document_states").set({ text: "changed" }).execute();
    let search!: Promise<string[]>;
    try {
      await db
        .transaction()
        .setIsolationLevel("read committed")
        .execute(async (tx) => {
          await sql`select from search_fts_pending where source_key='a' for update`.execute(
            tx,
          );
          search = ids("changed");
          await waitForBlockedWorker(tx);
          const { rows } = await sql<{ source_key: string }>`
          select source_key from search_text_index where body_text='changed'`.execute(
            tx,
          );
          expect(rows).toEqual([{ source_key: "b" }]);
        });
    } finally {
      await search;
    }
    expect((await search).sort()).toEqual(["a", "b"]);
    expect(
      await db.selectFrom("search_fts_pending").selectAll().execute(),
    ).toEqual([]);
  },
);

it.skipIf(!process.env.DOCA_TEST_POSTGRES)(
  "waits for the owner of a claimed edit without rewriting its committed row",
  async () => {
    await addDocument("doc", "Title", "latest");
    const indexedVersion = async (connection: DB) => {
      const { rows } = await sql<{ version: string }>`
        select xmin::text as version from search_text_index where source_key='doc'`.execute(
        connection,
      );
      return rows[0]!.version;
    };
    let search!: Promise<string[]>;
    let version: string;
    try {
      version = await transact(db, async (tx) => {
        await syncSearchFallbackIndex(tx);
        search = ids("latest");
        await waitForBlockedWorker(tx);
        return indexedVersion(tx);
      });
    } finally {
      await search;
    }
    expect(await search).toEqual(["doc"]);
    expect(await indexedVersion(db)).toBe(version);
  },
);

it.skipIf(!process.env.DOCA_TEST_POSTGRES)(
  "serializes a full rebuild with an uncommitted index refresh",
  async () => {
    await addDocument("doc", "Title", "latest");
    let rebuild: Promise<void> | undefined;
    try {
      await transact(db, async (tx) => {
        await syncSearchFallbackIndex(tx);
        rebuild = rebuildSearchFallbackIndex(db);
        await waitForBlockedWorker(tx);
        const { rows } = await sql<{ relation: string }>`
          select relation::regclass::text as relation from pg_locks
          where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))`.execute(
          tx,
        );
        expect(rows).toEqual([{ relation: "search_fts_pending" }]);
      });
    } finally {
      await rebuild;
    }
    expect(await ids("latest")).toEqual(["doc"]);
  },
);

it("ranks equal-length bodies by term frequency even when the weaker hit sorts first by id", async () => {
  await addDocument("a", "Notes", "orbit alpha beta gamma");
  await addDocument("z", "Notes", "orbit orbit orbit orbit");
  expect(await ids("ORBIT")).toEqual(["z", "a"]);
  if (databaseDriver(db) === "sqlite") {
    const { rows } = await sql<{ source_key: string; score: number }>`
      select source_key, bm25(search_fts_docs) as score from search_fts_docs
      where search_fts_docs match 'orbit' order by score asc
    `.execute(db);
    expect(rows.map((r) => r.source_key)).toEqual(["z", "a"]);
    expect(rows[0]!.score).toBeLessThan(rows[1]!.score);
  }
});

it("treats English query words as text, including literal query operators", async () => {
  await addDocument("plain", "Plans", "north south");
  await addDocument("literal", "Plans", "north or south");
  expect((await ids("NORTH SOUTH")).sort()).toEqual(["literal", "plain"]);
  expect(await ids("north OR south")).toEqual(["literal"]);
});

it("replaces terms at the end of a long body while matching other terms in its title", async () => {
  const prefix = Array.from({ length: 600 }, (_, i) => `word${i}`).join(" ");
  await addDocument("hit", "Release 标题", prefix + " 旧版 appendix");
  await addDocument("title", "Release 标题", "other");
  await addDocument("body", "Other", "旧版 appendix 新版");
  expect(await ids("release 旧版 appendix")).toEqual(["hit"]);
  await db
    .updateTable("document_states")
    .set({ text: prefix + " 新版 appendix" })
    .where("resource_id", "=", "hit")
    .execute();
  expect(await ids("release 旧版 appendix")).toEqual([]);
  expect(await ids("release 新版 appendix")).toEqual(["hit"]);
  expect(await ids("release 新版 appendix", { titleOnly: true })).toEqual([]);
});

it("refreshes renamed library titles and excludes private and body-only matches", async () => {
  await db
    .insertInto("resources")
    .values([
      { ...resource("lib", "年度 Atlas"), kind: "library" },
      {
        ...resource("hidden", "年度 Atlas"),
        kind: "library",
        owner_id: "other",
      },
    ])
    .execute();
  await addDocument("body", "Other", "年度 Atlas");
  const titleOnly = { titleOnly: true };
  expect(await ids("年度 Atlas", titleOnly)).toEqual(["lib"]);
  expect(await ids("年度 Atlas", { scope: "libraries" })).toEqual(["lib"]);
  expect(await ids("年度 Atlas", { kind: "library" })).toEqual(["lib"]);
  await db
    .updateTable("resources")
    .set({ title: "月度 Atlas" })
    .where("id", "=", "lib")
    .execute();
  expect(await ids("年度 Atlas", titleOnly)).toEqual([]);
  expect(await ids("月度 Atlas", { ...titleOnly, scope: "libraries" })).toEqual(
    ["lib"],
  );
});

it("uses only visible titles for a library tree containing closed documents", async () => {
  await db
    .insertInto("resources")
    .values({
      ...resource("catalogue", "Public library"),
      owner_id: "other",
      visibility: "public",
      kind: "library",
    })
    .execute();
  await addDocument("restricted", "Index title", "privateword");
  await db
    .updateTable("resources")
    .set({ library_id: "catalogue", owner_id: "other" })
    .where("id", "=", "restricted")
    .execute();
  const tree = { libraryId: "catalogue", includeAncestors: true };
  expect(await ids("Index", tree)).toEqual(["restricted"]);
  expect(await ids("privateword", tree)).toEqual([]);
});
