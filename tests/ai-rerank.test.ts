import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { DB } from "@db/index.js";
import {
  aiConfig,
  aiDefaults,
  availableModels,
  rerankModel,
  requireImageModel,
  requireInferenceModel,
  requireModel,
  saveAIConfig,
} from "@core/modules/ai/config.js";
import { createUser } from "@core/modules/identity/passwords.js";
import { fail, systemErrorReason } from "@core/shared/errors.js";
import { createApp } from "@server/app/create-app.js";
import { createAIModel } from "@server/services/ai/providers.js";
import { usageSummary } from "@core/modules/ai/usage.js";
import { pluginServices } from "@core/shared/plugin-services.js";
import { rerankPassages } from "@server/services/ai/rerank.js";
import { openTestDatabase } from "./database.js";

const vendor = {
  id: "custom",
  name: "Fixture",
  provider: "compatible",
  enabled: true,
  baseUrl: "https://rerank.invalid/v1/",
  apiKey: randomUUID(),
};
const chat = {
  id: "chat",
  model: "chat-test",
  alias: "Chat",
  enabled: true,
  vendorId: vendor.id,
  tools: true,
  maxInput: 32000,
  maxOutput: 1024,
};
const ranker = {
  ...chat,
  id: "ranker",
  alias: "Ranker",
  model: "ranking-test",
  tools: false,
  rerank: true,
  inputRate: 1.5,
};
const settings = { ...aiDefaults, vendors: [vendor], models: [chat, ranker] };
let db: DB, userId: string;
const password = randomUUID();
beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  userId = (
    await createUser(
      db,
      {
        login: "tester",
        displayName: "Admin",
        password,
      },
      { bootstrap: true },
    )
  ).id;
});
afterEach(async () => db.destroy());
const stored = () =>
  db
    .selectFrom("account_settings")
    .selectAll()
    .where("id", "=", "ai")
    .executeTakeFirstOrThrow();
const bind = () =>
  db
    .updateTable("search_settings")
    .set({ enabled: 1, rag_enabled: 1, rerank_model_id: ranker.id })
    .where("id", "=", "system")
    .execute();

it("retains existing models without a marker and isolates the explicitly marked ranker", async () => {
  await saveAIConfig(db, { ...settings, models: [chat] }, 0);
  const original = await stored();
  expect((await aiConfig(db)).models[0]).not.toHaveProperty("rerank");
  expect(await stored()).toEqual(original);
  await saveAIConfig(db, settings, 1);
  const config = await aiConfig(db);
  const model = config.models[1]!;
  expect(rerankModel(config, null)).toBeNull();
  expect(rerankModel(config, chat.id)).toBeNull();
  expect(rerankModel(config, ranker.id)).toEqual(model);
  const models = JSON.parse((await stored()).config).models;
  expect(models[0]).toEqual(JSON.parse(original.config).models[0]);
  expect(models[1]).toMatchObject(ranker);
  expect(models[1]).not.toHaveProperty("apiKey");
  expect((await availableModels(db, userId)).models.map((m) => m.id)).toEqual([
    "chat",
  ]);
  for (const require of [
    requireModel,
    requireInferenceModel,
    requireImageModel,
  ])
    await expect(require(db, userId, ranker.id)).rejects.toMatchObject({
      status: 403,
    });
  expect(() => createAIModel(model)).toThrow();
});

it("rejects mixing rerank with another model role or unsupported endpoint", async () => {
  await saveAIConfig(db, settings, 0);
  const before = await stored();
  for (const patch of [
    { defaultModel: ranker.id },
    { mediaModel: ranker.id },
    { imageModel: ranker.id },
    { vendors: [{ ...vendor, provider: "azure" }] },
    ...["tools", "vision", "pdf", "imageGeneration", "embedding"].map(
      (key) => ({
        models: [{ ...ranker, [key]: true }],
      }),
    ),
  ]) {
    await expect(
      saveAIConfig(db, { ...settings, ...patch }, 1),
    ).rejects.toMatchObject({ status: 400 });
  }
  expect(await stored()).toEqual(before);
});

it("skips disabled models, inactive providers, and missing keys without creating a call", async () => {
  await saveAIConfig(db, settings, 0);
  await bind();
  let attempts = 0;
  const fetcher = async () => {
    attempts++;
    return Response.json(ranked);
  };
  let revision = 1;
  for (const patch of [
    { models: [{ ...ranker, enabled: false }] },
    { vendors: [{ ...vendor, enabled: false }] },
    { vendors: [{ ...vendor, apiKey: "" }] },
  ]) {
    const config = await saveAIConfig(
      db,
      { ...settings, ...patch },
      revision++,
    );
    expect(rerankModel(config, ranker.id)).toBeNull();
    expect((await rerankPassages(db, input(), fetcher)).order).toEqual([0, 1]);
  }
  expect(await calls()).toEqual([]);
  expect(attempts).toBe(0);
  await saveAIConfig(db, settings, revision);
  expect((await rerankPassages(db, input(), fetcher)).order).toEqual([1, 0]);
  expect(attempts).toBe(1);
});

it("requires deselection before redirecting the selected reranker and permits key rotation", async () => {
  await saveAIConfig(db, settings, 0);
  await bind();
  const before = await stored();
  const moved = {
    ...settings,
    vendors: [{ ...vendor, baseUrl: "https://moved.invalid" }],
  };
  for (const next of [
    moved,
    { ...settings, models: [chat] },
    { ...settings, models: [{ ...ranker, model: "different" }] },
    { ...settings, models: [{ ...ranker, rerank: undefined }] },
  ]) {
    const attempt = saveAIConfig(db, next, 1);
    await expect(attempt).rejects.toMatchObject({ status: 409 });
    expect(systemErrorReason(await attempt.catch((error) => error))?.code).toBe(
      "model_rerank_in_use",
    );
  }
  expect(await stored()).toEqual(before);
  await saveAIConfig(
    db,
    { ...settings, vendors: [{ ...vendor, apiKey: "rotated" }] },
    1,
  );
  expect(rerankModel(await aiConfig(db), ranker.id)?.apiKey).toBe("rotated");
  await db
    .updateTable("search_settings")
    .set({ rerank_model_id: null })
    .where("id", "=", "system")
    .execute();
  await expect(saveAIConfig(db, moved, 2)).resolves.toMatchObject({
    revision: 3,
  });
});

const ranked = {
  results: [
    { index: 1, relevance_score: 0.9 },
    { index: 0, relevance_score: 0.1 },
  ],
  usage: { total_tokens: 8, echo: "sensitive-echo" },
};
it("uses only a synthetic rerank probe, excludes rankers from recognition and records a non-billable test", async () => {
  await saveAIConfig(db, settings, 0);
  const headers = { host: "localhost:39591", origin: "http://localhost:39591" };
  const urls: string[] = [];

  const app = await createApp(db, {
    origin: headers.origin,
    ai: {
      memory: { driver: "sqlite", url: ":memory:" },
      fetch: async (url) => {
        urls.push(String(url));
        return Response.json(ranked);
      },
    },
  });
  try {
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers,
      payload: { login: "tester", password },
    });
    const cookie = String(login.headers["set-cookie"]).split(";")[0]!;
    const admin = (
      path: string,
      method: "GET" | "POST" | "PUT" = "GET",
      payload?: object,
    ) =>
      app.inject({
        method,
        url: "/api/v1/admin/" + path,
        headers: { ...headers, cookie },
        payload,
      });
    const recognition = await admin("files/recognition");
    expect(recognition.statusCode, recognition.body).toBe(200);
    expect(recognition.json().models.map((m: { id: string }) => m.id)).toEqual([
      "chat",
    ]);
    const denied = await admin("files/recognition", "PUT", {
      revision: recognition.json().revision,
      config: {
        ...recognition.json().config,
        enabled: true,
        modelId: ranker.id,
      },
    });
    expect(denied.statusCode, denied.body).toBe(400);
    const response = await admin("ai/models/ranker/test", "POST");
    expect(response.statusCode, response.body).toBe(200);
    expect(urls).toEqual(["https://rerank.invalid/v1/rerank"]);
    const ledger = await db.selectFrom("ai_calls").selectAll().execute();
    expect(ledger).toMatchObject([{ state: "site_test", input_tokens: 8 }]);
    expect(JSON.parse(ledger[0]!.model_snapshot).callKind).toBe("rerank");
    expect(JSON.stringify(ledger)).not.toContain("sensitive-echo");
    expect((await usageSummary(db, userId)).tokens.day?.total).toBe(0);
    expect((await aiConfig(db)).revision).toBe(1);
  } finally {
    await app.close();
  }
});

const input = () => ({
  userId,
  modelId: ranker.id,
  query: "query-secret",
  documents: ["first-secret", "second-secret"],
});
const calls = () => db.selectFrom("ai_calls").selectAll().execute();
it("sends only query and authorized texts, meters the user and keeps provider text out of the ledger", async () => {
  await saveAIConfig(db, settings, 0);
  await bind();
  const requests: { url: string; init?: RequestInit }[] = [];
  const result = await rerankPassages(db, input(), async (url, init) => {
    requests.push({ url: String(url), init });
    return Response.json({
      ...ranked,
      results: ranked.results.map((r) => ({
        ...r,
        document: "sensitive-echo",
      })),
    });
  });
  expect(result).toEqual({ order: [1, 0], status: "ranked" });
  expect(requests).toMatchObject([
    {
      url: "https://rerank.invalid/v1/rerank",
      init: {
        method: "POST",
        redirect: "error",
        headers: { Authorization: "Bearer " + vendor.apiKey },
      },
    },
  ]);
  expect(JSON.parse(String(requests[0]?.init?.body))).toEqual({
    model: "ranking-test",
    query: "query-secret",
    documents: ["first-secret", "second-secret"],
    top_n: 2,
  });
  const rows = await calls();
  expect(rows).toMatchObject([
    {
      model_id: ranker.id,
      user_id: userId,
      job_id: null,
      state: "confirmed",
      input_tokens: 8,
      output_tokens: 0,
    },
  ]);
  expect(JSON.parse(rows[0]!.usage).raw).toEqual({ total_tokens: 8 });
  expect(JSON.stringify(rows)).not.toContain(vendor.apiKey);
  expect(JSON.stringify(rows)).not.toMatch(
    /sensitive-echo|query-secret|first-secret|second-secret/,
  );
  expect(await usageSummary(db, userId)).toMatchObject({
    tokens: { day: { total: 12 } },
    calls: [{ callKind: "rerank", total: 12 }],
  });
});
it.each([false, true])(
  "attributes assistant reranking only to a running job (cancelled: %s)",
  async (cancelled) => {
    await saveAIConfig(db, settings, 0);
    await bind();
    const jobId = randomUUID();
    const now = new Date().toISOString();
    await db
      .insertInto("ai_jobs")
      .values({
        id: jobId,
        session_id: null,
        user_id: userId,
        model_id: chat.id,
        status: "running",
        input: "{}",
        digest: jobId,
        result: "",
        error: "",
        lease: randomUUID(),
        lease_until: new Date(Date.now() + 60000).toISOString(),
        attempts: 1,
        cancelled: Number(cancelled),
        created_at: now,
        updated_at: now,
      })
      .execute();
    const admitted: unknown[] = [];
    pluginServices(db).policies.set("meter", {
      id: "meter",
      async check({ action, facts }) {
        if (action === "ai.call") admitted.push(facts.jobId);
      },
    });
    const requests: string[] = [];
    const result = await rerankPassages(
      db,
      { ...input(), jobId },
      async (_, init) => {
        requests.push(String(init?.body));
        return Response.json(ranked);
      },
    );
    if (cancelled) {
      expect(requests).toEqual([]);
      expect(admitted).toEqual([]);
      expect(await calls()).toEqual([]);
      expect(result).toEqual({ status: "failed", order: [0, 1] });
    } else {
      expect(result.status).toBe("ranked");
      expect(await calls()).toMatchObject([
        { user_id: userId, job_id: jobId, state: "confirmed" },
      ]);
      expect(admitted).toEqual([jobId]);
      expect(requests).toHaveLength(1);
      expect(requests[0]).not.toContain(jobId);
    }
  },
);
it("requires the active binding, route switch, bounded texts and policy admission before any request", async () => {
  await saveAIConfig(db, settings, 0);
  let attempts = 0;
  const fetcher = async () => {
    attempts++;
    return Response.json(ranked);
  };
  const attempt = (
    overrides: Partial<Parameters<typeof rerankPassages>[1]> = {},
  ) => rerankPassages(db, { ...input(), ...overrides }, fetcher);
  await attempt();
  await bind();
  await attempt({ modelId: chat.id });
  await attempt({ purpose: "query" });
  await attempt({ documents: ["only"] });
  await attempt({ documents: Array(31).fill("too many") });
  await attempt({ documents: ["a", "b".repeat(3501)] });
  await attempt({ query: "q".repeat(501) });
  await db
    .updateTable("search_settings")
    .set({ rag_enabled: 0, rag_query_enabled: 1 })
    .where("id", "=", "system")
    .execute();
  await attempt();
  const checked: string[] = [];
  pluginServices(db).policies.set("gate", {
    id: "gate",
    async check({ action }) {
      checked.push(action);
      if (action === "ai.call") fail(403, "Denied");
    },
  });
  await expect(attempt({ purpose: "query" })).resolves.toMatchObject({
    order: [0, 1],
  });
  expect(checked).toEqual(["ai.rag", "rag.query", "ai.create", "ai.call"]);
  expect(attempts).toBe(0);
  expect(await calls()).toEqual([]);
  pluginServices(db).policies.clear();
  expect(await attempt({ purpose: "query" })).toEqual({
    order: [1, 0],
    status: "ranked",
  });
  expect(attempts).toBe(1);
});
it("retains input order on rejected, malformed and oversized responses without inventing token counts", async () => {
  await saveAIConfig(db, settings, 0);
  await bind();
  for (const response of [
    new Response("sensitive-echo", { status: 500 }),
    Response.json({ results: [ranked.results[0]] }),
    Response.json({ results: [ranked.results[0], ranked.results[0]] }),
    Response.json({
      results: [{ index: -1, relevance_score: 1 }, ranked.results[0]],
    }),
    Response.json({
      results: [{ index: 0, relevance_score: null }, ranked.results[0]],
    }),
    Response.json({ ...ranked, extra: "X".repeat(300_000) }),
  ]) {
    expect(await rerankPassages(db, input(), async () => response)).toEqual({
      order: [0, 1],
      status: "failed",
    });
  }
  const unknown = await rerankPassages(db, input(), async () =>
    Response.json({ results: ranked.results, usage: { total_tokens: -3 } }),
  );
  expect(unknown).toEqual({ order: [1, 0], status: "ranked" });
  const rows = await calls();
  expect(rows).toHaveLength(7);
  expect(rows.every((row) => row.state === "pending")).toBe(true);
  expect(JSON.stringify(rows)).not.toContain("sensitive-echo");
});
it("aborts a stalled provider and propagates caller cancellation without losing the attempt", async () => {
  await saveAIConfig(db, settings, 0);
  await bind();
  const signals: AbortSignal[] = [];
  const controller = new AbortController();
  const stalled: typeof fetch = async (_url, init) => {
    signals.push(init!.signal!);
    if (signals.length === 2) controller.abort();
    return new Promise<Response>(() => {});
  };
  await expect(rerankPassages(db, input(), stalled)).resolves.toEqual({
    order: [0, 1],
    status: "timeout",
  });
  await expect(
    rerankPassages(db, { ...input(), signal: controller.signal }, stalled),
  ).rejects.toMatchObject({ name: "AbortError" });
  await expect(
    rerankPassages(db, { ...input(), signal: controller.signal }, stalled),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(signals.map((s) => s.aborted)).toEqual([true, true]);
  expect(await calls()).toMatchObject([
    { state: "pending" },
    { state: "pending" },
  ]);
});
