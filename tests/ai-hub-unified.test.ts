import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { currentAssistantSkills } from "@server/services/ai/skill-catalog.js";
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
const adminLogin = { login: "hub-owner", password: randomUUID() };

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
  const login = adminLogin;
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

it("gates the reasoning opt-in on compatible chat without changing verification or reactivating archived settings", async () => {
  const addConnection = async (protocol: string) => {
    const r = await request("/unified/connections", "POST", {
      name: protocol,
      source: "gateway",
      providerFamily: "compatible",
      gatewayKind: "litellm",
      protocol,
      origin: upstream,
      basePath: "/v1",
      credential: secret,
    });
    expect(r.statusCode, r.body).toBe(200);
    return `/unified/connections/${r.json().id}/models`;
  };
  const input = {
    upstreamModel: "test",
    alias: "Chat",
    capabilities: ["chat"],
  };
  for (const protocol of ["openai_responses", "gemini", "anthropic"]) {
    const path = await addConnection(protocol);
    expect(
      (await request(path, "POST", { ...input, reasoning: true })).statusCode,
    ).toBe(400);
    const created = await request(path, "POST", input);
    expect(created.statusCode).toBe(200);
    expect(
      (
        await request("/unified/models/" + created.json().id, "PATCH", {
          revision: 1,
          reasoning: true,
        })
      ).statusCode,
    ).toBe(400);
  }
  const mismatched = await request("/unified/connections", "POST", {
    name: "Native endpoint",
    source: "direct",
    providerFamily: "anthropic",
    protocol: "openai_compatible",
    origin: upstream,
    basePath: "/v1",
    credential: secret,
  });
  expect(mismatched.statusCode).toBe(200);
  const wrongAdapter =
    "/unified/connections/" + mismatched.json().id + "/models";
  expect(
    (await request(wrongAdapter, "POST", { ...input, reasoning: true }))
      .statusCode,
  ).toBe(400);
  const path = await addConnection("openai_compatible");
  expect(
    (
      await request(path, "POST", {
        ...input,
        capabilities: ["vision"],
        reasoning: true,
      })
    ).statusCode,
  ).toBe(400);
  const saved = await request(path, "POST", { ...input, reasoning: true });
  expect(saved.statusCode, saved.body).toBe(200);
  expect(saved.json()).toMatchObject({
    reasoning: true,
    enabled: false,
    verifiedCapabilities: [],
  });
  const id = saved.json().id;
  const patch = (body: object) =>
    request("/unified/models/" + id, "PATCH", body);
  expect(
    (await patch({ revision: 1, capabilities: ["vision"] })).json().reasoning,
  ).toBe(false);
  // A PATCH from an older client does not erase the preference. It is inert
  // while Chat is absent. The current Web form explicitly clears it.
  const row = await db
    .selectFrom("ai_hub_models")
    .select("reasoning_enabled")
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  expect(row.reasoning_enabled).toBe(1);
  expect((await patch({ revision: 2, reasoning: true })).statusCode).toBe(400);
  const edit = await patch({
    revision: 2,
    capabilities: ["chat"],
    reasoning: true,
  });
  expect(edit.json()).toMatchObject({
    revision: 3,
    reasoning: true,
    verifiedCapabilities: [],
  });
  const archived = await request("/unified/models/" + id, "DELETE", {
    revision: 3,
    confirm: true,
  });
  expect(archived.statusCode, archived.body).toBe(200);
  expect((await request(path, "POST", input)).json()).toMatchObject({
    id,
    reasoning: false,
    enabled: false,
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
    .set((eb) => ({
      enabled: 1,
      verified_capabilities_json: eb.ref("capabilities_json"),
    }))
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
    .set((eb) => ({
      enabled: 1,
      verified_capabilities_json: eb.ref("capabilities_json"),
    }))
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

const oldVendor = {
  id: "legacy",
  name: "Legacy",
  provider: "compatible",
  baseUrl: upstream + "/v1",
  apiKey: secret,
  enabled: true,
};
const oldModel = {
  id: "old",
  vendorId: oldVendor.id,
  model: "chat-model",
  alias: "Legacy Chat",
  tools: true,
  enabled: true,
};

async function oldSettings(config: string) {
  await db
    .insertInto("account_settings")
    .values({ id: "ai", config, revision: 4 })
    .execute();
}
async function readOldSettings() {
  return db
    .selectFrom("account_settings")
    .select(["config", "revision"])
    .where("id", "=", "ai")
    .executeTakeFirstOrThrow();
}
function confirmImport(preview: { digest: string; revision: number }) {
  return request("/unified/legacy/import", "POST", {
    sourceDigest: preview.digest,
    sourceRevision: preview.revision,
    confirm: true,
  });
}

it("loads and edits skills independently of legacy models missing context limits", async () => {
  const legacy = { vendors: [oldVendor], models: [oldModel] };
  await oldSettings(JSON.stringify(legacy));
  const path = "/unified/official-skills";
  const initial = await request(path);
  expect(initial.statusCode).toBe(200);
  expect(initial.headers["cache-control"]).toBe("no-store");
  expect(initial.body).not.toContain(secret);
  expect(initial.json().revision).toBe(4);
  const writing = initial
    .json()
    .skills.find((s: { id: string }) => s.id === "writing");
  expect(writing.enabled).toBe(true);
  const custom = {
    ...writing,
    id: "extra",
    name: "Custom",
    content: "Read the outline",
  };
  const payload = {
    revision: 4,
    skills: [{ ...writing, enabled: false }, custom],
  };
  const saved = await request(path, "PUT", payload);
  expect(saved.statusCode).toBe(200);
  expect((await request(path, "PUT", payload)).statusCode).toBe(409);
  const current = await request(path);
  expect(current.json()).toEqual({ revision: 5, skills: payload.skills });
  expect(current.body).not.toContain(secret);
  expect(JSON.parse((await readOldSettings()).config)).toEqual({
    ...legacy,
    officialSkills: saved.json().skills,
  });
  const member = await app.inject({
    method: "GET",
    url: "/api/v1/ai/skills",
    headers: { host: "localhost:39146", origin, cookie },
  });
  expect(member.statusCode).toBe(200);
  expect(member.json().official).toEqual([custom]);
  const actor = await db
    .selectFrom("users")
    .select("id")
    .executeTakeFirstOrThrow();
  const skills = await currentAssistantSkills(db, actor.id);
  expect(skills.some((s) => s.id === "extra")).toBe(true);
  expect(skills.some((s) => s.id === "writing")).toBe(false);
});

it("preserves an unreadable settings row and keeps the Hub setup path accessible", async () => {
  const original = '{"vendors":[';
  await oldSettings(original);
  const save = await request("/unified/official-skills", "PUT", {
    revision: 4,
    skills: [],
  });
  expect(save.statusCode).toBe(503);
  expect(await readOldSettings()).toEqual({ revision: 4, config: original });
  expect((await request("/unified/official-skills")).statusCode).toBe(503);
  const preview = await request("/unified/legacy/preview");
  expect(preview.statusCode).toBe(200);
  expect(preview.json()).toMatchObject({
    available: false,
    digest: null,
    warnings: ["legacy_items_skipped"],
  });
  expect((await request("/unified/slots")).json().slots).toHaveLength(6);
});

it("only imports usable entries from a mixed source and keeps partial receipts reversible", async () => {
  const original = JSON.stringify({
    vendors: [
      null,
      oldVendor,
      {
        ...oldVendor,
        id: "bad",
        baseUrl: "https://invalid.example/v1?key=" + secret,
      },
      { ...oldVendor, id: "blocked", baseUrl: "http://127.0.0.1:39149/v1" },
    ],
    models: [
      null,
      { ...oldModel, id: "incomplete", embedding: true },
      oldModel,
      { ...oldModel, id: "dup" },
      { ...oldModel, id: "invalid", model: null },
      { ...oldModel, id: "orphan", vendorId: "bad" },
      { ...oldModel, id: "blocked", vendorId: "blocked" },
      { ...oldModel, id: "vector", model: "vector", embedding: true },
    ],
  });
  await oldSettings(original);
  const preview = await request("/unified/legacy/preview");
  expect(preview.statusCode).toBe(200);
  expect(preview.body).not.toContain(secret);
  expect(preview.json().warnings).toContain("legacy_items_skipped");
  expect(preview.json().models).toMatchObject([{ id: "old" }]);
  expect((await request("/unified/slots")).json().slots).toHaveLength(6);
  expect(
    (await confirmImport({ ...preview.json(), digest: "0".repeat(64) }))
      .statusCode,
  ).toBe(409);
  const first = await confirmImport(preview.json());
  expect(first.statusCode).toBe(200);
  expect(first.json()).toMatchObject({
    status: "completed_with_warnings",
    idempotent: false,
  });
  expect(first.body).not.toContain(secret);
  const id = first.json().id;
  expect((await request("/unified/legacy/preview")).json()).toMatchObject({
    activeImportId: id,
    warnings: expect.arrayContaining(["legacy_items_skipped"]),
  });
  const list = (await request("/unified/connections")).json();
  expect(list.connections).toHaveLength(1);
  expect(list.models).toHaveLength(1);
  expect(list.models[0]).toMatchObject({
    upstreamModel: "chat-model",
    enabled: false,
  });
  expect((await confirmImport(preview.json())).json()).toMatchObject({
    id,
    idempotent: true,
  });
  expect(
    (
      await request("/unified/legacy/rollback", "POST", {
        importId: id,
        confirm: true,
      })
    ).statusCode,
  ).toBe(200);
  expect((await confirmImport(preview.json())).json()).toMatchObject({
    id,
    status: "completed_with_warnings",
    idempotent: false,
  });
  expect(
    await db.selectFrom("ai_hub_credentials").select("id").execute(),
  ).toHaveLength(1);
  expect(await readOldSettings()).toEqual({ revision: 4, config: original });
});

it("does not activate a blocked model destination when restoring a partial batch", async () => {
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", "");
  await oldSettings(
    JSON.stringify({
      vendors: [
        oldVendor,
        { ...oldVendor, id: "metadata", baseUrl: "http://169.254.169.254/v1" },
      ],
      models: [oldModel, { ...oldModel, id: "unsafe", vendorId: "metadata" }],
    }),
  );
  const preview = (await request("/unified/legacy/preview")).json();
  const first = await confirmImport(preview);
  expect(first.json()).toMatchObject({ status: "completed_with_warnings" });
  expect((await request("/unified/legacy/preview")).json().warnings).toContain(
    "legacy_items_skipped",
  );
  expect(
    (await request("/unified/connections")).json().connections,
  ).toHaveLength(1);
  const importId = first.json().id;
  expect(
    (
      await request("/unified/legacy/rollback", "POST", {
        importId,
        confirm: true,
      })
    ).statusCode,
  ).toBe(200);
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", "http://127.0.0.1:39149");
  expect((await confirmImport(preview)).statusCode).toBe(422);
  expect(
    (await request("/unified/connections")).json().connections,
  ).toHaveLength(0);
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", upstream);
  expect((await confirmImport(preview)).json()).toMatchObject({
    id: importId,
    status: "completed_with_warnings",
  });
});

it("never reports an empty import as a success when all destinations are blocked", async () => {
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", "");
  const original = JSON.stringify({
    vendors: [{ ...oldVendor, baseUrl: "http://169.254.169.254/v1" }],
    models: [oldModel],
  });
  await oldSettings(original);
  const preview = (await request("/unified/legacy/preview")).json();
  const result = await confirmImport(preview);
  expect(result.statusCode).toBe(422);
  expect(result.json().message).toBe("ai_hub_legacy_no_importable_items");
  for (const table of [
    "ai_hub_imports",
    "ai_hub_credentials",
    "ai_hub_connections",
    "ai_hub_models",
  ] as const)
    expect(await db.selectFrom(table).select("id").execute()).toHaveLength(0);
  expect(await readOldSettings()).toEqual({ revision: 4, config: original });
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
  expect(importedModel.verified_capabilities_json).toBe("[]");
  expect(importedModel.reasoning_enabled).toBe(0);
  await db
    .updateTable("ai_hub_models")
    .set((eb) => ({
      enabled: 1,
      reasoning_enabled: 1,
      verified_capabilities_json: eb.ref("capabilities_json"),
    }))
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
      .select(["enabled", "archived_at", "verified_capabilities_json", "reasoning_enabled"])
      .executeTakeFirstOrThrow(),
  ).toMatchObject({
    enabled: 0,
    reasoning_enabled: 0,
    archived_at: null,
    verified_capabilities_json: "[]",
  });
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
    .set((eb) => ({
      enabled: 1,
      verified_capabilities_json: eb.ref("capabilities_json"),
    }))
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
    .set((eb) => ({
      enabled: 1,
      verified_capabilities_json: eb.ref("capabilities_json"),
    }))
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
    .set((eb) => ({
      enabled: 1,
      verified_capabilities_json: eb.ref("capabilities_json"),
    }))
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
    provider: "tavily",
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
    provider: "brave",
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
  const rotated = await request(
    `/unified/connections/${connection.json().id}/rotate`,
    "POST",
    { credential: randomUUID(), revision: 1 },
  );
  expect(rotated.statusCode, rotated.body).toBe(200);
  expect(imageFetch).toHaveBeenCalledTimes(2);
  expect(imageFetch).toHaveBeenLastCalledWith(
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

const previewBatch = async () =>
  (await request("/unified/legacy/preview")).json();
const hubSnapshot = async () => (await request("/unified/connections")).json();
const rollbackBatch = (importId: string) =>
  request("/unified/legacy/rollback", "POST", { importId, confirm: true });
const chatOptions = () =>
  app.inject({
    method: "GET",
    url: "/api/v1/ai/options",
    headers: { host: "localhost:39146", origin, cookie },
  });
const legacyFixture = () => ({
  display: "real",
  historyRounds: 11,
  vendors: [oldVendor],
  models: [{ ...oldModel, maxInput: 8192, maxOutput: 1024 }],
  officialSkills: [
    {
      id: "original",
      name: "Example",
      description: "Before",
      content: "Help",
      formats: [],
      enabled: true,
    },
  ],
});
async function seedImport() {
  const source = legacyFixture();
  await oldSettings(JSON.stringify(source));
  const initial = await previewBatch();
  const first = await confirmImport(initial);
  expect(first.statusCode).toBe(200);
  const { connections, models } = await hubSnapshot();
  return {
    source,
    initial,
    importId: first.json().id,
    connectionId: connections[0].id,
    modelId: models[0].id,
  };
}
async function bindTestChat(id: string) {
  // Stand in for an already probed test model without an external inference.
  await db
    .updateTable("ai_hub_models")
    .set((eb) => ({
      enabled: 1,
      verified_capabilities_json: eb.ref("capabilities_json"),
    }))
    .where("id", "=", id)
    .execute();
  const response = await request("/unified/slots/chat", "PUT", {
    modelId: id,
    revision: 0,
    confirmExternal: true,
  });
  expect(response.statusCode).toBe(200);
}
it.each([false, true])(
  "guard batch preserves import identity across skill saves (historical digest %s)",
  async (historical) => {
    const { source, initial, importId } = await seedImport();
    const { officialSkills, ...rest } = source;
    const hash = (object: unknown) =>
      createHash("sha256").update(JSON.stringify(object)).digest("hex");
    if (historical)
      await db
        .updateTable("ai_hub_imports")
        .set({ source_digest: hash(source) })
        .where("id", "=", importId)
        .execute();
    const before = await previewBatch();
    expect(before.activeImportId).toBe(importId);
    expect(before.digest).toBe(hash(rest));
    const save = await request("/unified/official-skills", "PUT", {
      revision: initial.revision,
      skills: [{ ...officialSkills[0], description: "After" }],
    });
    expect(save.statusCode).toBe(200);
    const current = await previewBatch();
    expect(current).toMatchObject({
      activeImportId: importId,
      digest: before.digest,
      revision: initial.revision + 1,
    });
    expect((await confirmImport(initial)).statusCode).toBe(409);
    expect((await confirmImport(current)).json()).toMatchObject({
      id: importId,
      idempotent: true,
    });
    expect((await hubSnapshot()).connections).toHaveLength(1);
    expect((await hubSnapshot()).models).toHaveLength(1);
    expect((await rollbackBatch(importId)).statusCode).toBe(200);
    expect((await confirmImport(current)).json()).toMatchObject({
      id: importId,
      idempotent: false,
    });
  },
);
it("guard batch refuses to guess the identity of a previously unmatched receipt", async () => {
  const { source, importId } = await seedImport();
  await db
    .updateTable("ai_hub_imports")
    .set({
      source_digest: createHash("sha256")
        .update(JSON.stringify(source))
        .digest("hex"),
    })
    .where("id", "=", importId)
    .execute();
  await db
    .updateTable("account_settings")
    .set({
      revision: 6,
      config: JSON.stringify({ ...source, officialSkills: [] }),
    })
    .where("id", "=", "ai")
    .execute();
  const preview = await previewBatch();
  expect(preview).toMatchObject({ available: false, activeImportId: null });
  expect(preview.warnings).toContain("legacy_items_skipped");
  expect((await confirmImport(preview)).statusCode).toBe(409);
  expect((await hubSnapshot()).connections).toHaveLength(1);
});
it.each([true, false])(
  "guard batch leaves manually added siblings usable through rollback and reimport (bound %s)",
  async (bound) => {
    const { connectionId, modelId, importId, initial } = await seedImport();
    const manual = await request(
      "/unified/connections/" + connectionId + "/models",
      "POST",
      { upstreamModel: "manual", alias: "Manual", capabilities: ["chat"] },
    );
    expect(manual.statusCode).toBe(200);
    if (bound) await bindTestChat(manual.json().id);
    const original = (await hubSnapshot()).connections[0];
    const before = await readOldSettings();
    expect((await rollbackBatch(importId)).statusCode).toBe(200);
    expect((await chatOptions()).statusCode).toBe(200);
    const left = await hubSnapshot();
    expect(left.connections).toEqual([original]);
    expect(left.models).toMatchObject([
      { id: manual.json().id, enabled: bound },
    ]);
    expect((await confirmImport(initial)).json()).toMatchObject({
      id: importId,
      idempotent: false,
    });
    const restored = await hubSnapshot();
    expect(restored.models).toHaveLength(2);
    expect(restored.models).toContainEqual(
      expect.objectContaining({ id: modelId, enabled: false }),
    );
    expect(restored.models).toContainEqual(
      expect.objectContaining({ id: manual.json().id, enabled: bound }),
    );
    expect(
      (
        await db
          .selectFrom("ai_hub_slots")
          .selectAll()
          .where("slot", "=", "chat")
          .executeTakeFirst()
      )?.hub_model_id,
    ).toBe(bound ? manual.json().id : undefined);
    expect(
      await db.selectFrom("ai_hub_credentials").select("id").execute(),
    ).toHaveLength(1);
    expect((await confirmImport(initial)).json().idempotent).toBe(true);
    expect((await rollbackBatch(importId)).statusCode).toBe(200);
    expect(await readOldSettings()).toEqual(before);
  },
);
it("guard batch reads validated fields around broken models without blocking a bound chat", async () => {
  const { source, modelId } = await seedImport();
  await bindTestChat(modelId);
  const { aiConfig } = await import("@core/modules/ai/config.js");
  for (const raw of [
    JSON.stringify({
      ...source,
      models: [
        ...source.models,
        { ...oldModel, id: "incomplete" },
        null,
        { ...source.models[0], id: "orphan", vendorId: "absent" },
      ],
    }),
    JSON.stringify({
      ...source,
      historyRounds: "broken",
      vendors: [null, oldVendor],
      display: "bad",
    }),
    '{"vendors":[',
    "null",
  ]) {
    await db
      .updateTable("account_settings")
      .set({ config: raw })
      .where("id", "=", "ai")
      .execute();
    const opts = await chatOptions();
    expect(opts.statusCode).toBe(200);
    expect(opts.json().defaultModel).toContain("hub:" + modelId);
    expect(opts.body).not.toContain(secret);
    const config = await aiConfig(db);
    if (raw.includes("incomplete")) {
      expect(config.models.map((m) => m.id)).toEqual(["old"]);
      expect(config).toMatchObject({ historyRounds: 11, display: "real" });
    }
    expect((await readOldSettings()).config).toBe(raw);
  }
});
it("guard batch skips invalid historical image overrides without rewriting policy", async () => {
  const { modelId } = await seedImport();
  await db
    .insertInto("ai_hub_policies")
    .values({
      id: "system",
      chat_member_switch_enabled: 0,
      display_mode: "alias",
      history_rounds: 7,
      max_steps: 12,
      memory_enabled: 1,
      image_generate_model_id: modelId,
      image_reference_model_id: randomUUID(),
      image_edit_model_id: null,
      web_search_service_id: null,
      web_fetch_service_id: null,
      revision: 1,
      updated_at: new Date().toISOString(),
    })
    .execute();
  expect((await chatOptions()).statusCode).toBe(200);
  const { aiConfig } = await import("@core/modules/ai/config.js");
  expect((await aiConfig(db)).imageToolModels?.generate).toBeUndefined();
  const { slots } = (await request("/unified/slots")).json();
  expect(slots).toContainEqual(
    expect.objectContaining({
      slot: "image_generation",
      fallbackConfigured: false,
    }),
  );
  expect((await hubSnapshot()).policy.image_generate_model_id).toBe(modelId);
});

it("guard batch retains a referenced connection and denies a stale probe after rollback", async () => {
  const { modelId, connectionId, importId, initial } = await seedImport();
  await bindTestChat(modelId);
  const opts = await chatOptions();
  const user = await db
    .selectFrom("users")
    .select("id")
    .executeTakeFirstOrThrow();
  await db
    .updateTable("ai_users")
    .set({ default_model: opts.json().defaultModel })
    .where("user_id", "=", user.id)
    .execute();
  const ref = await db
    .selectFrom("ai_users")
    .select("default_model")
    .where("user_id", "=", user.id)
    .executeTakeFirstOrThrow();
  expect(ref.default_model).toContain(modelId);
  const before = (await hubSnapshot()).connections[0];
  expect((await rollbackBatch(importId)).statusCode).toBe(200);
  expect((await hubSnapshot()).connections).toEqual([before]);
  expect((await hubSnapshot()).models).toHaveLength(0);
  const { markUnifiedModelVerified } =
    await import("@core/modules/ai/hub-unification.js");
  await expect(
    markUnifiedModelVerified(db, user.id, modelId, 1, "chat", 1),
  ).rejects.toMatchObject({ status: 409 });
  expect((await confirmImport(initial)).json().id).toBe(importId);
  await expect(
    markUnifiedModelVerified(db, user.id, modelId, 1, "chat", 1),
  ).rejects.toMatchObject({ status: 409 });
  expect((await hubSnapshot()).connections[0]).toMatchObject({
    id: connectionId,
  });
  expect((await hubSnapshot()).models).toMatchObject([
    { id: modelId, enabled: false },
  ]);
  expect(
    (await db.selectFrom("ai_hub_slots").selectAll().executeTakeFirstOrThrow())
      .hub_model_id,
  ).toBeNull();
});
it("guard batch blocks active image policy rollback atomically and rejects attaching to a retired parent", async () => {
  const { connectionId, modelId, importId } = await seedImport();
  await db
    .updateTable("ai_hub_models")
    .set({
      enabled: 1,
      capabilities_json: JSON.stringify(["image_generation"]),
      verified_capabilities_json: JSON.stringify(["image_generation"]),
    })
    .where("id", "=", modelId)
    .execute();
  await db
    .insertInto("ai_hub_policies")
    .values({
      id: "system",
      chat_member_switch_enabled: 0,
      display_mode: "alias",
      history_rounds: 7,
      max_steps: 12,
      memory_enabled: 1,
      image_generate_model_id: null,
      image_reference_model_id: null,
      image_edit_model_id: modelId,
      web_search_service_id: null,
      web_fetch_service_id: null,
      revision: 1,
      updated_at: new Date().toISOString(),
    })
    .execute();
  expect((await rollbackBatch(importId)).statusCode).toBe(409);
  expect((await previewBatch()).activeImportId).toBe(importId);
  expect((await hubSnapshot()).models).toMatchObject([
    { id: modelId, enabled: true },
  ]);
  await db
    .updateTable("ai_hub_policies")
    .set({ image_edit_model_id: null })
    .where("id", "=", "system")
    .execute();
  expect((await rollbackBatch(importId)).statusCode).toBe(200);
  const r = await request(
    "/unified/connections/" + connectionId + "/models",
    "POST",
    { upstreamModel: "late", alias: "Late", capabilities: ["chat"] },
  );
  expect(r.statusCode).toBe(409);
});

it("skips ambiguous vendor identifiers without discarding unrelated connections", async () => {
  const source = legacyFixture();
  source.vendors.push(
    { ...oldVendor, baseUrl: upstream + "/api/v1" },
    { ...oldVendor, id: "unique" },
  );
  source.models.push({ ...source.models[0]!, id: "safe", vendorId: "unique" });
  await oldSettings(JSON.stringify(source));
  const preview = await previewBatch();
  expect(preview.warnings).toContain("legacy_items_skipped");
  expect(preview.vendors.map((v: { id: string }) => v.id)).toEqual(["unique"]);
  expect(preview.models.map((m: { id: string }) => m.id)).toEqual(["safe"]);
  expect((await confirmImport(preview)).statusCode).toBe(200);
  expect((await hubSnapshot()).connections).toHaveLength(1);
});

it("keys migration reminders to the authenticated login and ignores settings created for skills alone", async () => {
  const first = await previewBatch();
  expect(first.hasLegacy).toBe(false);
  expect(first.noticeScope).toMatch(/^[a-f0-9]{64}$/);
  expect(cookie).not.toContain(first.noticeScope);
  const result = await request("/unified/official-skills", "PUT", {
    revision: 0,
    skills: [],
  });
  expect(result.statusCode).toBe(200);
  expect(await previewBatch()).toMatchObject({
    hasLegacy: false,
    noticeScope: first.noticeScope,
  });
  await db
    .updateTable("account_settings")
    .set({ config: JSON.stringify(legacyFixture()) })
    .where("id", "=", "ai")
    .execute();
  expect(await previewBatch()).toMatchObject({
    hasLegacy: true,
    noticeScope: first.noticeScope,
  });
  const account = adminLogin;
  for (let n = 0; n < 2; n++) {
    const previous = (await previewBatch()).noticeScope;
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { host: "localhost:39146", origin },
      payload: account,
    });
    cookie = String(login.headers["set-cookie"]).split(";")[0]!;
    const scope = (await previewBatch()).noticeScope;
    expect(scope).toMatch(/^[a-f0-9]{64}$/);
    expect(scope).not.toBe(previous);
  }
});

it("retains only explicitly tuned manual fields and can reset them without reviving disabled skills", async () => {
  const path = "/unified/official-skills";
  const { skills, revision } = (await request(path)).json();
  const [first, ...others] = skills;
  expect(skills.map((skill: { id: string }) => skill.id)).toEqual([
    "writing",
    "spreadsheet",
    "canvas",
    "presentation",
    "knowledge",
    "files",
  ]);
  const edited = {
    ...first,
    enabled: false,
    name: "stale",
    content: "Team style",
    overrideFields: ["content"],
  };
  const write = await request(path, "PUT", {
    revision,
    skills: [edited, ...others],
  });
  expect(write.statusCode).toBe(200);
  const current = (await request(path)).json();
  expect(current.skills[0]).toMatchObject({
    name: first.name,
    content: "Team style",
    enabled: false,
    overrideFields: ["content"],
  });
  const reset = await request(path, "PUT", {
    revision: current.revision,
    skills: [{ ...edited, overrideFields: [] }, ...others],
  });
  expect(reset.statusCode).toBe(200);
  expect((await request(path)).json().skills[0]).toEqual({
    ...first,
    enabled: false,
  });
  expect(
    (
      await request(path, "PUT", {
        revision: current.revision,
        skills: [edited],
      })
    ).statusCode,
  ).toBe(409);
});
