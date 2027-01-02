import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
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
  for (const [path, method] of [
    ["/unified/legacy/preview", "GET"],
    ["/unified/legacy/import", "POST"],
    ["/unified/legacy/rollback", "POST"],
  ] as const) {
    const response = await request(path, method);
    expect(response.statusCode).toBe(404);
  }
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

it("keeps historical receipts and unknown settings intact when competing skill saves race", async () => {
  const actor = await db.selectFrom("users").select("id").executeTakeFirstOrThrow();
  const receipt = {
    id: randomUUID(),
    actor_id: actor.id,
    source_revision: 4,
    source_digest: randomBytes(32).toString("hex"),
    status: "rolled_back",
    mapping_json: JSON.stringify({ models: [randomUUID()] }),
    warnings_json: "[]",
    created_at: new Date().toISOString(),
    completed_at: null,
  };
  await db.insertInto("ai_hub_imports").values(receipt).execute();
  const original = {
    vendors: [oldVendor],
    models: [oldModel],
    unknownSetting: { preserved: true },
  };
  await oldSettings(JSON.stringify(original));
  const path = "/unified/official-skills";
  const { skills } = (await request(path)).json();
  const writes = await Promise.all(
    [true, false].map((enabled) =>
      request(path, "PUT", {
        revision: 4,
        skills: [{ ...skills[0], enabled }],
      }),
    ),
  );
  expect(writes.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  const stored = await readOldSettings();
  expect(stored.revision).toBe(5);
  expect(JSON.parse(stored.config)).toEqual({
    ...original,
    officialSkills: writes.find((r) => r.statusCode === 200)!.json().skills,
  });
  expect(await db.selectFrom("ai_hub_imports").selectAll().execute()).toEqual([receipt]);
  expect(await db.selectFrom("ai_hub_connections").select("id").execute()).toEqual([]);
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
  expect((await request("/unified/slots")).json().slots).toHaveLength(6);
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
  expect(readLegacy.statusCode).toBe(404);
  expect(readLegacy.body).not.toContain(secret);
});

const hubSnapshot = async () => (await request("/unified/connections")).json();
const chatOptions = () =>
  app.inject({
    method: "GET",
    url: "/api/v1/ai/options",
    headers: { host: "localhost:39146", origin, cookie },
  });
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
async function pendingChat() {
  const connection = await request("/unified/connections", "POST", {
    name: "Local", source: "direct", providerFamily: "compatible",
    protocol: "openai_compatible", origin: upstream, basePath: "/v1", credential: secret,
  });
  const added = await request("/unified/connections/" + connection.json().id + "/models", "POST", {
    upstreamModel: "chat-model", alias: "Legacy Chat", capabilities: ["chat"],
  });
  expect(added.statusCode).toBe(200);
  return added.json().id;
}

it("never revives JSON models, media, services or preferences before or after binding the same upstream in Hub", async () => {
  const source = JSON.stringify({
    vendors: [oldVendor], display: "real", historyRounds: 11, memoryEnabled: false,
    models: [{ ...oldModel, maxInput: 8192, maxOutput: 1024, vision: true }],
    defaultModel: oldModel.id, mediaModel: oldModel.id, imageModel: oldModel.id,
    imageToolModels: { edit: oldModel.id }, webSearch: { provider: "brave", apiKey: secret },
  });
  await oldSettings(source);
  const { aiConfig, requireInferenceModel } = await import("@core/modules/ai/config.js");
  const actor = await db.selectFrom("users").select("id").executeTakeFirstOrThrow();
  expect(await aiConfig(db)).toMatchObject({
    display: "alias", historyRounds: 6, memoryEnabled: true, defaultModel: "", models: [], vendors: [],
  });
  expect(Object.values(await readFallbackHints()).every(value => !value)).toBe(true);
  expect((await chatOptions()).json().models).toEqual([]);
  const id = await pendingChat();
  await bindTestChat(id);
  await expect(requireInferenceModel(db, actor.id, oldModel.id)).rejects.toMatchObject({ status: 403 });
  const response = await chatOptions();
  expect(response.statusCode).toBe(200);
  expect(response.body).not.toContain(secret);
  expect(response.json().models).toHaveLength(1);
  expect(response.json().models[0].id).toBe("hub:" + id + ":c:1");
  expect(await readOldSettings()).toEqual({ revision: 4, config: source });
});

it("guard batch skips invalid historical image overrides without rewriting policy", async () => {
  const modelId = await pendingChat();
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
