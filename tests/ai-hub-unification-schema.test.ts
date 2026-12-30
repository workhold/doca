import { expect, it } from "vitest";
import { createSchema, validateSchema } from "@db/create-schema.js";
import { openTestDatabase } from "./database.js";

const tables = [
  "ai_hub_connections",
  "ai_hub_models",
  "ai_hub_services",
  "ai_hub_policies",
  "ai_hub_imports",
] as const;
const pg = !!process.env.DOCA_TEST_POSTGRES;

it.skipIf(pg)("installs the writable AI Hub model boundary without touching legacy settings", async () => {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  try {
    const legacy = {
      id: "ai",
      revision: 7,
      config: JSON.stringify({ defaultModel: "legacy", vendors: [] }),
    };
    await db.insertInto("account_settings").values(legacy).execute();

    await createSchema(db);
    await Promise.all([createSchema(db), createSchema(db)]);
    await validateSchema(db);

    for (const table of tables)
      expect(
        await (db as any)
          .selectFrom("sqlite_master")
          .select("name")
          .where("name", "=", table)
          .executeTakeFirst(),
      ).toEqual({ name: table });

    expect(
      await db.selectFrom("account_settings").selectAll().where("id", "=", "ai").executeTakeFirst(),
    ).toEqual(legacy);

    await db
      .insertInto("ai_hub_connections")
      .values({
        id: "connection-1",
        name: "Local gateway",
        source: "gateway",
        provider_family: "compatible",
        gateway_kind: "litellm",
        protocol: "openai_compatible",
        protocol_revision: 1,
        origin: "http://127.0.0.1:4000",
        base_path: "/v1",
        credential_ref: null,
        enabled: 1,
        revision: 1,
        archived_at: null,
        payload_hash: "a".repeat(64),
        created_at: "2026-12-30T00:00:00Z",
        updated_at: "2026-12-30T00:00:00Z",
      })
      .execute();
    await db
      .insertInto("ai_hub_models")
      .values({
        id: "model-1",
        connection_id: "connection-1",
        upstream_model: "embedding-small",
        alias: "Embedding Small",
        capabilities_json: JSON.stringify(["embedding"]),
        dimensions: 512,
        context_limit: 8192,
        max_output: null,
        input_rate: 0,
        output_rate: 0,
        image_rate: null,
        pdf_enabled: 0,
        member_selectable: 0,
        enabled: 1,
        revision: 1,
        archived_at: null,
        created_at: "2026-12-30T00:00:00Z",
        updated_at: "2026-12-30T00:00:00Z",
      })
      .execute();
    await expect(
      db
        .insertInto("ai_hub_models")
        .values({
          id: "model-2",
          connection_id: "connection-1",
          upstream_model: "embedding-small",
          alias: "Duplicate",
          capabilities_json: "[]",
          dimensions: null,
          context_limit: null,
          max_output: null,
          input_rate: null,
          output_rate: null,
          image_rate: null,
          pdf_enabled: 0,
          member_selectable: 0,
          enabled: 1,
          revision: 1,
          archived_at: null,
          created_at: "2026-12-30T00:00:00Z",
          updated_at: "2026-12-30T00:00:00Z",
        })
        .execute(),
    ).rejects.toThrow(/unique/i);

    await db
      .insertInto("ai_hub_slots")
      .values({
        slot: "image_generation",
        model_id: null,
        revision: 1,
        updated_at: "2026-12-30T00:00:00Z",
      })
      .execute();
    await db
      .insertInto("ai_hub_slots")
      .values({
        slot: "embedding",
        model_id: null,
        hub_model_id: "model-1",
        revision: 1,
        updated_at: "2026-12-30T00:00:00Z",
      })
      .execute();
    expect(
      await db.selectFrom("ai_hub_slots").select("slot").orderBy("slot").execute(),
    ).toEqual([{ slot: "embedding" }, { slot: "image_generation" }]);
  } finally {
    await db.destroy();
  }
});
