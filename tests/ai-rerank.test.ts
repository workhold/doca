import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { DB } from "@db/index.js";
import {
  aiConfig,
  availableModels,
  rerankModel,
  requireImageModel,
  requireInferenceModel,
  requireModel,
} from "@core/modules/ai/config.js";
import { createUser } from "@core/modules/identity/passwords.js";
import { fail } from "@core/shared/errors.js";
import { createApp } from "@server/app/create-app.js";
import { createAIModel } from "@server/services/ai/providers.js";
import { usageSummary } from "@core/modules/ai/usage.js";
import { pluginServices } from "@core/shared/plugin-services.js";
import { rerankPassages } from "@server/services/ai/rerank.js";
import { openTestDatabase } from "./database.js";
import { searchHubModel } from "./fixtures/search-hub.js";
import { routeModels, commitHubBinding } from "@core/modules/ai/hub.js";
import {
  archiveUnifiedModel,
  archiveUnifiedConnection,
  rotateUnifiedConnectionKey,
  updateUnifiedModel,
  prepareUnifiedProbe,
} from "@core/modules/ai/hub-unification.js";

const credential = randomUUID();
let chat: Awaited<ReturnType<typeof searchHubModel>>;
let ranker: Awaited<ReturnType<typeof searchHubModel>>;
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
  chat = await searchHubModel(db, userId, "chat", "chat-test", { credential });
  ranker = await searchHubModel(db, userId, "rerank", "ranking-test", {
    credential,
    inputRate: 1.5,
    bind: false,
  });
});
afterEach(async () => db.destroy());
const bind = async () => {
  await commitHubBinding(db, userId, "rerank", ranker.id, 0);
  await db
    .updateTable("search_settings")
    .set({ enabled: 1, rag_enabled: 1, rerank_model_id: ranker.id })
    .execute();
};
const routed = async () => routeModels(db, await aiConfig(db), ["rerank"]);

it("isolates the explicitly verified ranker from chat, inference and image slots", async () => {
  await bind();
  const config = await routed();
  const model = config.models[0]!;
  expect(rerankModel(config, null)).toBeNull();
  expect(rerankModel(config, chat.runtimeId)).toBeNull();
  expect(rerankModel(config, ranker.id)).toEqual(model);
  const stored = await db
    .selectFrom("ai_hub_models")
    .selectAll()
    .where("id", "=", ranker.id)
    .executeTakeFirstOrThrow();
  expect(stored).toMatchObject({
    upstream_model: "ranking-test",
    enabled: 1,
    input_rate: 1.5,
  });
  expect(JSON.stringify(stored)).not.toContain(credential);
  expect((await availableModels(db, userId)).models.map((m) => m.id)).toEqual([
    chat.runtimeId,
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

it("rejects undeclared capabilities and cannot use a stale settings ID as a rerank grant", async () => {
  for (const slot of [
    "chat",
    "embedding",
    "vision",
    "image_generation",
  ] as const)
    await expect(
      prepareUnifiedProbe(db, ranker.id, { slot }),
    ).rejects.toMatchObject({ status: 400 });
  await db
    .updateTable("search_settings")
    .set({ enabled: 1, rag_enabled: 1, rerank_model_id: ranker.id })
    .execute();
  expect((await routed()).models).toEqual([]);
  expect(
    (await rerankPassages(db, input(), async () => Response.json(ranked)))
      .status,
  ).toBe("failed");
  expect(await calls()).toEqual([]);
});

it("skips disabled models, inactive providers, and unreadable credentials without creating a call", async () => {
  await bind();
  let attempts = 0;
  const fetcher = async () => {
    attempts++;
    return Response.json(ranked);
  };
  const skipped = async () => {
    expect((await rerankPassages(db, input(), fetcher)).order).toEqual([0, 1]);
  };
  const model = () =>
    db.updateTable("ai_hub_models").where("id", "=", ranker.id);
  const connection = () =>
    db.updateTable("ai_hub_connections").where("id", "=", ranker.connectionId);
  await model().set({ enabled: 0 }).execute();
  await skipped();
  await model().set({ enabled: 1 }).execute();
  await connection().set({ enabled: 0 }).execute();
  await skipped();
  await connection().set({ enabled: 1 }).execute();
  const { credential_ref } = await db
    .selectFrom("ai_hub_connections")
    .select("credential_ref")
    .where("id", "=", ranker.connectionId)
    .executeTakeFirstOrThrow();
  const key = await db
    .selectFrom("ai_hub_credentials")
    .selectAll()
    .where("id", "=", credential_ref!)
    .executeTakeFirstOrThrow();
  await db
    .updateTable("ai_hub_credentials")
    .set({ sealed: "{}" })
    .where("id", "=", key.id)
    .execute();
  await skipped();
  expect(await calls()).toEqual([]);
  expect(attempts).toBe(0);
  await db
    .updateTable("ai_hub_credentials")
    .set({ sealed: key.sealed })
    .where("id", "=", key.id)
    .execute();
  expect((await rerankPassages(db, input(), fetcher)).order).toEqual([1, 0]);
  expect(attempts).toBe(1);
});

it("requires deselection before archiving a bound reranker and permits verified key rotation", async () => {
  await bind();
  await expect(
    archiveUnifiedModel(db, userId, ranker.id, 2),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    archiveUnifiedConnection(db, userId, ranker.connectionId, 1),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    updateUnifiedModel(db, userId, ranker.id, {
      revision: 2,
      capabilities: ["chat"],
    }),
  ).rejects.toMatchObject({ status: 409 });
  await rotateUnifiedConnectionKey(
    db,
    userId,
    ranker.connectionId,
    "rotated",
    1,
    async (model, slot) => slot === "rerank" && model.apiKey === "rotated",
  );
  expect(rerankModel(await routed(), ranker.id)?.apiKey).toBe("rotated");
  await commitHubBinding(db, userId, "rerank", null, 1);
  await db
    .updateTable("search_settings")
    .set({ rerank_model_id: null })
    .execute();
  await expect(
    archiveUnifiedModel(db, userId, ranker.id, 2),
  ).resolves.toMatchObject({ revision: 3 });
});

const ranked = {
  results: [
    { index: 1, relevance_score: 0.9 },
    { index: 0, relevance_score: 0.1 },
  ],
  usage: { total_tokens: 8, echo: "sensitive-echo" },
};
it("uses only a synthetic rerank probe, excludes rankers from recognition and records a non-billable test", async () => {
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
    expect(recognition.json().models).toEqual([]);
    const denied = await admin("files/recognition", "PUT", {
      revision: recognition.json().revision,
      config: {
        ...recognition.json().config,
        enabled: true,
        modelId: ranker.id,
      },
    });
    expect(denied.statusCode, denied.body).toBe(400);
    const response = await admin(
      "ai/hub/unified/models/" + ranker.id + "/probe",
      "POST",
    );
    expect(response.statusCode, response.body).toBe(200);
    expect(urls).toEqual(["http://127.0.0.1:11434/v1/rerank"]);
    const ledger = await db.selectFrom("ai_calls").selectAll().execute();
    expect(ledger).toMatchObject([{ state: "site_test", input_tokens: 8 }]);
    expect(JSON.parse(ledger[0]!.model_snapshot).callKind).toBe("rerank");
    expect(JSON.stringify(ledger)).not.toContain("sensitive-echo");
    expect((await usageSummary(db, userId)).tokens.day?.total).toBe(0);
    expect(response.json()).toMatchObject({ ok: true, slot: "rerank" });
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
      url: "http://127.0.0.1:11434/v1/rerank",
      init: {
        method: "POST",
        redirect: "error",
        headers: { Authorization: "Bearer " + credential },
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
  expect(JSON.stringify(rows)).not.toContain(credential);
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
    await bind();
    const jobId = randomUUID();
    const now = new Date().toISOString();
    await db
      .insertInto("ai_jobs")
      .values({
        id: jobId,
        session_id: null,
        user_id: userId,
        model_id: chat.runtimeId,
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
  await attempt({ modelId: chat.runtimeId });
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
