import { expect, it } from "vitest";
import { createSchema, validateSchema } from "@db/create-schema.js";
import { openTestDatabase, testTableColumns } from "./database.js";

const tables = [
  "ai_hub_slots",
  "ai_hub_catalog",
  "ai_hub_credentials",
] as const;

it("installs empty AI Hub tables without rewriting model settings, then guards the installed footprint", async () => {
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
    expect(
      (await names()).filter((name) => name.startsWith("ai_hub_")),
    ).toEqual([]);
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
