import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { createApp } from "@server/app/create-app.js";
import { createUser } from "@core/modules/identity/passwords.js";
import type { DB } from "@db/index.js";
import { openTestDatabase } from "./database.js";
import { addHubEntry, createHubEntry } from "@core/modules/ai/hub.js";
import { rotateUnifiedConnectionKey } from "@core/modules/ai/hub-unification.js";
import { probeHubModel } from "@server/services/ai/hub-probe.js";

const origin = "http://localhost:39146";
const upstream = "http://127.0.0.1:39147";
const secret = "unified-secret-" + randomUUID();
let db: DB;
let app: Awaited<ReturnType<typeof createApp>>;
let cookie: string;

function request(
  path: string,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" = "GET",
  payload?: unknown,
) {
  return (app.inject as any)({
    method,
    url: "/api/v1/admin/ai/hub" + path,
    headers: { host: "localhost:39146", origin, cookie },
    ...(payload === undefined ? {} : { payload }),
  });
}

beforeEach(async () => {
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", upstream);
  vi.stubEnv("DOCA_CREDENTIAL_MASTER_KEY", randomBytes(32).toString("hex"));
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  const login = { login: "hub-owner", password: randomUUID() };
  await createUser(
    db,
    { ...login, displayName: "Hub Owner" },
    { bootstrap: true },
  );
  app = await createApp(db, {
    origin,
    ai: { memory: { driver: "sqlite", url: ":memory:" } },
  });
  cookie = String(
    (
      await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { origin, host: "localhost:39146" },
        payload: login,
      })
    ).headers["set-cookie"],
  ).split(";")[0]!;
});

afterEach(async () => {
  await app?.close();
  await db?.destroy();
  vi.unstubAllEnvs();
});

it("stores a connection credential without exposing it and enforces model capability protocol rules", async () => {
  const connection = await request("/unified/connections", "POST", {
    name: "Fixture gateway",
    source: "gateway",
    providerFamily: "compatible",
    gatewayKind: "litellm",
    protocol: "openai_compatible",
    origin: upstream,
    basePath: "/v1",
    credential: secret,
  });
  expect(connection.statusCode, connection.body).toBe(200);
  expect(connection.body).not.toContain(secret);
  const connectionId = connection.json().id;
  const model = await request(
    `/unified/connections/${connectionId}/models`,
    "POST",
    {
      upstreamModel: "bge-small",
      alias: "BGE Small",
      capabilities: ["embedding"],
      dimensions: 512,
    },
  );
  expect(model.statusCode, model.body).toBe(200);
  expect(model.body).not.toContain(secret);
  const modelId = model.json().id;
  const updated = await request(`/unified/models/${modelId}`, "PATCH", {
    revision: 1,
    alias: "BGE Small Updated",
    contextLimit: 4096,
    memberSelectable: true,
  });
  expect(updated.statusCode, updated.body).toBe(200);
  expect(updated.json()).toMatchObject({
    alias: "BGE Small Updated",
    contextLimit: 4096,
    memberSelectable: true,
    revision: 2,
    enabled: false,
  });
  const stale = await request(`/unified/models/${modelId}`, "PATCH", {
    revision: 1,
    alias: "stale",
  });
  expect(stale.statusCode).toBe(409);
  const denied = await request(
    `/unified/connections/${connectionId}/models`,
    "POST",
    {
      upstreamModel: "claude",
      alias: "Claude",
      capabilities: ["embedding"],
      dimensions: 1024,
    },
  );
  expect(denied.statusCode).toBe(200);
  const anthropic = await request("/unified/connections", "POST", {
    name: "Anthropic",
    source: "direct",
    providerFamily: "anthropic",
    protocol: "anthropic",
    origin: upstream,
    basePath: "/v1",
    credential: secret,
  });
  const anthropicId = anthropic.json().id;
  const forbidden = await request(
    `/unified/connections/${anthropicId}/models`,
    "POST",
    {
      upstreamModel: "claude-3",
      alias: "Claude 3",
      capabilities: ["embedding"],
      dimensions: 1024,
    },
  );
  expect(forbidden.statusCode).toBe(400);
  const listed = await request("/unified/connections");
  expect(listed.statusCode).toBe(200);
  expect(listed.body).not.toContain(secret);
  expect(listed.json().connections).toHaveLength(2);
  expect(listed.json().models[0]).toMatchObject({
    connectionId,
    dimensions: 512,
  });
});

it("rotates credentials through declared capability probes instead of requiring /models", async () => {
  const connection = await request("/unified/connections", "POST", {
    name: "Probe rotation",
    source: "direct",
    providerFamily: "compatible",
    protocol: "anthropic",
    origin: upstream,
    basePath: "/v1",
    credential: secret,
  });
  const connectionId = connection.json().id;
  const model = await request(
    `/unified/connections/${connectionId}/models`,
    "POST",
    {
      upstreamModel: "claude",
      alias: "Claude",
      capabilities: ["chat", "vision", "search_summary"],
    },
  );
  const modelId = model.json().id;
  await db
    .updateTable("ai_hub_models")
    .set({ enabled: 1 })
    .where("id", "=", modelId)
    .execute();
  const probed: string[] = [];
  const rotated = await rotateUnifiedConnectionKey(
    db,
    (await db.selectFrom("users").select("id").executeTakeFirstOrThrow()).id,
    connectionId,
    "rotated-secret",
    1,
    async (_runtimeModel, slot) => {
      probed.push(slot);
      return true;
    },
  );
  expect(probed).toEqual(["chat", "vision", "search_summary"]);
  expect(rotated).toMatchObject({ id: connectionId, revision: 2 });
  expect(
    (
      await db
        .selectFrom("ai_hub_connections")
        .select("credential_ref")
        .where("id", "=", connectionId)
        .executeTakeFirstOrThrow()
    ).credential_ref,
  ).toBeTruthy();
});

it("uses writable model bindings for all six slots and rejects stale revisions", async () => {
  const connection = await request("/unified/connections", "POST", {
    name: "Local",
    source: "direct",
    providerFamily: "compatible",
    protocol: "openai_compatible",
    origin: upstream,
    basePath: "/v1",
    credential: secret,
  });
  const connectionId = connection.json().id;
  const model = await request(
    `/unified/connections/${connectionId}/models`,
    "POST",
    {
      upstreamModel: "image-model",
      alias: "Image",
      capabilities: ["image_generation"],
    },
  );
  const modelId = model.json().id;
  expect(model.json().enabled).toBe(false);
  const bound = await request("/unified/slots/image_generation", "PUT", {
    modelId,
    revision: 0,
    confirmExternal: true,
  });
  expect(bound.statusCode).toBe(404);
  await db
    .updateTable("ai_hub_models")
    .set({ enabled: 1 })
    .where("id", "=", modelId)
    .execute();
  const verified = await request("/unified/slots/image_generation", "PUT", {
    modelId,
    revision: 0,
    confirmExternal: true,
  });
  expect(verified.statusCode, verified.body).toBe(200);
  const stale = await request("/unified/slots/image_generation", "PUT", {
    modelId,
    revision: 0,
    confirmExternal: true,
  });
  expect(stale.statusCode).toBe(409);
  const slots = await request("/unified/slots");
  expect(slots.json().slots).toEqual(
    expect.arrayContaining([
      {
        slot: "image_generation",
        modelId,
        legacyModelId: null,
        fallbackConfigured: false,
        revision: 1,
      },
    ]),
  );
  const row = await db
    .selectFrom("ai_hub_slots")
    .selectAll()
    .where("slot", "=", "image_generation")
    .executeTakeFirstOrThrow();
  expect(row.hub_model_id).toBe(modelId);
  expect(row.model_id).toBeNull();
});

async function readFallbackHints() {
  const response = await request("/unified/slots");
  expect(response.statusCode).toBe(200);
  expect(response.body).not.toContain(secret);
  return Object.fromEntries(
    response
      .json()
      .slots.map((row: { slot: string; fallbackConfigured: boolean }) => [
        row.slot,
        row.fallbackConfigured,
      ]),
  );
}

it("reports configured slot fallbacks without a model connection or exposing credentials", async () => {
  const empty = {
    chat: false,
    vision: false,
    image_generation: false,
    search_summary: false,
    embedding: false,
    rerank: false,
  };
  expect(await readFallbackHints()).toEqual(empty);
  const preview = await request("/unified/legacy/preview");
  expect(preview.json()).toMatchObject({
    available: false,
    activeImportId: null,
  });
  await db
    .updateTable("search_settings")
    .set({
      embedding_model_id: "legacy-embedding",
      rerank_model_id: "legacy-ranker",
    })
    .where("id", "=", "system")
    .execute();
  const actor = await db
    .selectFrom("users")
    .select("id")
    .executeTakeFirstOrThrow();
  const historical = await addHubEntry(
    db,
    actor.id,
    createHubEntry.parse({
      provider: "compatible",
      source: "direct",
      origin: upstream,
      basePath: "/v1",
      model: "legacy-chat",
      alias: "Legacy Chat",
      capabilities: ["chat"],
      apiKey: secret,
    }),
  );
  await db
    .insertInto("ai_hub_slots")
    .values({
      slot: "chat",
      model_id: historical.id,
      revision: 1,
      updated_at: new Date().toISOString(),
    })
    .execute();
  expect(await readFallbackHints()).toEqual({
    ...empty,
    chat: true,
    search_summary: true,
    embedding: true,
    rerank: true,
  });
});

it("distinguishes legacy media and image overrides from chat and ignores disabled vendors", async () => {
  const model = {
    vendorId: "legacy",
    enabled: true,
    tools: false,
    maxInput: 8192,
    maxOutput: 1024,
  };
  const config = {
    vendors: [
      {
        id: "legacy",
        name: "Legacy",
        provider: "compatible",
        baseUrl: upstream,
        apiKey: secret,
        enabled: true,
      },
    ],
    models: [
      {
        ...model,
        id: "vision",
        alias: "Vision",
        model: "vision",
        vision: true,
      },
      {
        ...model,
        id: "image",
        alias: "Image",
        model: "image",
        imageGeneration: true,
      },
    ],
    mediaModel: "vision",
    imageToolModels: { generate: "image" },
  };
  await db
    .insertInto("account_settings")
    .values({ id: "ai", revision: 1, config: JSON.stringify(config) })
    .execute();
  expect(await readFallbackHints()).toMatchObject({
    chat: false,
    vision: true,
    image_generation: true,
    search_summary: true,
  });
  config.vendors[0]!.enabled = false;
  await db
    .updateTable("account_settings")
    .set({ config: JSON.stringify(config), revision: 2 })
    .where("id", "=", "ai")
    .execute();
  expect(await readFallbackHints()).toMatchObject({
    chat: false,
    vision: false,
    image_generation: false,
    search_summary: false,
  });
});

it("generates a redacted legacy preview and performs idempotent encrypted import", async () => {
  await db
    .insertInto("account_settings")
    .values({
      id: "ai",
      revision: 4,
      config: JSON.stringify({
        display: "alias",
        defaultModel: "legacy-model",
        vendors: [
          {
            id: "legacy",
            name: "Legacy",
            provider: "compatible",
            baseUrl: upstream + "/v1",
            apiKey: secret,
            enabled: true,
          },
        ],
        models: [
          {
            id: "legacy-model",
            vendorId: "legacy",
            model: "chat-model",
            alias: "Legacy Chat",
            tools: true,
            enabled: true,
          },
        ],
      }),
    })
    .execute();
  const preview = await request("/unified/legacy/preview");
  expect(preview.statusCode).toBe(200);
  expect(preview.body).not.toContain(secret);
  expect(preview.json()).toMatchObject({
    available: true,
    activeImportId: null,
    revision: 4,
    vendors: [{ id: "legacy", hasKey: true }],
  });
  expect(await readFallbackHints()).toEqual({
    chat: true,
    vision: false,
    search_summary: true,
    image_generation: false,
    embedding: false,
    rerank: false,
  });
  const activeImportId = async () => {
    const current = await request("/unified/legacy/preview");
    expect(current.statusCode).toBe(200);
    expect(current.body).not.toContain(secret);
    expect(current.body).not.toMatch(
      /mapping_json|warnings_json|credential_ref/,
    );
    return current.json().activeImportId;
  };
  const first = await request("/unified/legacy/import", "POST", {
    sourceDigest: preview.json().digest,
    sourceRevision: 4,
    confirm: true,
  });
  expect(first.statusCode, first.body).toBe(200);
  expect(first.body).not.toContain(secret);
  expect(await activeImportId()).toBe(first.json().id);
  const second = await request("/unified/legacy/import", "POST", {
    sourceDigest: preview.json().digest,
    sourceRevision: 4,
    confirm: true,
  });
  expect(second.statusCode).toBe(200);
  expect(second.json().idempotent).toBe(true);
  expect(
    await db.selectFrom("ai_hub_connections").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await db.selectFrom("ai_hub_models").selectAll().execute(),
  ).toHaveLength(1);
  const credentials = await db
    .selectFrom("ai_hub_credentials")
    .selectAll()
    .execute();
  expect(credentials).toHaveLength(1);
  expect(JSON.stringify(credentials)).not.toContain(secret);
  expect(
    (await db.selectFrom("ai_hub_models").select("enabled").executeTakeFirst())
      ?.enabled,
  ).toBe(0);
  const imported = await db
    .selectFrom("ai_hub_imports")
    .selectAll()
    .executeTakeFirstOrThrow();
  const importedModel = await db
    .selectFrom("ai_hub_models")
    .selectAll()
    .executeTakeFirstOrThrow();
  await db
    .updateTable("ai_hub_models")
    .set({ enabled: 1 })
    .where("id", "=", importedModel.id)
    .execute();
  await db
    .insertInto("ai_hub_slots")
    .values({
      slot: "chat",
      model_id: null,
      hub_model_id: importedModel.id,
      revision: 1,
      updated_at: new Date().toISOString(),
    })
    .execute();
  const beforeRollback = await db
    .selectFrom("account_settings")
    .selectAll()
    .where("id", "=", "ai")
    .executeTakeFirstOrThrow();
  const rolledBack = await request("/unified/legacy/rollback", "POST", {
    importId: imported.id,
    confirm: true,
  });
  expect(rolledBack.statusCode, rolledBack.body).toBe(200);
  expect(rolledBack.json()).toMatchObject({
    id: imported.id,
    status: "rolled_back",
    restoredLegacyFallback: true,
  });
  const rolledSlot = await db
    .selectFrom("ai_hub_slots")
    .selectAll()
    .where("slot", "=", "chat")
    .executeTakeFirstOrThrow();
  expect(rolledSlot.model_id).toBeNull();
  expect(rolledSlot.hub_model_id).toBeNull();
  expect(
    (
      await db
        .selectFrom("ai_hub_models")
        .select(["enabled", "archived_at"])
        .where("id", "=", importedModel.id)
        .executeTakeFirstOrThrow()
    ).enabled,
  ).toBe(0);
  const afterRollback = await db
    .selectFrom("account_settings")
    .selectAll()
    .where("id", "=", "ai")
    .executeTakeFirstOrThrow();
  expect(afterRollback).toEqual(beforeRollback);
  expect(await activeImportId()).toBeNull();
  const reimport = await request("/unified/legacy/import", "POST", {
    sourceDigest: preview.json().digest,
    sourceRevision: 4,
    confirm: true,
  });
  expect(reimport.statusCode, reimport.body).toBe(200);
  expect(reimport.json()).toMatchObject({
    id: imported.id,
    status: "completed",
    idempotent: false,
  });
  expect(
    await db
      .selectFrom("ai_hub_connections")
      .select(["enabled", "archived_at"])
      .executeTakeFirstOrThrow(),
  ).toMatchObject({ enabled: 1, archived_at: null });
  expect(
    await db
      .selectFrom("ai_hub_models")
      .select(["enabled", "archived_at"])
      .executeTakeFirstOrThrow(),
  ).toMatchObject({ enabled: 0, archived_at: null });
  expect(
    await db.selectFrom("ai_hub_credentials").selectAll().execute(),
  ).toHaveLength(1);
  const reboundSlot = await db
    .selectFrom("ai_hub_slots")
    .selectAll()
    .where("slot", "=", "chat")
    .executeTakeFirstOrThrow();
  expect(reboundSlot.hub_model_id).toBeNull();
  expect(await activeImportId()).toBe(imported.id);
  const reimportIdempotent = await request("/unified/legacy/import", "POST", {
    sourceDigest: preview.json().digest,
    sourceRevision: 4,
    confirm: true,
  });
  expect(reimportIdempotent.statusCode).toBe(200);
  expect(reimportIdempotent.json()).toMatchObject({
    id: imported.id,
    status: "completed",
    idempotent: true,
  });
  await db
    .updateTable("ai_hub_imports")
    .set({ status: "completed_with_warnings" })
    .where("id", "=", imported.id)
    .execute();
  expect(await activeImportId()).toBe(imported.id);
  await db
    .updateTable("account_settings")
    .set({ config: JSON.stringify({ display: "real" }) })
    .where("id", "=", "ai")
    .execute();
  expect(await activeImportId()).toBeNull();
  await db
    .updateTable("account_settings")
    .set({ config: afterRollback.config })
    .where("id", "=", "ai")
    .execute();
  const rolledBackAgain = await request("/unified/legacy/rollback", "POST", {
    importId: imported.id,
    confirm: true,
  });
  expect(rolledBackAgain.statusCode).toBe(200);
  expect(rolledBackAgain.json()).toMatchObject({
    id: imported.id,
    status: "rolled_back",
    restoredLegacyFallback: true,
  });
  expect(await activeImportId()).toBeNull();
  const repeated = await request("/unified/legacy/rollback", "POST", {
    importId: imported.id,
    confirm: true,
  });
  expect(repeated.statusCode).toBe(200);
  expect(repeated.json().idempotent).toBe(true);
});

it("protects referenced connections from archive and permits archive after unbinding", async () => {
  const connection = await request("/unified/connections", "POST", {
    name: "Archive test",
    source: "direct",
    providerFamily: "compatible",
    protocol: "openai_compatible",
    origin: upstream,
    basePath: "/v1",
    credential: secret,
  });
  const connectionId = connection.json().id;
  const model = await request(
    `/unified/connections/${connectionId}/models`,
    "POST",
    {
      upstreamModel: "chat",
      alias: "Chat",
      capabilities: ["chat"],
    },
  );
  const modelId = model.json().id;
  await db
    .updateTable("ai_hub_models")
    .set({ enabled: 1 })
    .where("id", "=", modelId)
    .execute();
  await request("/unified/slots/chat", "PUT", {
    modelId,
    revision: 0,
    confirmExternal: true,
  });
  const blocked = await request(
    `/unified/connections/${connectionId}`,
    "DELETE",
    {
      revision: 1,
      confirm: true,
    },
  );
  expect(blocked.statusCode).toBe(409);
  await request("/unified/slots/chat", "PUT", {
    modelId: null,
    revision: 1,
    confirmExternal: true,
  });
  const archived = await request(
    `/unified/connections/${connectionId}`,
    "DELETE",
    {
      revision: 1,
      confirm: true,
    },
  );
  expect(archived.statusCode).toBe(200);
  expect(archived.json().archivedAt).toEqual(expect.any(String));
});

it("keeps search settings and legacy slot references aligned with Hub bindings", async () => {
  const connection = await request("/unified/connections", "POST", {
    name: "Rerank",
    source: "direct",
    providerFamily: "compatible",
    protocol: "openai_compatible",
    origin: upstream,
    basePath: "/v1",
    credential: secret,
  });
  const model = await request(
    `/unified/connections/${connection.json().id}/models`,
    "POST",
    {
      upstreamModel: "rerank-model",
      alias: "Rerank",
      capabilities: ["rerank"],
    },
  );
  const modelId = model.json().id;
  await db
    .updateTable("ai_hub_models")
    .set({ enabled: 1 })
    .where("id", "=", modelId)
    .execute();
  const bound = await request("/unified/slots/rerank", "PUT", {
    modelId,
    revision: 0,
    confirmExternal: true,
  });
  expect(bound.statusCode, bound.body).toBe(200);
  expect(
    (
      await db
        .selectFrom("search_settings")
        .select("rerank_model_id")
        .where("id", "=", "system")
        .executeTakeFirstOrThrow()
    ).rerank_model_id,
  ).toBe(modelId);
  const row = await db
    .selectFrom("ai_hub_slots")
    .selectAll()
    .where("slot", "=", "rerank")
    .executeTakeFirstOrThrow();
  expect(row.model_id).toBeNull();
  const cleared = await request("/unified/slots/rerank", "PUT", {
    modelId: null,
    revision: 1,
    confirmExternal: true,
  });
  expect(cleared.statusCode, cleared.body).toBe(200);
  expect(
    (
      await db
        .selectFrom("search_settings")
        .select("rerank_model_id")
        .where("id", "=", "system")
        .executeTakeFirstOrThrow()
    ).rerank_model_id,
  ).toBeNull();
  const after = await db
    .selectFrom("ai_hub_slots")
    .selectAll()
    .where("slot", "=", "rerank")
    .executeTakeFirstOrThrow();
  expect(after.model_id).toBeNull();
  expect(after.hub_model_id).toBeNull();

  const embeddingModel = await request(
    `/unified/connections/${connection.json().id}/models`,
    "POST",
    {
      upstreamModel: "embedding-model",
      alias: "Embedding",
      capabilities: ["embedding"],
      dimensions: 512,
    },
  );
  const embeddingId = embeddingModel.json().id;
  await db
    .updateTable("ai_hub_models")
    .set({ enabled: 1 })
    .where("id", "=", embeddingId)
    .execute();
  const embeddingBound = await request("/unified/slots/embedding", "PUT", {
    modelId: embeddingId,
    revision: 0,
    confirmExternal: true,
  });
  expect(embeddingBound.statusCode, embeddingBound.body).toBe(200);
  expect(
    (
      await db
        .selectFrom("search_settings")
        .select("embedding_model_id")
        .where("id", "=", "system")
        .executeTakeFirstOrThrow()
    ).embedding_model_id,
  ).toBe(embeddingId);
});

it("supports service CAS updates and protects policy references during archive", async () => {
  const created = await request("/unified/services", "POST", {
    kind: "web_search",
    provider: "builtin",
    baseUrl: null,
  });
  expect(created.statusCode, created.body).toBe(200);
  const serviceId = created.json().id;
  const updated = await request(`/unified/services/${serviceId}`, "PATCH", {
    revision: 1,
    provider: "searxng",
    enabled: false,
  });
  expect(updated.statusCode, updated.body).toBe(200);
  expect(updated.json()).toMatchObject({
    id: serviceId,
    provider: "searxng",
    enabled: false,
    revision: 2,
  });
  const stale = await request(`/unified/services/${serviceId}`, "PATCH", {
    revision: 1,
    provider: "stale",
  });
  expect(stale.statusCode).toBe(409);
  await db
    .insertInto("ai_hub_policies")
    .values({
      id: "system",
      chat_member_switch_enabled: 0,
      display_mode: "alias",
      history_rounds: 6,
      max_steps: 12,
      memory_enabled: 1,
      image_generate_model_id: null,
      image_reference_model_id: null,
      image_edit_model_id: null,
      web_search_service_id: serviceId,
      web_fetch_service_id: null,
      revision: 1,
      updated_at: new Date().toISOString(),
    })
    .execute();
  const blocked = await request(`/unified/services/${serviceId}`, "DELETE", {
    revision: 2,
    confirm: true,
  });
  expect(blocked.statusCode).toBe(409);
  await db
    .updateTable("ai_hub_policies")
    .set({ web_search_service_id: null })
    .where("id", "=", "system")
    .execute();
  const archived = await request(`/unified/services/${serviceId}`, "DELETE", {
    revision: 2,
    confirm: true,
  });
  expect(archived.statusCode, archived.body).toBe(200);
  expect(archived.json().archivedAt).toEqual(expect.any(String));
});

it("uses the image-generation probe before enabling a pure image model", async () => {
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const imageFetch = vi.fn(
    async () =>
      new Response(JSON.stringify({ data: [{ b64_json: png }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  );
  await app.close();
  app = await createApp(db, {
    origin,
    ai: {
      memory: { driver: "sqlite", url: ":memory:" },
      fetch: imageFetch,
    },
  });
  const connection = await request("/unified/connections", "POST", {
    name: "Image provider",
    source: "direct",
    providerFamily: "openai",
    protocol: "openai_compatible",
    origin: upstream,
    basePath: "/v1",
    credential: secret,
  });
  const model = await request(
    `/unified/connections/${connection.json().id}/models`,
    "POST",
    {
      upstreamModel: "dall-e-3",
      alias: "DALL-E 3",
      capabilities: ["image_generation"],
    },
  );
  expect(model.json().enabled).toBe(false);
  const probed = await request(
    `/unified/models/${model.json().id}/probe`,
    "POST",
  );
  expect(probed.statusCode, probed.body).toBe(200);
  expect(probed.json()).toMatchObject({ ok: true, enabled: true });
  expect(imageFetch).toHaveBeenCalledWith(
    expect.stringContaining("/images/generations"),
    expect.objectContaining({ method: "POST" }),
  );
});

it("probes image_generation models with the image adapter", async () => {
  const actor = await db
    .selectFrom("users")
    .select("id")
    .executeTakeFirstOrThrow();
  const calls: string[] = [];
  const result = await probeHubModel(
    db,
    actor.id,
    {
      id: randomUUID(),
      vendorId: randomUUID(),
      provider: "openai",
      baseUrl: upstream + "/v1",
      apiKey: secret,
      model: "gpt-image-1",
      alias: "Image",
      imageProfile: "gpt-image-1",
      enabled: true,
      imageGeneration: true,
      tools: false,
      vision: false,
      embedding: false,
      rerank: false,
      maxInput: 4096,
      maxOutput: 256,
    } as any,
    "image_generation",
    async (input, init) => {
      calls.push(String(input));
      expect(init?.method).toBe("POST");
      return new Response(
        JSON.stringify({ data: [{ b64_json: "aGVsbG8=" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  );
  expect(result).toMatchObject({ ok: true, code: "ok" });
  expect(calls).toEqual([upstream + "/v1/images/generations"]);
});

it("cuts legacy AI writes over to the unified Hub and keeps official skills CAS-protected", async () => {
  const legacyModel = await request("/models", "POST", {
    id: "legacy-model",
    vendorId: "legacy-vendor",
    model: "legacy-model",
    alias: "Legacy",
    baseUrl: upstream,
    apiKey: secret,
    enabled: true,
    maxInput: 4096,
    maxOutput: 512,
    tools: true,
  });
  expect(legacyModel.statusCode).toBe(410);
  expect(legacyModel.json()).toMatchObject({ message: "ai_hub_required" });

  const oldManagement = await app.inject({
    method: "PUT",
    url: "/api/v1/admin/ai/management",
    headers: { host: "localhost:39146", origin, cookie },
    payload: { revision: 0, config: {} },
  });
  expect(oldManagement.statusCode).toBe(410);
  expect(oldManagement.json()).toMatchObject({ message: "ai_hub_required" });
  const oldRootWrite = await app.inject({
    method: "PUT",
    url: "/api/v1/admin/ai",
    headers: { host: "localhost:39146", origin, cookie },
    payload: { revision: 0, config: {} },
  });
  expect(oldRootWrite.statusCode).toBe(410);
  expect(oldRootWrite.json()).toMatchObject({ message: "ai_hub_required" });

  const initial = await request("/unified/official-skills");
  expect(initial.statusCode, initial.body).toBe(200);
  expect(initial.json()).toHaveProperty("revision");
  const skill = {
    id: `fixture-${randomUUID().slice(0, 8)}`,
    name: "Fixture skill",
    description: "A route regression fixture",
    content: "Keep the response concise.",
    formats: ["markdown"],
    enabled: true,
  };
  const saved = await request("/unified/official-skills", "PUT", {
    revision: initial.json().revision,
    skills: [...initial.json().skills, skill],
  });
  expect(saved.statusCode, saved.body).toBe(200);
  expect(saved.json().skills).toEqual(expect.arrayContaining([skill]));
  expect(saved.json().revision).toBe(initial.json().revision + 1);

  const stale = await request("/unified/official-skills", "PUT", {
    revision: initial.json().revision,
    skills: [skill],
  });
  expect(stale.statusCode).toBe(409);
  expect(stale.json()).toMatchObject({ message: "ai_hub_revision_conflict" });

  const readLegacy = await app.inject({
    method: "GET",
    url: "/api/v1/admin/ai",
    headers: { host: "localhost:39146", origin, cookie },
  });
  expect(readLegacy.statusCode).toBe(200);
  expect(readLegacy.body).not.toContain(secret);
});
