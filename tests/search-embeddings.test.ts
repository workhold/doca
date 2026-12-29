import { createHash } from "node:crypto";
import Fastify from "fastify";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openTestDatabase } from "./database.js";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import { AppError, fail } from "@core/shared/errors.js";
import { pluginServices } from "@core/shared/plugin-services.js";
import { registerSearchEmbeddings } from "../apps/server/src/routes/search-embeddings.js";
import { embeddingBatchSize } from "@server/services/search/chunk-embedder.js";
import { aiConfig, aiDefaults, saveAIConfig } from "@core/modules/ai/config.js";
import { usageSummary } from "@core/modules/ai/usage.js";
import type { DB } from "@db/index.js";

let db: DB, actor: Actor, app: ReturnType<typeof Fastify>;
let service: Awaited<ReturnType<typeof registerSearchEmbeddings>>;
let indexing: boolean;
const root = "/api/v1/admin/search/embeddings";
const headers = { "x-test-admin": "yes" };
const rebuild = vi.fn(async () => {});
const requests: Array<{ url: string; body: any; init?: RequestInit }> = [];
let response: (body: any) => Response | Promise<Response>;
const fetcher: typeof fetch = async (input, init) => {
  const body = JSON.parse(String(init?.body));
  requests.push({ url: String(input), body, init });
  return response(body);
};
async function setup() {
  const server = Fastify({
    ajv: { customOptions: { removeAdditional: false } },
  });
  server.setErrorHandler((error, _req, reply) => {
    reply
      .code(
        error instanceof AppError
          ? error.status
          : ((error as any).statusCode ?? 500),
      )
      .send({ message: (error as Error).message });
  });

  service = await registerSearchEmbeddings(
    server,
    db,
    (req) => {
      if (req.headers["x-test-admin"] !== "yes") fail(403, "仅管理员可访问");
      return actor;
    },
    { indexing: () => indexing, rebuild, fetch: fetcher },
  );
  return server;
}
beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  actor = {
    ...(await createUser(
      db,
      {
        login: "admin",
        displayName: "Admin",
        password: "search-config-password",
      },
      { bootstrap: true },
    )),
    admin: 1,
  };
  await db
    .updateTable("search_settings")
    .set({
      enabled: 1,
      generation: 1,
      endpoint: "http://127.0.0.1:7700",
      index_name: "doca",
    })
    .where("id", "=", "system")
    .execute();
  const common = {
    alias: "向量模型",
    enabled: true,
    embedding: true,
    tools: false,
    maxInput: 8000,
    maxOutput: 32,
  };
  await saveAIConfig(
    db,
    {
      ...aiDefaults,
      display: "real",
      vendors: [
        {
          id: "openai-vendor",
          name: "OpenAI",
          provider: "openai",
          baseUrl: "https://api.openai.com/v1",
          apiKey: "model-private-key",
          enabled: true,
        },
        {
          id: "ollama-vendor",
          name: "Ollama",
          provider: "ollama",
          baseUrl: "http://localhost:11434/v1",
          apiKey: "",
          enabled: true,
        },
      ],
      models: [
        {
          ...common,
          id: "embedding-openai",
          vendorId: "openai-vendor",
          model: "text-embedding-3-small",
        },
        {
          ...common,
          id: "embedding-local",
          vendorId: "ollama-vendor",
          model: "local-embedding-model",
          embeddingDimensions: 3,
        },
        {
          ...common,
          id: "chat",
          vendorId: "openai-vendor",
          model: "chat-model",
          embedding: false,
          tools: true,
        },
        {
          ...common,
          id: "disabled",
          vendorId: "openai-vendor",
          model: "disabled-model",
          enabled: false,
        },
      ],
    },
    0,
  );

  // The retired state machine must not even issue a SELECT against these tables.
  await db.schema.dropTable("search_embedding_task").execute();
  await db.schema.dropTable("search_embedding_models").execute();
  indexing = false;
  rebuild.mockClear();
  requests.length = 0;
  response = (body) =>
    Response.json({
      data: body.input
        .map((_: unknown, index: number) => ({
          index,
          embedding: [1, 2, 3 + index],
        }))
        .reverse(),
      usage: { prompt_tokens: 7 },
    });
  app = await setup();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await app.close();
  await db.destroy();
});
const save = (overrides = {}) =>
  app.inject({
    url: root,
    method: "PUT",
    headers,
    payload: {
      generation: 1,
      modelId: "embedding-local",
      aiRevision: 1,
      ...overrides,
    },
  });
const settings = () =>
  db
    .selectFrom("search_settings")
    .selectAll()
    .where("id", "=", "system")
    .executeTakeFirstOrThrow();
const chunks = [
  { id: "one", text: "private document", content_hash: "a" },
  { id: "two", text: "second", content_hash: "b" },
];

it("keeps vector batches bounded and always advances even above the response budget", () => {
  expect([1, 4096, 65536, 65537].map(embeddingBatchSize)).toEqual([
    32, 16, 1, 1,
  ]);
});

it("exposes only safe embedding choices and rejects obsolete remote settings", async () => {
  expect((await app.inject({ url: root })).statusCode).toBe(403);
  expect(
    (
      await app.inject({
        url: root,
        method: "PUT",
        payload: { generation: 1, modelId: null, aiRevision: 1 },
      })
    ).statusCode,
  ).toBe(403);
  const admin = await app.inject({ url: root, headers });
  expect(admin.statusCode).toBe(200);
  expect(admin.body).not.toMatch(
    /model-private-key|11434|api\.openai|apiKey|documentTemplate|chat-model/i,
  );
  expect(admin.json().models).toEqual([
    expect.objectContaining({ id: "embedding-openai", dimensions: 1536 }),
    expect.objectContaining({ id: "embedding-local", dimensions: 3 }),
    expect.objectContaining({
      id: "disabled",
      issue: expect.stringMatching(/.+/),
    }),
  ]);
  expect((await save({ documentTemplate: "{{doc.text}}" })).statusCode).toBe(
    400,
  );
  expect((await save({ apiKey: "evil" })).statusCode).toBe(400);
  for (const modelId of ["chat", "unknown", "disabled"]) {
    expect((await save({ modelId })).statusCode).toBe(400);
  }
  expect((await service.refreshStatus()).status).toBe("disabled");
  expect(await service.dimensions()).toBeUndefined();
  expect(await service.queryVector("q", actor)).toBeUndefined();
  expect(await service.embedChunks(chunks, true)).toEqual(new Map());
  expect(requests).toHaveLength(0);
  expect(rebuild).not.toHaveBeenCalled();
});

it("checks revisions, excludes running rebuilds and resets only derived state before requesting a rebuild", async () => {
  await db
    .updateTable("search_settings")
    .set({ chunk_index_version: "v2-keyword" })
    .execute();
  indexing = true;
  expect((await save()).statusCode).toBe(409);
  indexing = false;
  expect((await save({ aiRevision: 0 })).statusCode).toBe(409);
  expect((await save({ generation: 2 })).statusCode).toBe(409);
  expect((await settings()).chunk_index_version).toBe("v2-keyword");
  expect((await save()).statusCode).toBe(200);
  expect(await settings()).toMatchObject({
    chunk_index_version: null,
    generation: 2,
    embedding_model_id: "embedding-local",
  });
  expect(
    await db.selectFrom("search_reconciliation").selectAll().executeTakeFirst(),
  ).toMatchObject({ generation: 2, phase: "idle" });
  expect(rebuild).toHaveBeenCalledTimes(1);
  expect(await service.dimensions()).toBe(3);
  expect((await service.refreshStatus()).status).toBe("pending");
  const fp = await service.modelFingerprint();
  expect(fp).toMatch(/^v3:[0-9a-f]{64}$/);
  await db
    .updateTable("search_settings")
    .set({ chunk_index_version: "v3-" + fp!.slice(3, 32) })
    .execute();
  expect((await service.refreshStatus()).status).toBe("ready");
  indexing = true;
  expect((await service.refreshStatus()).status).toBe("building");
  indexing = false;
  expect((await save({ modelId: null, generation: 2 })).statusCode).toBe(200);
  expect(await settings()).toMatchObject({
    embedding_model_id: null,
    generation: 3,
    chunk_index_version: null,
  });
  expect(await service.modelFingerprint()).toBeUndefined();
  expect(rebuild).toHaveBeenCalledTimes(2);
  expect(requests).toHaveLength(0);
});

it("batches changed chunks on the host, respects response indices and records one attempt per request without content", async () => {
  expect((await save()).statusCode).toBe(200);
  const vectors = await service.embedChunks(chunks, false);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    url: "http://localhost:11434/v1/embeddings",
    init: { redirect: "error" },
    body: {
      model: "local-embedding-model",
      input: chunks.map((c) => c.text),
      encoding_format: "float",
    },
  });
  expect(requests[0]!.init?.headers).not.toHaveProperty("Authorization");
  expect(vectors.get("one")?.fingerprint).toBe(
    "v3:" +
      createHash("sha256")
        .update((await service.modelFingerprint())! + chunks[0]!.content_hash)
        .digest("hex"),
  );
  expect(vectors.get("one")?.vector).toEqual([1, 2, 3]);
  expect(vectors.get("two")?.vector).toEqual([1, 2, 4]);
  const synced = chunks.map((c) => ({
    ...c,
    vector_fingerprint: vectors.get(c.id)!.fingerprint,
    acl_hash: "new",
  }));
  expect(await service.embedChunks(synced, false)).toEqual(new Map());
  expect(requests).toHaveLength(1);
  expect(
    (
      await service.embedChunks(
        [synced[0]!, { ...synced[1]!, text: "edit", content_hash: "c" }],
        false,
      )
    ).size,
  ).toBe(1);
  expect(requests[1]!.body.input).toEqual(["edit"]);
  expect((await service.embedChunks(synced, true)).size).toBe(2);
  const calls = await db.selectFrom("ai_calls").selectAll().execute();
  expect(calls).toHaveLength(3);
  expect(JSON.stringify(calls)).not.toMatch(
    /private document|11434|apiKey|model-private-key/,
  );
  for (const call of calls) {
    expect(call).toMatchObject({
      state: "confirmed",
      model_id: "embedding-local",
      input_tokens: 7,
      output_tokens: 0,
    });
    expect(call.user_id).not.toBe(actor.id);
    expect(JSON.parse(call.model_snapshot).callKind).toBe("embedding");
    expect(JSON.parse(call.usage).raw).toEqual({ prompt_tokens: 7 });
  }
});

it("coalesces identical queries only within an actor, model and short TTL, with host usage", async () => {
  expect((await save()).statusCode).toBe(200);
  const user = await createUser(
    db,
    {
      login: "member",
      displayName: "Member",
      password: "search-user-password",
    },
    { actor },
  );
  const q = () => service.queryVector("secret", actor);
  const time = Date.now();
  await expect(Promise.all([q(), q()])).resolves.toEqual([
    [1, 2, 3],
    [1, 2, 3],
  ]);
  expect(await q()).toEqual([1, 2, 3]);
  expect(requests).toHaveLength(1);
  expect(await service.queryVector("secret", { ...user, admin: 0 })).toEqual([
    1, 2, 3,
  ]);
  expect(requests).toHaveLength(2);
  vi.spyOn(Date, "now").mockReturnValue(time + 310000);
  expect(await q()).toEqual([1, 2, 3]);
  expect(requests).toHaveLength(3);
  expect((await usageSummary(db, actor.id)).tokens.day!.input).toBe(14);
  const { revision, ...config } = await aiConfig(db);
  const fp = await service.modelFingerprint();
  await saveAIConfig(
    db,
    {
      ...config,
      models: config.models.map((m) =>
        m.id === "embedding-local" ? { ...m, model: "new-model" } : m,
      ),
    },
    revision,
  );
  expect(await service.modelFingerprint()).not.toBe(fp);
  await q();
  expect(requests).toHaveLength(4);
  expect(requests[3]!.body.model).toBe("new-model");
  await saveAIConfig(
    db,
    {
      ...config,
      models: config.models.map((m) =>
        m.id === "embedding-local" ? { ...m, enabled: false } : m,
      ),
    },
    revision + 1,
  );
  expect((await service.refreshStatus()).status).toBe("unavailable");
  await expect(q()).rejects.toThrow();
  expect(requests).toHaveLength(4);
});

it("does not cache failed requests or leak provider messages, and keeps missing usage unknown", async () => {
  expect((await save()).statusCode).toBe(200);
  response = () => new Response("leaked credential", { status: 401 });
  await expect(service.queryVector("q", actor)).rejects.toThrow(
    /^(?!.*leaked)/,
  );
  for (const data of [
    [{ index: 0, embedding: [1] }],
    [{ index: 0, embedding: [1, 2, null] }],
    [{ index: 1, embedding: [1, 2, 3] }],
    [],
  ]) {
    response = () => Response.json({ data });
    await expect(service.queryVector("q", actor)).rejects.toThrow();
  }
  response = () =>
    Response.json({
      data: [
        { index: 0, embedding: [1, 2, 3] },
        { index: 0, embedding: [1, 2, 3] },
      ],
    });
  await expect(service.embedChunks(chunks, true)).rejects.toThrow();
  response = () => Response.json({ data: [{ embedding: [4, 5, 6] }] });
  expect(await service.queryVector("q", actor)).toEqual([4, 5, 6]);
  const calls = await db.selectFrom("ai_calls").selectAll().execute();
  expect(calls).toHaveLength(7);
  expect(calls.every((call) => call.state === "pending")).toBe(true);
  expect(JSON.stringify(calls)).not.toContain("leaked");
});

it("applies site and user admission policies before contacting a vendor", async () => {
  expect((await save()).statusCode).toBe(200);
  const principals: string[] = [];
  pluginServices(db).policies.set("search-test", {
    id: "search-test",
    async check(input) {
      if (input.action === "ai.call") {
        principals.push(input.principalId);
        fail(403, "Denied");
      }
    },
  });
  await expect(service.queryVector("q", actor)).rejects.toMatchObject({
    status: 403,
  });
  await expect(service.embedChunks(chunks, true)).rejects.toMatchObject({
    status: 403,
  });
  expect(principals).toEqual([actor.id, "site:search-index"]);
  expect(requests).toHaveLength(0);
  expect(await db.selectFrom("ai_calls").selectAll().execute()).toEqual([]);
});

it("rotates an API key without invalidating vector space and only uses current credentials", async () => {
  expect((await save({ modelId: "embedding-openai" })).statusCode).toBe(200);
  const fp = await service.modelFingerprint();
  response = () =>
    Response.json({
      data: [{ index: 0, embedding: Array(1536).fill(0.2) }],
      usage: { prompt_tokens: 4 },
    });
  await service.queryVector("first", actor);
  const { revision, ...config } = await aiConfig(db);
  const rotate = (apiKey: string, enabled = true) => ({
    ...config,
    vendors: config.vendors.map((v) =>
      v.id === "openai-vendor" ? { ...v, apiKey, enabled } : v,
    ),
  });
  await saveAIConfig(db, rotate("rotated-secret"), revision);
  expect(await service.modelFingerprint()).toBe(fp);
  await service.queryVector("second", actor);
  expect(
    requests.map((r) => new Headers(r.init?.headers).get("Authorization")),
  ).toEqual(["Bearer model-private-key", "Bearer rotated-secret"]);
  expect((await app.inject({ url: root, headers })).body).not.toContain(
    "rotated-secret",
  );
  await saveAIConfig(db, rotate("rotated-secret", false), revision + 1);
  await expect(service.queryVector("second", actor)).rejects.toMatchObject({
    status: 503,
  });
  expect(requests).toHaveLength(2);
});

it("allows just one committed rebuild when two admins submit the same generation", async () => {
  const responses = await Promise.all([
    save(),
    save({ modelId: "embedding-openai" }),
  ]);
  expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  expect(rebuild).toHaveBeenCalledTimes(1);
  expect((await settings()).generation).toBe(2);
  const audits = await db
    .selectFrom("audit_events")
    .select("actor_id")
    .where("action", "=", "search.embedding_settings_updated")
    .execute();
  expect(audits).toEqual([{ actor_id: actor.id }]);
});

it("blocks disabled users before serving a cached query or contacting the model", async () => {
  expect((await save()).statusCode).toBe(200);
  expect(await service.queryVector("known", actor)).toEqual([1, 2, 3]);
  await db
    .updateTable("users")
    .set({ status: "disabled" })
    .where("id", "=", actor.id)
    .execute();
  await expect(service.queryVector("known", actor)).rejects.toMatchObject({
    status: 401,
  });
  await expect(service.queryVector("new", actor)).rejects.toMatchObject({
    status: 401,
  });
  expect(requests).toHaveLength(1);
});

it("never reuses a query vector from another binding generation", async () => {
  expect((await save()).statusCode).toBe(200);
  const q = () => service.queryVector("again", actor);
  const vector = await q();
  vector![0] = 99;
  expect(await q()).toEqual([1, 2, 3]);
  expect(requests).toHaveLength(1);
  expect((await save({ generation: 2, modelId: null })).statusCode).toBe(200);
  expect(await q()).toBeUndefined();
  expect((await save({ generation: 3 })).statusCode).toBe(200);
  expect(await q()).toEqual([1, 2, 3]);
  expect(requests).toHaveLength(2);
});

it("meters known usage even for a malformed vector, without storing provider extras", async () => {
  await save();
  response = () =>
    Response.json({
      data: [{ embedding: [1] }],
      usage: { prompt_tokens: 4, total_tokens: 4, hidden: "credential" },
    });
  await expect(service.queryVector("known", actor)).rejects.toMatchObject({
    status: 502,
  });
  const call = await db
    .selectFrom("ai_calls")
    .selectAll()
    .executeTakeFirstOrThrow();
  expect(call).toMatchObject({ state: "confirmed", input_tokens: 4 });
  expect(JSON.parse(call.usage).raw).toEqual({
    prompt_tokens: 4,
    total_tokens: 4,
  });
  expect(call.usage).not.toContain("credential");
});

it("cancels individual search waiters, cancelling the upstream vector only when no consumer remains", async () => {
  expect((await save()).statusCode).toBe(200);
  const early = new AbortController();
  early.abort();
  await expect(
    service.queryVector("early", actor, early.signal),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(requests).toHaveLength(0);
  const normal = response;
  const first = new AbortController();
  let done!: () => void;
  response = (body) =>
    new Promise((resolve) => {
      done = () => resolve(normal(body));
    });
  const one = service.queryVector("shared", actor, first.signal);
  const two = service.queryVector("shared", actor);
  await vi.waitFor(() => expect(requests).toHaveLength(1));
  first.abort();
  await expect(one).rejects.toMatchObject({ name: "AbortError" });
  expect(requests[0]!.init!.signal!.aborted).toBe(false);
  done();
  expect(await two).toEqual([1, 2, 3]);
  const lone = new AbortController();
  const waiting = service.queryVector("alone", actor, lone.signal);
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  lone.abort();
  await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
  expect(requests[1]!.init!.signal!.aborted).toBe(true);
  done();
  response = normal;
  expect(await service.queryVector("alone", actor)).toEqual([1, 2, 3]);
  expect(requests).toHaveLength(3);
});
