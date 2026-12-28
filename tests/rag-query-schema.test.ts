import { expect, it } from "vitest";
import { createSchema } from "@db/create-schema.js";
import { openTestDatabase } from "./database.js";

it("keeps query opt-in independent of retrieval and refuses loss of installed consent", async () => {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  try {
    const settings = () =>
      db
        .selectFrom("search_settings")
        .selectAll()
        .where("id", "=", "system")
        .executeTakeFirstOrThrow();
    const remove = () =>
      db.schema
        .alterTable("search_settings")
        .dropColumn("rag_query_enabled")
        .execute();
    expect(await settings()).toMatchObject({
      rag_enabled: 0,
      rag_query_enabled: 0,
      rerank_model_id: null,
    });
    await db
      .updateTable("search_settings")
      .set({ rag_enabled: 1, embedding_model_id: "selected", generation: 42 })
      .execute();
    const before = await settings();
    await db.schema
      .alterTable("schema_baseline")
      .dropColumn("structure_json")
      .execute();
    await remove();
    await createSchema(db);
    expect(await settings()).toEqual(before);
    await db
      .updateTable("search_settings")
      .set({ rag_query_enabled: 1 })
      .execute();
    await createSchema(db);
    expect(await settings()).toEqual({ ...before, rag_query_enabled: 1 });
    await remove();
    await expect(createSchema(db)).rejects.toThrow(
      /previously installed structure is missing/,
    );
    const actual = await settings();
    expect(actual).not.toHaveProperty("rag_query_enabled");
    expect(actual).toMatchObject({
      rag_enabled: 1,
      embedding_model_id: "selected",
      generation: 42,
    });
  } finally {
    await db.destroy();
  }
});
