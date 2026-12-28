import { afterEach, beforeEach, expect, it } from "vitest";
import Sqlite from "better-sqlite3";
import { Kysely, SqliteDialect, sql } from "kysely";
import { createSchema, validateSchema } from "@db/create-schema.js";
import {
  databaseDriver,
  registerDriver,
  type DB,
  type Schema,
} from "@db/index.js";
import { openTestDatabase } from "./database.js";

let db: DB;
let sqlite: Sqlite.Database;
const pg = !!process.env.DOCA_TEST_POSTGRES;

beforeEach(async () => {
  if (pg) {
    db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  } else {
    sqlite = new Sqlite(":memory:");
    db = new Kysely<Schema>({
      dialect: new SqliteDialect({ database: sqlite }),
    });
    registerDriver(db, "sqlite");
    await createSchema(db);
  }
});
afterEach(async () => {
  await db?.destroy();
});

// SQLite protects FTS internals from ordinary DDL. Simulate a damaged file
// only in this disposable in-memory fixture, then restore driver protections.
function damageShadow(ddl: string) {
  sqlite.unsafeMode(true);
  try {
    sqlite.exec(ddl);
  } finally {
    sqlite.unsafeMode(false);
  }
}

async function triggers() {
  if (databaseDriver(db) === "sqlite")
    return (
      await sql`select name, sql, rowid from sqlite_schema
      where type='trigger' order by name`.execute(db)
    ).rows;
  return (
    await sql`select t.tgname, t.oid from pg_trigger t
    join pg_class c on c.oid=t.tgrelid
    where c.relnamespace=current_schema()::regnamespace and not t.tgisinternal
    order by t.tgname`.execute(db)
  ).rows;
}

it("preserves installed search objects on repeated and concurrent startup", async () => {
  const original = await triggers();
  expect(original.length).toBeGreaterThan(0);
  await validateSchema(db);
  await Promise.all([createSchema(db), createSchema(db)]);
  await createSchema(db);
  await validateSchema(db);
  expect(await triggers()).toEqual(original);
}, 30000);

it("rejects a missing installed search index without changing the schema footprint", async () => {
  const footprint = () =>
    db.selectFrom("schema_baseline").selectAll().execute();
  const before = await footprint();
  await db.schema
    .dropTable(pg ? "search_text_index" : "search_fts_docs")
    .execute();
  await expect(validateSchema(db)).rejects.toThrow(/search|fts/i);
  await expect(createSchema(db)).rejects.toThrow(/search|fts/i);
  expect(await footprint()).toEqual(before);
  await expect(validateSchema(db)).rejects.toThrow(/search|fts/i);
});

it.skipIf(pg)(
  "does not accept a similarly named table in place of a shadow table",
  async () => {
    damageShadow("drop table search_fts_docs_idx");
    await sql`create table searchXftsXdocsXidx (id integer)`.execute(db);
    await expect(validateSchema(db)).rejects.toThrow(/search|fts/i);
    await sql`drop table searchXftsXdocsXidx`.execute(db);
    await expect(validateSchema(db)).rejects.toThrow(/search|fts/i);
    await expect(createSchema(db)).rejects.toThrow(/search|fts/i);
  },
);

it.skipIf(pg)("rejects a shadow table with a damaged definition", async () => {
  damageShadow("alter table search_fts_docs_config add column unexpected text");
  await expect(validateSchema(db)).rejects.toThrow(/search|fts/i);
  await expect(createSchema(db)).rejects.toThrow(/search|fts/i);
});

it.skipIf(!pg)("rejects a changed PostgreSQL vector definition", async () => {
  await sql`alter table search_text_index alter column body_tokens drop expression`.execute(
    db,
  );
  await expect(validateSchema(db)).rejects.toThrow(/search|fts/i);
  await expect(createSchema(db)).rejects.toThrow(/search|fts/i);
});

it("rejects wrong-dialect names as unknown business tables", async () => {
  const unexpected = pg ? "search_fts_docs_data" : "search_text_index";
  await db.schema.createTable(unexpected).addColumn("id", "text").execute();
  await expect(createSchema(db)).rejects.toThrow(unexpected);
});
