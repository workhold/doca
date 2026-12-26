import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { sql } from "kysely";
import { createSchema, CURRENT_SCHEMA_BASELINE } from "@db/create-schema.js";
import { createUser } from "@core/modules/identity/passwords.js";
import { openTestDatabase, testTableColumns } from "./database.js";

const additions = [
  "local_templates",
  "template_reviews",
  "template_sources",
  "template_checks",
] as const;
let db: Awaited<ReturnType<typeof openTestDatabase>>;
beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  const user = await createUser(
    db,
    {
      login: "template-schema-owner",
      displayName: "Retained owner",
      password: "isolated-template-schema-password",
    },
    { bootstrap: true },
  );
  await db
    .insertInto("document_templates")
    .values({
      id: crypto.randomUUID(),
      format: "markdown",
      title: "Old",
      content: "Unconverted",
      preview: "",
      created_by: user.id,
      created_at: "old",
      updated_at: "old",
    })
    .execute();
  await db
    .insertInto("sessions")
    .values({
      id: createHash("sha256").update("retained-browser-session").digest("hex"),
      user_id: user.id,
      expires_at: "2099-01-01T00:00:00.000Z",
    })
    .execute();
});
afterEach(async () => db.destroy());

async function priorFootprint() {
  const baseline = await db
    .selectFrom("schema_baseline")
    .selectAll()
    .executeTakeFirstOrThrow();
  const footprint = JSON.parse(baseline.structure_json!);
  for (const table of [...additions].reverse()) {
    await sql.raw(`drop table "${table}"`).execute(db);
    delete footprint[table];
  }
  await db
    .updateTable("schema_baseline")
    .set({ structure_json: JSON.stringify(footprint) })
    .execute();
}

it("adds empty template tables without altering browser rows or generation", async () => {
  await priorFootprint();
  const users = await db.selectFrom("users").selectAll().execute();
  const retained = await db
    .selectFrom("document_templates")
    .selectAll()
    .execute();
  const sessions = await db.selectFrom("sessions").selectAll().execute();
  await createSchema(db);
  await Promise.all([createSchema(db), createSchema(db)]);
  expect(await db.selectFrom("users").selectAll().execute()).toEqual(users);
  expect(
    await db.selectFrom("document_templates").selectAll().execute(),
  ).toEqual(retained);
  expect(await db.selectFrom("sessions").selectAll().execute()).toEqual(
    sessions,
  );
  for (const table of additions)
    expect(await db.selectFrom(table).selectAll().execute()).toEqual([]);
  expect(
    (
      await db
        .selectFrom("schema_baseline")
        .select("id")
        .executeTakeFirstOrThrow()
    ).id,
  ).toBe(CURRENT_SCHEMA_BASELINE);
});

it("rejects unknown structure before adding template tables", async () => {
  await priorFootprint();
  await sql`create table retained_unknown_template (id text primary key)`.execute(
    db,
  );
  const baseline = await db.selectFrom("schema_baseline").selectAll().execute();
  await expect(createSchema(db)).rejects.toThrow("retained_unknown_template");
  const names = (await testTableColumns(db)).map((table) => table.name);
  for (const table of additions) expect(names).not.toContain(table);
  expect(await db.selectFrom("schema_baseline").selectAll().execute()).toEqual(
    baseline,
  );
});

it("stops on loss of an installed review table", async () => {
  await sql.raw("drop table template_reviews").execute(db);
  await expect(createSchema(db)).rejects.toThrow("template_reviews");
});

it("adds a nullable language without rewriting previous v2 mappings, templates or check state", async () => {
  const owner = await db
    .selectFrom("users")
    .select("id")
    .executeTakeFirstOrThrow();
  const row = {
    id: crypto.randomUUID(),
    owner_id: owner.id,
    state: "published" as const,
    format: "markdown" as const,
    title: "Same title",
    category: "",
    summary: "",
    content: '"# Preserved"',
    preview: "",
    revision: 3,
    updated_at: "old",
  };
  await db.insertInto("local_templates").values(row).execute();
  const source = {
    source_id: "ae8514cb-80a1-4b03-98ee-57cd77e755b1",
    template_id: row.id,
    edition: 1,
    digest: "a".repeat(64),
  };
  await db
    .insertInto("template_sources")
    .values({ ...source, locale: null })
    .execute();
  const prior = {
    id: "official",
    manifest: null,
    checked_at: "2026-01-01T00:00:00.000Z",
    failed: 1,
  };
  await db.insertInto("template_checks").values(prior).execute();
  const baseline = await db
    .selectFrom("schema_baseline")
    .selectAll()
    .executeTakeFirstOrThrow();
  const footprint = JSON.parse(baseline.structure_json!);
  footprint.template_sources = footprint.template_sources.filter(
    (v: string) => v !== "locale",
  );
  await sql`alter table template_sources drop column locale`.execute(db);
  await db
    .updateTable("schema_baseline")
    .set({ structure_json: JSON.stringify(footprint) })
    .execute();
  await Promise.all([createSchema(db), createSchema(db)]);
  await createSchema(db);
  expect(await db.selectFrom("template_sources").selectAll().execute()).toEqual(
    [{ ...source, locale: null }],
  );
  expect(await db.selectFrom("local_templates").selectAll().execute()).toEqual([
    row,
  ]);
  expect(await db.selectFrom("template_checks").selectAll().execute()).toEqual([
    prior,
  ]);
  await sql`alter table template_sources drop column locale`.execute(db);
  await expect(createSchema(db)).rejects.toThrow("locale");
});
