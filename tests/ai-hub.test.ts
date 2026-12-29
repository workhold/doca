import { rerankPassages } from "@server/services/ai/rerank.js";
import { randomUUID } from "node:crypto";
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { createApp } from "@server/app/create-app.js";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import {
  aiDefaults,
  saveAIConfig,
  availableModels,
  requireInferenceModel,
} from "@core/modules/ai/config.js";
import { beginRerankCall, settleCall } from "@core/modules/ai/usage.js";
import { createChunkEmbedder } from "@server/services/search/chunk-embedder.js";
import { embeddingIndexVersion } from "@core/modules/ai/embeddings.js";
import type { DB } from "@db/index.js";
import { openTestDatabase } from "./database.js";
import { completionResponse } from "./ai-mock.js";

const origin = "http://localhost:39135",
  upstream = "https://fixture.invalid",
  secret = randomUUID();
let db: DB,
  app: Awaited<ReturnType<typeof createApp>>,
  actor: Actor,
  cookie: string;
let calls: string[], unhealthy: boolean;
let beforeResponse: (() => Promise<void>) | undefined;
const provider: typeof fetch = async (url, init) => {
  if (init?.method === "GET") {
    calls.push(String(url));
    return Response.json({ data: [{ id: "fixture-chat", apiKey: secret }] });
  }
  const body = JSON.parse(String(init?.body));
  calls.push(String(url));
  await beforeResponse?.();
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
  method: "PUT" | "GET" | "POST" = payload ? "POST" : "GET",
  token = cookie,
) {
  return app.inject({
    method,
    url: "/api/v1/admin/ai/hub" + path,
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
  const r = await call("/models", { ...entry, ...overrides });
  expect(r.statusCode, r.body).toBe(200);
  expect(r.body).not.toContain(secret);
  return r.json().id as string;
}
function bind(slot: string, modelId: string | null, revision = 0) {
  return call(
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
  await saveAIConfig(
    db,
    {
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
    },
    0,
  );
  beforeResponse = undefined;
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
  const id = await add();
  expect(calls).toHaveLength(0);
  expect((await availableModels(db, actor.id)).config.defaultModel).toBe("old");
  const test = await call("/probe", { modelId: id, slot: "chat" });
  expect(test.json()).toMatchObject({ ok: true });
  expect(calls).toEqual([upstream + "/api/v1/chat/completions"]);
  expect((await bind("chat", id)).statusCode).toBe(200);
  expect((await bind("chat", null)).statusCode).toBe(409);
  expect((await bind("vision", id)).statusCode).toBe(200);
  const { config } = await availableModels(db, actor.id);
  expect(config.defaultModel).toBe(id + ":c:1");
  expect(config.mediaModel).toBe(id + ":v:1");
  expect(
    (await requireInferenceModel(db, actor.id, config.defaultModel)).model
      .apiKey,
  ).toBe(secret);
  unhealthy = true;
  const failed = await bind("chat", await add({ model: "replacement" }), 1);
  expect(failed.statusCode).toBe(502);
  expect(failed.body).not.toContain(secret);
  expect((await availableModels(db, actor.id)).config.defaultModel).toBe(
    id + ":c:1",
  );
  const dto = await call("");
  expect(dto.json().slots.chat).toMatchObject({ modelId: id, revision: 1 });
  expect(dto.json().models[0]).toMatchObject({
    basePath: "/api/v1",
    hasKey: true,
  });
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
  expect((await availableModels(db, actor.id)).config.defaultModel).toBe("old");
});
it("rejects invalid origin and traversal before any probe, uses canonical gateway path", async () => {
  for (const origin of [
    "https://wrong.invalid",
    "https://name@fixture.invalid",
    "https://fixture.invalid?",
    "https://fixture.invalid#",
    "https://fixture.invalid/../",
  ])
    expect((await call("/models", { ...entry, origin })).statusCode).toBe(400);
  for (const basePath of [
    "/admin",
    "/api/../v1",
    "/api/%2e%2e/v1",
    "//host",
    "/v1?key",
    "/v1#",
    "/management/v1",
    "/api\\v1",
  ])
    expect((await call("/models", { ...entry, basePath })).statusCode).toBe(
      400,
    );
  expect(calls).toHaveLength(0);
  const id = await add({
    source: "gateway",
    gateway: "litellm",
    origin: "https://FIXTURE.invalid:443",
  });
  expect((await bind("chat", id)).statusCode).toBe(200);
  expect(calls).toEqual([upstream + "/api/v1/chat/completions"]);
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", "");
  expect((await call("/probe", { modelId: id, slot: "chat" })).statusCode).toBe(
    400,
  );
  expect(calls).toHaveLength(1);
});
it("discovers through a trusted proxy using only the bound credential and no implicit grants", async () => {
  const base = upstream + "/gateway/v1";
  vi.stubEnv("DOCA_AI_HUB_GATEWAY_BASES", base);
  const id = await add({
    source: "gateway",
    gateway: "new-api",
    basePath: "/gateway/v1",
  });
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
  const row = await db
    .selectFrom("ai_hub_catalog")
    .selectAll()
    .where("id", "=", vision)
    .executeTakeFirstOrThrow();
  await db
    .updateTable("ai_hub_credentials")
    .set({ sealed: "{}" })
    .where("id", "=", row.credential_ref!)
    .execute();
  const { config } = await availableModels(db, actor.id);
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
  beforeResponse = async () => {
    await db
      .updateTable("users")
      .set({ admin: 0 })
      .where("id", "=", actor.id)
      .execute();
  };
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
  expect(stopped.statusCode, stopped.body).toBe(200);
  expect(await embed.queryVector("secret", actor)).toBeUndefined();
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
    vision: { source: "legacy", status: "unbound", revision: 0 },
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
  expect(calls).toHaveLength(1);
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
