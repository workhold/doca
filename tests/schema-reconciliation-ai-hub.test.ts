import { expect, it } from "vitest";
import { sql } from "kysely";
import { databaseDriver } from "@db/transactions.js";
import { createSchema, validateSchema } from "@db/create-schema.js";
import { openTestDatabase, testTableColumns } from "./database.js";

const pg = !!process.env.DOCA_TEST_POSTGRES;

const tables = [
  "ai_hub_embedding_rebuilds",
  "ai_hub_slots",
  "ai_hub_catalog",
  "ai_hub_credentials",
] as const;

it.skipIf(pg)("installs empty AI Hub tables without rewriting model settings, then guards the installed footprint", async () => {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  try {
    const names = async () =>
      (await testTableColumns(db)).map((table) => table.name);
    const empty = async () => {
      expect(await names()).toEqual(expect.arrayContaining([...tables]));
      for (const table of tables)
        expect(await db.selectFrom(table).selectAll().execute()).toEqual([]);
    };
    await empty();
    const ai = {
      id: "ai",
      revision: 24,
      config: JSON.stringify({
        defaultModel: "original",
        vendors: [{ id: "provider", apiKey: "fixture-only" }],
        models: [{ id: "original", vendorId: "provider" }],
      }),
    };
    await db.insertInto("account_settings").values(ai).execute();
    await db
      .updateTable("search_settings")
      .set({
        embedding_model_id: "embed",
        rerank_model_id: "rank",
        chunk_index_version: "v2-previous",
        rag_enabled: 1,
        generation: 51,
      })
      .execute();
    const search = () =>
      db.selectFrom("search_settings").selectAll().executeTakeFirstOrThrow();
    const before = await search();
    const unchanged = async () => {
      expect(
        await db
          .selectFrom("account_settings")
          .selectAll()
          .where("id", "=", "ai")
          .executeTakeFirst(),
      ).toEqual(ai);
      expect(await search()).toEqual(before);
    };

    // Model the preceding generation's recorded footprint, including all existing tables.
    const baseline = await db
      .selectFrom("schema_baseline")
      .selectAll()
      .executeTakeFirstOrThrow();
    const old = JSON.parse(baseline.structure_json!);
    for (const table of tables) {
      delete old[table];
      await db.schema.dropTable(table).execute();
    }
    await db
      .updateTable("schema_baseline")
      .set({ structure_json: JSON.stringify(old) })
      .execute();
    await db.schema.createTable("unreviewed").addColumn("id", "text").execute();
    await expect(createSchema(db)).rejects.toThrow(/unknown table/);
    expect((await names()).filter((name) => tables.includes(name as (typeof tables)[number]))).toEqual([]);
    await unchanged();
    await db.schema.dropTable("unreviewed").execute();
    await Promise.all([createSchema(db), createSchema(db)]);
    await validateSchema(db);
    await empty();
    await unchanged();
    expect(
      await db.selectFrom("schema_baseline").selectAll().executeTakeFirst(),
    ).toEqual(baseline);

    const unbound = {
      slot: "chat",
      model_id: null,
      hub_model_id: null,
      revision: 3,
      updated_at: "2026-12-29T00:00:00Z",
    };
    await expect(
      db
        .insertInto("ai_hub_slots")
        .values({ ...unbound, model_id: "missing" })
        .execute(),
    ).rejects.toThrow(/foreign key/i);
    await db.insertInto("ai_hub_slots").values(unbound).execute();
    await createSchema(db);
    expect(await db.selectFrom("ai_hub_slots").selectAll().execute()).toEqual([
      unbound,
    ]);
    await db.schema.dropTable("ai_hub_slots").execute();
    await expect(createSchema(db)).rejects.toThrow(
      /previously installed structure is missing/,
    );
    expect(await names()).not.toContain("ai_hub_slots");
    await unchanged();
  } finally {
    await db.destroy();
  }
});

it("rolls back an interrupted embedding journal install and preserves an unresolved swap across startup", async ({
  onTestFinished,
}) => {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  onTestFinished(() => db.destroy());
  const journal = "ai_hub_embedding_rebuilds";
  const now = "2026-12-30T00:00:00Z";
  const slot = {
    slot: "embedding",
    model_id: null,
    hub_model_id: null,
    revision: 8,
    updated_at: now,
  };
  await db.insertInto("ai_hub_slots").values(slot).execute();
  const footprint = () =>
    db.selectFrom("schema_baseline").selectAll().executeTakeFirstOrThrow();
  const current = await footprint();
  const prior = JSON.parse(current.structure_json!);
  expect(prior[journal]).toContain("swap_task_uid");
  delete prior[journal];
  await db.schema.dropTable(journal).execute();
  await db
    .updateTable("schema_baseline")
    .set({ structure_json: JSON.stringify(prior) })
    .execute();
  const previous = await footprint();

  // Fail the final footprint write, after the reconciler has created and checked the table.
  const pg = databaseDriver(db) === "postgres";
  if (pg) {
    await sql`create function interrupt_install() returns trigger language plpgsql as $$
      begin raise exception 'interrupted journal install'; end $$`.execute(db);
    await sql`create trigger interrupt_install before update of structure_json on schema_baseline
      for each row execute function interrupt_install()`.execute(db);
  } else {
    await sql`create temp trigger interrupt_install before update of structure_json on schema_baseline
      begin select raise(abort, 'interrupted journal install'); end`.execute(
      db,
    );
  }
  await expect(createSchema(db)).rejects.toThrow(/interrupted journal install/);
  expect((await testTableColumns(db)).some((t) => t.name === journal)).toBe(
    false,
  );
  expect(await footprint()).toEqual(previous);
  if (pg) {
    await sql`drop trigger interrupt_install on schema_baseline`.execute(db);
    await sql`drop function interrupt_install()`.execute(db);
  } else await sql`drop trigger interrupt_install`.execute(db);
  await Promise.all([createSchema(db), createSchema(db)]);
  await validateSchema(db);
  expect(await footprint()).toEqual(current);
  expect(await db.selectFrom(journal).selectAll().execute()).toEqual([]);
  expect(await db.selectFrom("ai_hub_slots").selectAll().execute()).toEqual([
    slot,
  ]);

  const operation = {
    id: "ambiguous",
    status: "ambiguous",
    active_key: "system",
    actor_id: "owner",
    lease_token: null,
    lease_until: null,
    old_model_id: null,
    old_fingerprint: null,
    target_model_id: "candidate",
    target_fingerprint: "v3-" + "a".repeat(64),
    dimensions: 512,
    target_version: "v3-" + "a".repeat(29),
    generation: 19,
    slot_revision: 8,
    endpoint_hash: "b".repeat(64),
    active_index: "active",
    staging_index: "staging",
    retained_index: null,
    swap_task_uid: 3_000_000_000,
    validation_json: "{}",
    swap_confirmed: 0,
    last_error: null,
    created_at: now,
    updated_at: now,
  };
  const insert = (id: string, active_key: string | null) =>
    db
      .insertInto(journal)
      .values({
        ...operation,
        id,
        active_key,
        status: active_key ? "queued" : "failed",
      })
      .execute();
  await db.insertInto(journal).values(operation).execute();
  await expect(insert("duplicate", "system")).rejects.toThrow(/unique/i);
  await expect(insert("alternate", "other")).rejects.toThrow(/check/i);
  await insert("history-1", null);
  await insert("history-2", null);
  await createSchema(db);
  const rows = await db.selectFrom(journal).selectAll().execute();
  expect(rows).toHaveLength(3);
  const active = rows.find((row) => row.active_key === "system")!;
  // pg returns int8 as a decimal string.
  expect({ ...active, swap_task_uid: Number(active.swap_task_uid) }).toEqual(
    operation,
  );
  await db.schema.dropTable(journal).execute();
  await expect(createSchema(db)).rejects.toThrow(
    /previously installed structure is missing/,
  );
  expect((await testTableColumns(db)).some((t) => t.name === journal)).toBe(
    false,
  );
});
