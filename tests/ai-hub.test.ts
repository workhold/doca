import { rerankPassages } from "@server/services/ai/rerank.js";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { createApp } from "@server/app/create-app.js";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import {
  aiDefaults,
  availableModels,
  requireInferenceModel,
} from "@core/modules/ai/config.js";
import { beginRerankCall, settleCall } from "@core/modules/ai/usage.js";
import { createChunkEmbedder } from "@server/services/search/chunk-embedder.js";
import { embeddingIndexVersion } from "@core/modules/ai/embeddings.js";
import { addHubEntry } from "@core/modules/ai/hub.js";
import type { DB } from "@db/index.js";
import { openTestDatabase } from "./database.js";
import { completionResponse } from "./ai-mock.js";

const origin = "http://localhost:39135",
  upstream = "http://localhost:39147",
  secret = randomUUID();
let db: DB,
  app: Awaited<ReturnType<typeof createApp>>,
  actor: Actor,
  cookie: string;
let calls: string[], unhealthy: boolean;
const provider: typeof fetch = async (url, init) => {
  if (init?.method === "GET") {
    calls.push(String(url));
    return Response.json({ data: [{ id: "fixture-chat", apiKey: secret }] });
  }
  const body = JSON.parse(String(init?.body));
  calls.push(String(url));
  if (unhealthy) throw new Error(secret);
  if (String(url).endsWith("/embeddings"))
    return Response.json({
      data: [{ index: 0, embedding: [0, 1, 2] }],
      usage: { total_tokens: 2 },
    });
  if (String(url).endsWith("/rerank"))
    return Response.json({
      results: [
        { index: 1, relevance_score: 1 },
        { index: 0, relevance_score: 0 },
      ],
      usage: { total_tokens: 1 },
    });
  const tool = body.tools?.length;
  const message = tool
    ? {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "h",
            type: "function",
            function: { name: "doca_health", arguments: "{}" },
          },
        ],
      }
    : { role: "assistant", content: body.stream ? '{"claims":[]}' : "RED" };
  return completionResponse(
    {
      model: body.model,
      choices: [
        { index: 0, finish_reason: tool ? "tool_calls" : "stop", message },
      ],
      usage: { prompt_tokens: 12, completion_tokens: 3 },
    },
    body.stream,
  );
};
function call(
  path: string,
  payload?: object,
  method: "PUT" | "GET" | "POST" | "PATCH" | "DELETE" = payload
    ? "POST"
    : "GET",
  token = cookie,
) {
  return app.inject({
    method,
    url: "/api/v1/admin/ai/hub" + path,
    headers: { host: "localhost:39135", origin, cookie: token },
    ...(payload ? { payload } : {}),
  });
}
function unified(
  path: string,
  payload?: object,
  method: "PUT" | "GET" | "POST" | "PATCH" | "DELETE" = payload
    ? "POST"
    : "GET",
  token = cookie,
) {
  return app.inject({
    method,
    url: "/api/v1/admin/ai/hub/unified" + path,
    headers: { host: "localhost:39135", origin, cookie: token },
    ...(payload ? { payload } : {}),
  });
}
const entry = {
  provider: "compatible",
  source: "direct",
  origin: upstream,
  basePath: "/api/v1/",
  model: "demo",
  alias: "Demo",
  capabilities: ["chat", "vision", "search_summary"],
  apiKey: secret,
  maxInput: 64000,
  maxOutput: 2048,
};
async function add(overrides: object = {}) {
  const data = { ...entry, ...overrides } as typeof entry & {
    gateway?: string;
    dimensions?: number;
  };
  const connection = await unified("/connections", {
    name: `Fixture ${data.model}`,
    source: data.source,
    providerFamily: data.provider,
    ...(data.source === "gateway"
      ? { gatewayKind: data.gateway ?? "openai-compatible" }
      : {}),
    protocol: "openai_compatible",
    origin: data.origin,
    basePath: data.basePath.replace(/\/$/, ""),
    credential: data.apiKey,
  });
  expect(connection.statusCode, connection.body).toBe(200);
  expect(connection.body).not.toContain(secret);
  const model = await unified(`/connections/${connection.json().id}/models`, {
    upstreamModel: data.model,
    alias: data.alias,
    capabilities: data.capabilities,
    dimensions: data.dimensions ?? null,
    contextLimit: data.maxInput,
    maxOutput: data.maxOutput,
  });
  expect(model.statusCode, model.body).toBe(200);
  expect(model.body).not.toContain(secret);
  const modelId = model.json().id as string;
  // The helper creates through the public Connection → Models contract. The
  // individual tests exercise probing separately, so mark this fixture as an
  // already verified candidate without making an upstream request here.
  await db
    .updateTable("ai_hub_models")
    .set((eb) => ({
      enabled: 1,
      verified_capabilities_json: eb.ref("capabilities_json"),
    }))
    .where("id", "=", modelId)
    .execute();
  return modelId;
}
function bind(slot: string, modelId: string | null, revision = 0) {
  const route = modelId?.startsWith("hub:") ? call : unified;
  return route(
    "/slots/" + slot,
    { modelId, revision, confirmExternal: true },
    "PUT",
  );
}
beforeEach(async () => {
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", upstream);
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  const login = { login: "owner", password: randomUUID() };
  actor = {
    ...(await createUser(
      db,
      { ...login, displayName: "Owner" },
      { bootstrap: true },
    )),
    admin: 1,
  };
  await db.insertInto("account_settings").values({id: "ai", revision: 1, config: JSON.stringify({
      ...aiDefaults,
      defaultModel: "old",
      vendors: [
        {
          id: "legacy",
          name: "Old",
          provider: "compatible",
          baseUrl: upstream + "/v1",
          apiKey: randomUUID(),
          enabled: true,
        },
      ],
      models: [
        {
          id: "old",
          vendorId: "legacy",
          model: "prior",
          alias: "Old",
          enabled: true,
          maxInput: 64000,
          maxOutput: 2048,
          tools: true,
        },
      ],
    })}).execute();
  calls = [];
  unhealthy = false;
  app = await createApp(db, {
    origin,
    ai: { memory: { driver: "sqlite", url: ":memory:" }, fetch: provider },
  });
  cookie = String(
    (
      await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { origin, host: "localhost:39135" },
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
it("keeps credentials sealed, avoids legacy writes and applies probe + CAS on each slot", async () => {
  const legacy = () =>
    db
      .selectFrom("account_settings")
      .selectAll()
      .where("id", "=", "ai")
      .executeTakeFirstOrThrow();
  const old = await legacy();
  expect((await call("", undefined, "GET", "")).statusCode).toBe(401);
  const legacyWrite = await call("/models", entry);
  expect(legacyWrite.statusCode).toBe(410);
  expect(legacyWrite.json()).toMatchObject({ message: "ai_hub_required" });
  const id = await add();
  expect(calls).toHaveLength(0);
  expect((await availableModels(db, actor.id)).config.defaultModel).toBe("");
  const test = await unified(
    `/models/${id}/probe`,
    { slot: "chat", revision: 1 },
    "POST",
  );
  expect(test.json()).toMatchObject({ ok: true });
  expect(calls).toEqual([upstream + "/api/v1/chat/completions"]);
  expect((await bind("chat", id)).statusCode).toBe(200);
  expect((await bind("chat", null)).statusCode).toBe(409);
  expect((await bind("vision", id)).statusCode).toBe(200);
  const { config } = await availableModels(db, actor.id);
  expect(config.defaultModel).toBe("hub:" + id + ":c:1");
  expect(config.mediaModel).toBe("hub:" + id + ":v:1");
  expect(
    (await requireInferenceModel(db, actor.id, config.defaultModel)).model
      .apiKey,
  ).toBe(secret);
  unhealthy = true;
  const failedModel = await add({ model: "replacement" });
  const failed = await unified(
    `/models/${failedModel}/probe`,
    { slot: "chat", revision: 1 },
    "POST",
  );
  expect(failed.statusCode).toBe(502);
  expect(failed.body).not.toContain(secret);
  expect((await availableModels(db, actor.id)).config.defaultModel).toBe(
    "hub:" + id + ":c:1",
  );
  const dto = await call("");
  expect(dto.json().slots.chat).toMatchObject({ modelId: id, revision: 1 });
  const unifiedDto = await unified("/connections");
  expect(unifiedDto.json().connections[0]).toMatchObject({
    basePath: "/api/v1",
  });
  expect(unifiedDto.json().models[0]).toMatchObject({ upstreamModel: "demo" });
  const secrets = await db
    .selectFrom("ai_hub_credentials")
    .selectAll()
    .execute();
  expect(secrets).toHaveLength(2);
  for (const data of [
    dto.body,
    secrets,
    await db.selectFrom("ai_hub_catalog").selectAll().execute(),
    await db.selectFrom("ai_calls").selectAll().execute(),
    await db.selectFrom("security_audit").selectAll().execute(),
  ])
    expect(JSON.stringify(data)).not.toContain(secret);
  expect(await legacy()).toEqual(old);
  expect((await bind("chat", null, 1)).statusCode).toBe(200);
  expect((await availableModels(db, actor.id)).config.defaultModel).toBe("");
});
it("rejects invalid origin and traversal before any probe, uses canonical gateway path", async () => {
  for (const origin of [
    "https://wrong.invalid",
    "https://name@fixture.invalid",
    "https://fixture.invalid?",
    "https://fixture.invalid#",
    "https://fixture.invalid/../",
  ])
    expect(
      (
        await unified("/connections", {
          name: "Invalid origin",
          source: "direct",
          providerFamily: "compatible",
          protocol: "openai_compatible",
          origin,
          basePath: "/api/v1",
          credential: secret,
        })
      ).statusCode,
    ).toBe(400);
  for (const basePath of [
    "/api/../v1",
    "/api/%2e%2e/v1",
    "//host",
    "/v1?key",
    "/v1#",
    "/api\\v1",
  ])
    expect(
      (
        await unified("/connections", {
          name: "Invalid base path",
          source: "direct",
          providerFamily: "compatible",
          protocol: "openai_compatible",
          origin: upstream,
          basePath,
          credential: secret,
        })
      ).statusCode,
    ).toBe(400);
  expect(calls).toHaveLength(0);
  const id = await add({
    source: "gateway",
    gateway: "litellm",
    origin: "http://LOCALHOST:39147",
  });
  const reprobe = await unified(
    `/models/${id}/probe`,
    { slot: "chat", revision: 1 },
    "POST",
  );
  expect(reprobe.statusCode).toBe(200);
  expect((await bind("chat", id)).statusCode).toBe(200);
  expect(calls).toEqual([upstream + "/api/v1/chat/completions"]);
});
it("discovers through a trusted proxy using only the bound credential and no implicit grants", async () => {
  const base = upstream + "/gateway/v1";
  vi.stubEnv("DOCA_AI_HUB_GATEWAY_BASES", base);
  // Discovery is the catalog's historical read-only path. Seed that legacy
  // fixture directly while all new model writes go through Connection → Models.
  const legacy = await addHubEntry(db, actor.id, {
    ...entry,
    provider: "compatible",
    source: "gateway",
    gateway: "new-api",
    origin: upstream,
    basePath: "/gateway/v1",
    apiKey: secret,
    inputRate: 1,
    outputRate: 1,
  } as Parameters<typeof addHubEntry>[2]);
  const id = legacy.id;
  const body = { modelId: id };
  expect((await call("/discover", body, "POST", "")).statusCode).toBe(401);
  expect(
    (await call("/discover", { ...body, origin: upstream })).statusCode,
  ).toBe(400);
  const result = await call("/discover", body);
  expect(result.headers["cache-control"]).toContain("no-store");
  expect(result.json()).toEqual({
    models: [{ id: "fixture-chat" }],
    truncated: false,
  });
  expect((await call("")).json().slots.chat.modelId).toBeNull();
  expect((await bind("chat", id)).statusCode).toBe(200);
  vi.stubEnv("DOCA_AI_HUB_GATEWAY_BASES", "");
  expect((await call("/discover", body)).statusCode).toBe(400);
  expect(calls).toEqual([base + "/models", base + "/chat/completions"]);
});
it("meters embedding as site or member, gates rerank by RAG and protects active vector spaces", async () => {
  const embedding = await add({
    model: "embed",
    capabilities: ["embedding"],
    dimensions: 3,
  });
  const ranker = await add({ model: "ranker", capabilities: ["rerank"] });
  expect((await bind("embedding", embedding)).statusCode).toBe(200);
  expect((await bind("rerank", ranker)).statusCode).toBe(200);
  await db.updateTable("search_settings").set({ enabled: 1 }).execute();
  const embed = createChunkEmbedder(db, provider);
  expect(await embed.queryVector("hello", actor)).toEqual([0, 1, 2]);
  await expect(
    beginRerankCall(db, actor.id, ranker, "retrieve", 10),
  ).rejects.toThrow();
  await db.updateTable("search_settings").set({ rag_enabled: 1 }).execute();
  const rank = await beginRerankCall(db, actor.id, ranker, "retrieve", 10);
  expect(rank.model.id).toBe(ranker);
  await settleCall(db, rank.id, { input: 7, output: 0 });
  const rows = await db
    .selectFrom("ai_calls")
    .selectAll()
    .where("state", "=", "confirmed")
    .execute();
  expect(rows.map((r) => r.model_id).sort()).toEqual(
    [embedding, ranker].sort(),
  );
  expect(rows.every((r) => r.user_id === actor.id)).toBe(true);
  await db
    .updateTable("search_settings")
    .set({ chunk_index_version: "v2-current" })
    .execute();
  expect(
    (
      await bind(
        "embedding",
        await add({
          model: "different",
          capabilities: ["embedding"],
          dimensions: 3,
        }),
        1,
      )
    ).statusCode,
  ).toBe(409);
  expect(
    (
      await db
        .selectFrom("search_settings")
        .selectAll()
        .executeTakeFirstOrThrow()
    ).chunk_index_version,
  ).toBe("v2-current");
});

it("revokes only the switched route even if another slot uses the same model, including ABA", async () => {
  const id = await add();
  await bind("chat", id);
  await bind("vision", id);
  const { config } = await availableModels(db, actor.id);
  expect(config.defaultModel).not.toBe(config.mediaModel);
  await bind("chat", null, 1);
  await expect(
    requireInferenceModel(db, actor.id, config.defaultModel),
  ).rejects.toThrow();
  await bind("chat", id, 2);
  await expect(
    requireInferenceModel(db, actor.id, config.defaultModel),
  ).rejects.toThrow();
  expect(
    (await requireInferenceModel(db, actor.id, config.mediaModel!)).model
      .vision,
  ).toBe(true);
});

it("never decrypts an unrelated vision credential during chat admission", async () => {
  const id = await add();
  const vision = await add({ model: "separate" });
  await bind("chat", id);
  await bind("vision", vision);
  const { config } = await availableModels(db, actor.id);
  const row = await db
    .selectFrom("ai_hub_models")
    .selectAll()
    .where("id", "=", vision)
    .executeTakeFirstOrThrow();
  const connection = await db
    .selectFrom("ai_hub_connections")
    .select(["credential_ref"])
    .where("id", "=", row.connection_id)
    .executeTakeFirstOrThrow();
  await db
    .updateTable("ai_hub_credentials")
    .set({ sealed: "{}" })
    .where("id", "=", connection.credential_ref!)
    .execute();
  expect(
    (await requireInferenceModel(db, actor.id, config.defaultModel)).model
      .apiKey,
  ).toBe(secret);
  await expect(
    requireInferenceModel(db, actor.id, config.mediaModel!),
  ).rejects.toThrow();
});

it("serializes concurrent bindings and refuses to activate after the probing admin loses access", async () => {
  const id = await add();
  const results = await Promise.all([bind("chat", id), bind("chat", id)]);
  expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  await db
    .updateTable("users")
    .set({ admin: 0 })
    .where("id", "=", actor.id)
    .execute();
  expect((await bind("vision", id)).statusCode).toBe(403);
  expect(
    await db
      .selectFrom("ai_hub_slots")
      .selectAll()
      .where("slot", "=", "vision")
      .execute(),
  ).toEqual([]);
});

it("keeps site indexing separate and lets an admin stop outbound embedding without replacing a live space", async () => {
  const id = await add({ capabilities: ["embedding"], dimensions: 3 });
  expect((await bind("embedding", id)).statusCode).toBe(200);
  await db
    .updateTable("search_settings")
    .set({ enabled: 1, chunk_index_version: "v2-old" })
    .execute();
  const embed = createChunkEmbedder(db, provider);
  await expect(
    embed.embedChunks(
      [{ id: "chunk", text: "sample", content_hash: "a" }],
      true,
    ),
  ).rejects.toMatchObject({ status: 409 });
  await db
    .updateTable("search_settings")
    .set({
      chunk_index_version: embeddingIndexVersion(
        await embed.modelFingerprint(),
      ),
    })
    .execute();
  const rows = await embed.embedChunks(
    [{ id: "chunk", text: "sample", content_hash: "a" }],
    true,
  );
  expect(rows.get("chunk")?.vector).toEqual([0, 1, 2]);
  expect(
    await db
      .selectFrom("ai_calls")
      .select(["user_id", "model_id"])
      .where("state", "=", "confirmed")
      .execute(),
  ).toEqual([{ user_id: "site:search-index", model_id: id }]);
  const stopped = await bind("embedding", null, 1);
  expect(stopped.statusCode, stopped.body).toBe(409);
  expect(stopped.json()).toMatchObject({ message: "ai_hub_rebuild_required" });
  expect(await embed.queryVector("secret", actor)).toEqual([0, 1, 2]);
  expect(calls).toHaveLength(2);
});

it("diagnoses local credentials and inherited summary routing without probing or returning configuration", async () => {
  const id = await add();
  expect((await bind("chat", id)).statusCode).toBe(200);
  const first = await call("/diagnostics");
  expect(first.statusCode).toBe(200);
  expect(first.json().slots).toMatchObject({
    chat: { source: "hub", status: "configured", revision: 1 },
    search_summary: { source: "chat", status: "configured", revision: 0 },
    vision: { source: "none", status: "unbound", revision: 0 },
  });
  await db
    .updateTable("ai_hub_credentials")
    .set({ sealed: '{"value":"' + secret + '"}' })
    .execute();
  const broken = await call("/diagnostics");
  expect(broken.json().slots.chat.status).toBe("unavailable");
  expect(broken.json().slots.search_summary.status).toBe("unavailable");
  expect(broken.body).not.toContain(secret);
  expect(broken.body).not.toContain(upstream);
  expect(calls).toHaveLength(0);
});

it.each(["direct", "gateway"])(
  "accounts for failed %s vectors and interrupted reranking exactly once per attempt",
  async (source) => {
    const options = source === "direct" ? {} : { source, gateway: "bifrost" };
    const embedding = await add({
      ...options,
      model: "embed",
      capabilities: ["embedding"],
      dimensions: 3,
    });
    const rerank = await add({
      ...options,
      model: "rank",
      capabilities: ["rerank"],
    });
    expect((await bind("embedding", embedding)).statusCode).toBe(200);
    expect((await bind("rerank", rerank)).statusCode).toBe(200);
    await db
      .updateTable("search_settings")
      .set({ enabled: 1, rag_enabled: 1 })
      .execute();
    const attempts: string[] = [];
    const embedder = createChunkEmbedder(db, async (url) => {
      attempts.push(String(url));
      return Response.json({
        data: [{ embedding: [1] }],
        usage: { total_tokens: 9, extra: secret },
      });
    });
    await expect(
      embedder.queryVector("invalid dimensions", actor),
    ).rejects.toMatchObject({ status: 502 });
    const rank = {
      userId: actor.id,
      modelId: rerank,
      query: "query",
      documents: ["one", "two"],
    };
    const cancelled = new AbortController();
    await expect(
      rerankPassages(db, { ...rank, signal: cancelled.signal }, async (url) => {
        attempts.push(String(url));
        cancelled.abort();
        return new Promise<Response>(() => {});
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    const fallback = await rerankPassages(db, rank, async (url) => {
      attempts.push(String(url));
      return new Promise<Response>(() => {});
    });
    expect(fallback).toEqual({ status: "timeout", order: [0, 1] });
    expect(attempts.map((url) => new URL(url).pathname)).toEqual([
      "/api/v1/embeddings",
      "/api/v1/rerank",
      "/api/v1/rerank",
    ]);
    const rows = await db
      .selectFrom("ai_calls")
      .selectAll()
      .where("state", "!=", "site_test")
      .execute();
    expect(rows).toHaveLength(3);
    expect(JSON.stringify(rows)).not.toContain(secret);
    expect(
      rows.filter((r) => r.model_id === rerank).map((r) => r.state),
    ).toEqual(["pending", "pending"]);
    expect(rows.find((r) => r.model_id === embedding)).toMatchObject({
      // Known provider consumption remains confirmed despite the rejected vector.
      state: "confirmed",
      input_tokens: 9,
    });
  },
);

async function mixedCandidate(keyless = false) {
  const connection = await unified("/connections", {
    name: "Multi",
    source: "gateway",
    gatewayKind: "openai-compatible",
    providerFamily: "compatible",
    protocol: "openai_compatible",
    origin: upstream,
    basePath: "/v1",
    ...(keyless ? {} : { credential: secret }),
  });
  expect(connection.statusCode).toBe(200);
  const connectionId = connection.json().id;
  const path = "/connections/" + connectionId + "/models";
  const model = {
    upstreamModel: "mixed",
    alias: "Mixed",
    pdfEnabled: true,
    capabilities: ["chat", "vision", "image_generation", "search_summary"],
    memberSelectable: true,
  };
  const created = await unified(path, model);
  expect(created.statusCode).toBe(200);
  const id = created.json().id;
  const resource = "/models/" + id;
  const probe = (slot: string, revision: number) =>
    unified(resource + "/probe", { slot, revision });
  const patch = (
    revision: number,
    capabilities: string[],
    dimensions?: number,
  ) => unified(resource, { revision, capabilities, dimensions }, "PATCH");
  return { created, connectionId, id, path, model, resource, probe, patch };
}

it("scopes multi-role probes, changes and runtime grants to a single verified capability", async () => {
  const { created, id, resource, probe, patch } = await mixedCandidate();
  expect(created.json()).toMatchObject({
    enabled: false,
    verifiedCapabilities: [],
  });
  expect((await unified(resource + "/probe", {})).statusCode).toBe(400);
  expect((await probe("rerank", 1)).statusCode).toBe(400);
  expect(calls).toHaveLength(0);
  const chat = await probe("chat", 1);
  expect(chat.statusCode, chat.body).toBe(200);
  expect(chat.json()).toMatchObject({
    revision: 2,
    verifiedCapabilities: ["chat"],
  });
  expect(chat.json().elapsedMs).toBeGreaterThan(0);
  expect((await probe("vision", 1)).statusCode).toBe(409);
  expect(calls).toHaveLength(1);
  expect((await bind("chat", id)).statusCode).toBe(200);
  for (const cap of ["vision", "search_summary", "image_generation"])
    expect((await bind(cap, id)).statusCode).toBe(409);
  const { hubModel } = await import("@core/modules/ai/hub.js");
  await expect(hubModel(db, id, "search_summary")).rejects.toMatchObject({
    status: 409,
  });
  expect(await hubModel(db, id, "chat")).toMatchObject({
    tools: true,
    vision: false,
    imageGeneration: false,
  });
  expect((await patch(2, ["vision"])).statusCode).toBe(409);
  expect((await patch(2, ["chat", "vision", "rerank"])).json()).toMatchObject({
    verifiedCapabilities: ["chat"],
    revision: 3,
  });
  expect((await probe("vision", 3)).json()).toMatchObject({
    revision: 4,
    verifiedCapabilities: ["chat", "vision"],
  });
  expect((await bind("vision", id)).statusCode).toBe(200);
  expect((await probe("rerank", 4)).json()).toMatchObject({
    revision: 5,
    verifiedCapabilities: ["chat", "vision", "rerank"],
  });
  expect((await bind("rerank", id)).statusCode).toBe(200);
  expect(await hubModel(db, id, "rerank")).toMatchObject({
    rerank: true,
    tools: false,
    vision: false,
  });
  expect(await hubModel(db, id, "chat")).toMatchObject({
    tools: true,
    vision: true,
    rerank: false,
  });
  expect((await patch(5, ["chat", "vision"])).statusCode).toBe(409);
  expect((await bind("rerank", null, 1)).statusCode).toBe(200);
  expect(
    (await patch(5, ["chat", "vision"])).json().verifiedCapabilities,
  ).toEqual(["chat", "vision"]);
  expect(
    (await patch(6, ["chat", "vision", "rerank"])).json().verifiedCapabilities,
  ).toEqual(["chat", "vision"]);
  expect((await bind("rerank", id, 2)).statusCode).toBe(409);
});

it("retains only verifiable grandfathered grants and fails closed for empty and malformed sets", async () => {
  const { id, patch } = await mixedCandidate();
  const change = (value: string | null, enabled = 1) =>
    db
      .updateTable("ai_hub_models")
      .set({ verified_capabilities_json: value, enabled })
      .where("id", "=", id)
      .execute();
  const read = async () => (await unified("/connections")).json().models[0];
  for (const value of ["[]", "invalid", "{}", '["rerank"]']) {
    await change(value);
    expect((await read()).verifiedCapabilities).toEqual([]);
    expect((await bind("chat", id)).statusCode).toBe(409);
  }
  await change(null, 0);
  expect((await read()).verifiedCapabilities).toEqual([]);
  await change(null);
  expect((await read()).verifiedCapabilities).toEqual([
    "chat",
    "vision",
    "image_generation",
    "search_summary",
  ]);
  expect((await patch(1, ["chat", "embedding"])).statusCode).toBe(400);
  const edited = await patch(1, ["chat", "embedding"], 3);
  expect(edited.json()).toMatchObject({
    enabled: true,
    verifiedCapabilities: ["chat"],
    dimensions: 3,
  });
  expect((await bind("embedding", id)).statusCode).toBe(409);
  expect((await patch(2, ["embedding"], 3)).json()).toMatchObject({
    enabled: false,
    verifiedCapabilities: [],
  });
});

it("restores archived upstream identity with fresh metadata and no inherited grants", async () => {
  const { id, path, model, resource, probe } = await mixedCandidate();
  // A prior verified row without any historical call references can be archived.
  await db
    .updateTable("ai_hub_models")
    .set({ enabled: 1, revision: 2, verified_capabilities_json: '["vision"]' })
    .where("id", "=", id)
    .execute();
  expect((await unified(path, model)).statusCode).toBe(409);
  expect(
    (await unified(resource, { revision: 2, confirm: true }, "DELETE"))
      .statusCode,
  ).toBe(200);
  const again = await unified(path, {
    ...model,
    alias: "Re-added",
    capabilities: ["vision"],
  });
  expect(again.statusCode, again.body).toBe(200);
  expect(again.json()).toMatchObject({
    id,
    revision: 4,
    enabled: false,
    verifiedCapabilities: [],
    alias: "Re-added",
    capabilities: ["vision"],
    archivedAt: null,
  });
  expect((await bind("vision", id)).statusCode).toBe(404);
  expect((await probe("vision", 2)).statusCode).toBe(409);
  expect((await probe("vision", 4)).statusCode).toBe(200);
  expect(await db.selectFrom("ai_hub_models").select("id").execute()).toEqual([
    { id },
  ]);
});

it("permits keyless local gateway inference only at validated local destinations", async () => {
  const { id, patch, probe } = await mixedCandidate(true);
  const changed = await patch(1, ["chat", "embedding", "rerank"], 3);
  expect(changed.statusCode).toBe(200);
  for (const [i, slot] of ["chat", "embedding", "rerank"].entries()) {
    const response = await probe(slot, 2 + i);
    expect(response.statusCode, response.body).toBe(200);
    expect((await bind(slot, id)).statusCode).toBe(200);
  }
  const { routeModels } = await import("@core/modules/ai/hub.js");
  const { aiConfig, rerankModel } = await import("@core/modules/ai/config.js");
  const { embeddingModelIssue } =
    await import("@core/modules/ai/embeddings.js");
  const config = await routeModels(db, await aiConfig(db), ["embedding"]);
  expect(
    embeddingModelIssue(
      config,
      config.models.find((model) => model.id === id)!,
    ),
  ).toBe("");
  expect(
    rerankModel(await routeModels(db, await aiConfig(db), ["rerank"]), id)?.id,
  ).toBe(id);
  expect(calls).toEqual(
    ["/chat/completions", "/embeddings", "/rerank"].map(
      (suffix) => upstream + "/v1" + suffix,
    ),
  );
  const { isLocalHubOrigin } = await import("@core/modules/ai/gateway.js");
  for (const host of [
    "localhost",
    "127.0.0.1",
    "[::1]",
    "10.0.0.1",
    "172.16.0.1",
    "192.168.0.2",
  ])
    expect(isLocalHubOrigin("http://" + host)).toBe(true);
  for (const host of [
    "169.254.169.254",
    "example.org",
    "localhost.example",
    "[::ffff:127.0.0.1]",
    "100.100.100.200",
    "172.40.0.1",
  ])
    expect(isLocalHubOrigin("http://" + host)).toBe(false);
});

it("requires fresh verification after a dimension change and rejects removal from a bound vector slot", async () => {
  const { id, probe, patch } = await mixedCandidate();
  expect((await patch(1, ["embedding"], 3)).statusCode).toBe(200);
  expect((await probe("embedding", 2)).statusCode).toBe(200);
  expect((await patch(3, ["embedding"], 4)).json()).toMatchObject({
    enabled: false,
    verifiedCapabilities: [],
  });
  expect((await probe("embedding", 4)).statusCode).toBe(502);
  expect((await patch(4, ["embedding"], 3)).statusCode).toBe(200);
  expect((await probe("embedding", 5)).statusCode).toBe(200);
  expect((await bind("embedding", id)).statusCode).toBe(200);
  expect((await patch(6, ["embedding"], 4)).statusCode).toBe(409);
  expect((await patch(6, ["chat"])).statusCode).toBe(409);
});

it("rejects edits adding unsupported protocol capabilities before mutating the model", async () => {
  for (const protocol of ["anthropic", "gemini"]) {
    const connection = await unified("/connections", {
      source: "gateway",
      providerFamily: "compatible",
      gatewayKind: "openai-compatible",
      protocol,
      name: "Protocol",
      credential: secret,
      origin: upstream,
    });
    const model = await unified(
      "/connections/" + connection.json().id + "/models",
      {
        upstreamModel: "chat",
        alias: "chat",
        capabilities: ["chat"],
      },
    );
    expect(model.statusCode).toBe(200);
    for (const slot of ["embedding", "rerank"]) {
      const response = await unified(
        "/models/" + model.json().id,
        {
          revision: 1,
          capabilities: ["chat", slot],
          ...(slot === "embedding" ? { dimensions: 3 } : {}),
        },
        "PATCH",
      );
      expect(response.statusCode).toBe(400);
      expect(response.json().message).toBe("ai_hub_capability_not_allowed");
    }
  }
  expect(calls).toHaveLength(0);
});

it("does not grant probes completed against a previous key, or rotate while verification changes", async () => {
  const { id, connectionId, probe } = await mixedCandidate();
  const {
    prepareUnifiedProbe,
    markUnifiedModelVerified,
    rotateUnifiedConnectionKey,
  } = await import("@core/modules/ai/hub-unification.js");
  expect((await probe("chat", 1)).statusCode).toBe(200);
  const pending = await prepareUnifiedProbe(db, id, {
    slot: "vision",
    revision: 2,
  });
  const seen: string[] = [];
  await rotateUnifiedConnectionKey(
    db,
    actor.id,
    connectionId,
    randomUUID(),
    1,
    async (_model, slot) => {
      seen.push(slot);
      return true;
    },
  );
  expect(seen).toEqual(["chat"]);
  await expect(
    markUnifiedModelVerified(
      db,
      actor.id,
      id,
      pending.revision,
      pending.slot,
      pending.connectionRevision,
    ),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    rotateUnifiedConnectionKey(
      db,
      actor.id,
      connectionId,
      randomUUID(),
      2,
      async () => {
        expect((await probe("vision", 2)).statusCode).toBe(200);
        return true;
      },
    ),
  ).rejects.toMatchObject({ status: 409 });
  expect((await unified("/connections")).json()).toMatchObject({
    connections: [{ id: connectionId, revision: 2 }],
    models: [{ verifiedCapabilities: ["chat", "vision"] }],
  });
});

it("runs the production probe through pinned loopback transport without an allowlist or credential", async () => {
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", "");
  const requests: { path?: string; hasSecret: boolean }[] = [];
  const server = createServer((req, res) => {
    req.resume();
    requests.push({
      path: req.url,
      hasSecret: ["authorization", "x-api-key", "x-goog-api-key"].some(
        (name) => !!req.headers[name],
      ),
    });
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/v1/images/generations") {
      res.end(
        JSON.stringify({
          data: [{ b64_json: Buffer.alloc(300 * 1024, 1).toString("base64") }],
        }),
      );
      return;
    }
    res.end(
      JSON.stringify({
        choices: [
          {
            index: 0,
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "call",
                  type: "function",
                  function: { name: "doca_health", arguments: "{}" },
                },
              ],
            },
          },
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { probeHubModel } = await import("@server/services/ai/hub-probe.js");
    const { prepareUnifiedProbe } =
      await import("@core/modules/ai/hub-unification.js");
    const { port } = server.address() as { port: number };
    for (const source of ["direct", "gateway"]) {
      const connection = await unified("/connections", {
        source,
        origin: "http://127.0.0.1:" + port,
        name: "Local " + source,
        providerFamily: source === "direct" ? "ollama" : "compatible",
        protocol: "openai_compatible",
        ...(source === "gateway" ? { gatewayKind: "openai-compatible" } : {}),
      });
      expect(connection.statusCode, connection.body).toBe(200);
      const model = await unified(
        "/connections/" + connection.json().id + "/models",
        { upstreamModel: "local", alias: "local", capabilities: ["chat"] },
      );
      const pending = await prepareUnifiedProbe(db, model.json().id, {
        slot: "chat",
        revision: 1,
      });
      const probe = await probeHubModel(
        db,
        actor.id,
        pending.model,
        pending.slot,
      );
      expect(probe).toMatchObject({ ok: true });
      if (source === "gateway") {
        const image = await unified(
          "/connections/" + connection.json().id + "/models",
          {
            upstreamModel: "dall-e-3",
            alias: "Local image",
            capabilities: ["image_generation"],
          },
        );
        const candidate = await prepareUnifiedProbe(db, image.json().id, {
          slot: "image_generation",
          revision: 1,
        });
        const tested = await probeHubModel(
          db,
          actor.id,
          candidate.model,
          candidate.slot,
        );
        expect
          .soft(requests.at(-1))
          .toEqual({ path: "/v1/images/generations", hasSecret: false });
        expect(tested).toMatchObject({ ok: true });
      }
    }
    expect(requests).toEqual([
      ...Array(2).fill({ path: "/v1/chat/completions", hasSecret: false }),
      { path: "/v1/images/generations", hasSecret: false },
    ]);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

it("keeps new keyless connections local even with a public origin allowlist", async () => {
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", "https://1.1.1.1");
  const result = await unified("/connections", {
    name: "Ollama",
    source: "direct",
    providerFamily: "ollama",
    protocol: "openai_compatible",
    origin: "https://1.1.1.1",
  });
  expect(result.statusCode).toBe(400);
  expect(result.json().message).toBe("ai_hub_credential_required");
});
