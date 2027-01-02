import { expect, it } from "vitest";
import { currentSchemaTables } from "@db/introspection.js";
import { createSchema, validateSchema } from "@db/create-schema.js";
import { openTestDatabase, testTableColumns } from "./database.js";

const tables = [
  "ai_hub_connections",
  "ai_hub_models",
  "ai_hub_services",
  "ai_hub_policies",
  "ai_hub_imports",
] as const;
const connection = {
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
} as const;
const model = {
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
};

it("installs the writable AI Hub model boundary without touching legacy settings", async () => {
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

    const installed = new Set(
      (await testTableColumns(db)).map((table) => table.name),
    );
    for (const table of tables) expect(installed.has(table)).toBe(true);

    expect(
      await db
        .selectFrom("account_settings")
        .selectAll()
        .where("id", "=", "ai")
        .executeTakeFirst(),
    ).toEqual(legacy);

    await db.insertInto("ai_hub_connections").values(connection).execute();
    await db.insertInto("ai_hub_models").values(model).execute();
    await expect(
      db
        .insertInto("ai_hub_models")
        .values({ ...model, id: "model-2", alias: "Duplicate" })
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
      await db
        .selectFrom("ai_hub_slots")
        .select("slot")
        .orderBy("slot")
        .execute(),
    ).toEqual([{ slot: "embedding" }, { slot: "image_generation" }]);
  } finally {
    await db.destroy();
  }
});

it("adds nullable capability verification once, preserving pre-verification AI Hub rows and bindings", async ({
  onTestFinished,
}) => {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  onTestFinished(() => db.destroy());
  const column = "verified_capabilities_json";
  const field = async () =>
    (await currentSchemaTables(db))
      .find((t) => t.name === "ai_hub_models")!
      .columns.find((c) => c.name === column);
  const footprint = () =>
    db.selectFrom("schema_baseline").selectAll().executeTakeFirstOrThrow();
  const expected = await footprint();
  const metadata = {
    dataType: expect.stringMatching(/^text$/i),
    isNullable: true,
    hasDefaultValue: false,
  };
  expect(await field()).toMatchObject(metadata);

  // Model the installed b8e405ec footprint with no verification column.
  const old = JSON.parse(expected.structure_json!);
  expect(old.ai_hub_models).toContain(column);
  old.ai_hub_models = old.ai_hub_models.filter(
    (c: string) => c !== column && c !== "reasoning_enabled",
  );
  await db.schema
    .alterTable("ai_hub_models")
    .dropColumn("reasoning_enabled")
    .execute();
  await db.schema.alterTable("ai_hub_models").dropColumn(column).execute();
  const prior = JSON.stringify(old);
  await db
    .updateTable("schema_baseline")
    .set({ structure_json: prior })
    .execute();
  const previousModels = [
    model,
    {
      ...model,
      id: "model-2",
      upstream_model: "chat",
      capabilities_json: '["chat","vision"]',
      dimensions: null,
      enabled: 0,
      revision: 4,
    },
    {
      ...model,
      id: "model-3",
      upstream_model: "old",
      archived_at: model.updated_at,
      enabled: 0,
      revision: 5,
    },
  ];
  const binding = {
    slot: "embedding",
    model_id: null,
    hub_model_id: model.id,
    revision: 6,
    updated_at: model.updated_at,
  };
  await db.insertInto("ai_hub_connections").values(connection).execute();
  await db.insertInto("ai_hub_models").values(previousModels).execute();
  await db.insertInto("ai_hub_slots").values(binding).execute();
  const storedModels = () =>
    db.selectFrom("ai_hub_models").selectAll().orderBy("id").execute();

  // A review blocker must leave both the prior footprint and data intact.
  await db.schema.createTable("unreviewed").addColumn("id", "text").execute();
  await expect(createSchema(db)).rejects.toThrow(/unknown table/);
  expect(await field()).toBeUndefined();
  expect((await footprint()).structure_json).toBe(prior);
  expect(await storedModels()).toEqual(previousModels);
  await db.schema.dropTable("unreviewed").execute();

  await Promise.all([createSchema(db), createSchema(db)]);
  await validateSchema(db);
  expect(await field()).toMatchObject(metadata);
  expect(await footprint()).toEqual(expected);
  const upgraded = previousModels.map((row) => ({
    ...row,
    verified_capabilities_json: null,
    reasoning_enabled: null,
  }));
  expect(await storedModels()).toEqual(upgraded);
  expect(await db.selectFrom("ai_hub_slots").selectAll().execute()).toEqual([
    binding,
  ]);
  expect(
    await db.selectFrom("ai_hub_connections").selectAll().execute(),
  ).toEqual([connection]);
  await expect(
    db
      .insertInto("ai_hub_models")
      .values({ ...previousModels[2]!, id: "duplicate" })
      .execute(),
  ).rejects.toThrow(/unique/i);

  await db
    .updateTable("ai_hub_models")
    .set({ verified_capabilities_json: "[]" })
    .where("id", "=", model.id)
    .execute();
  await createSchema(db);
  expect(await storedModels()).toEqual([
    { ...upgraded[0], verified_capabilities_json: "[]" },
    ...upgraded.slice(1),
  ]);
  // An installed verification column cannot silently become legacy NULL.
  await db.schema.alterTable("ai_hub_models").dropColumn(column).execute();
  await expect(createSchema(db)).rejects.toThrow(
    /previously installed structure is missing/,
  );
  expect(await field()).toBeUndefined();
  expect(await footprint()).toEqual(expected);
  expect(await storedModels()).toEqual(
    previousModels.map((row) => ({ ...row, reasoning_enabled: null })),
  );
});

it("adds opt-in reasoning without granting it to existing Hub models or rewriting grants", async ({
  onTestFinished,
}) => {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  onTestFinished(() => db.destroy());
  const column = "reasoning_enabled";
  const field = async () =>
    (await currentSchemaTables(db))
      .find((t) => t.name === "ai_hub_models")!
      .columns.find((c) => c.name === column);
  const footprint = () =>
    db.selectFrom("schema_baseline").selectAll().executeTakeFirstOrThrow();
  const installed = await footprint();
  const metadata = {
    dataType: expect.stringMatching(/^(integer|int4)$/i),
    isNullable: true,
    hasDefaultValue: false,
  };
  expect(await field()).toMatchObject(metadata);

  // Model the immediately preceding schema, including per-capability grants.
  const previous = JSON.parse(installed.structure_json!);
  expect(previous.ai_hub_models).toContain(column);
  previous.ai_hub_models = previous.ai_hub_models.filter(
    (name: string) => name !== column,
  );
  await db.schema.alterTable("ai_hub_models").dropColumn(column).execute();
  const old = { ...installed, structure_json: JSON.stringify(previous) };
  await db
    .updateTable("schema_baseline")
    .set({ structure_json: old.structure_json })
    .execute();
  const chat = {
    ...model,
    id: "chat",
    upstream_model: "compatible-chat",
    capabilities_json: '["chat","vision"]',
    verified_capabilities_json: '["chat"]',
    dimensions: null,
    member_selectable: 1,
    revision: 8,
  };
  const rows = [
    chat,
    { ...model, verified_capabilities_json: null },
    {
      ...chat,
      id: "pending",
      upstream_model: "unverified",
      verified_capabilities_json: "[]",
      enabled: 0,
    },
  ];
  const binding = {
    slot: "chat",
    model_id: null,
    hub_model_id: chat.id,
    revision: 4,
    updated_at: model.updated_at,
  };
  await db.insertInto("ai_hub_connections").values(connection).execute();
  await db.insertInto("ai_hub_models").values(rows).execute();
  await db.insertInto("ai_hub_slots").values(binding).execute();
  const stored = () =>
    db.selectFrom("ai_hub_models").selectAll().orderBy("id").execute();

  await db.schema.createTable("unreviewed").addColumn("id", "text").execute();
  await expect(createSchema(db)).rejects.toThrow(/unknown table/);
  expect(await field()).toBeUndefined();
  expect(await footprint()).toEqual(old);
  expect(await stored()).toEqual(rows);
  await db.schema.dropTable("unreviewed").execute();

  await Promise.all([createSchema(db), createSchema(db)]);
  await validateSchema(db);
  expect(await field()).toMatchObject(metadata);
  expect(await footprint()).toEqual(installed);
  const upgraded = rows.map((row) => ({ ...row, reasoning_enabled: null }));
  expect(await stored()).toEqual(upgraded);
  expect(await db.selectFrom("ai_hub_slots").selectAll().execute()).toEqual([
    binding,
  ]);
  await db
    .updateTable("ai_hub_models")
    .set({ reasoning_enabled: 1 })
    .where("id", "=", chat.id)
    .execute();
  await createSchema(db);
  expect(await stored()).toEqual([
    { ...chat, reasoning_enabled: 1 },
    ...upgraded.slice(1),
  ]);

  // A lost installed column must not silently reset an administrator's choice.
  await db.schema.alterTable("ai_hub_models").dropColumn(column).execute();
  await expect(createSchema(db)).rejects.toThrow(
    /previously installed structure is missing/,
  );
  expect(await field()).toBeUndefined();
  expect(await footprint()).toEqual(installed);
  expect(await stored()).toEqual(rows);
});
