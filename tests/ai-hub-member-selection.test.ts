import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  availableModels,
  requireModel,
  requireInferenceModel,
} from "@core/modules/ai/config.js";
import { beginCall, settleCall } from "@core/modules/ai/usage.js";
import { createUser } from "@core/modules/identity/passwords.js";
import { fail } from "@core/shared/errors.js";
import { pluginServices } from "@core/shared/plugin-services.js";
import { createApp } from "@server/app/create-app.js";
import type { DB } from "@db/index.js";
import { openTestDatabase } from "./database.js";
import { mockAI } from "./ai-mock.js";

const origin = "http://localhost:39158";
const upstream = "http://127.0.0.1:39159";
const secret = randomUUID();
let db: DB,
  app: Awaited<ReturnType<typeof createApp>>,
  admin: string,
  member: string,
  userId: string,
  connection: string;
let calls: Record<string, unknown>[];

async function login(login: string, password: string) {
  const r = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: { host: "localhost:39158", origin },
    payload: { login, password },
  });
  expect(r.statusCode).toBe(200);
  return String(r.headers["set-cookie"]).split(";")[0]!;
}

function request(
  cookie: string,
  path: string,
  method: "POST" | "GET" | "PUT" | "PATCH" = "GET",
  payload?: object,
) {
  return app.inject({
    method,
    url: "/api/v1/" + path,
    headers: { host: "localhost:39158", origin, cookie },
    ...(payload ? { payload } : {}),
  });
}
async function write(
  path: string,
  payload: object,
  method: "POST" | "PUT" | "PATCH" = "POST",
) {
  const r = await request(
    admin,
    "admin/ai/hub/unified/" + path,
    method,
    payload,
  );
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
}

function policy(chatMemberSwitchEnabled: boolean, revision = 0) {
  return write(
    "policy",
    {
      revision,
      chatMemberSwitchEnabled,
      displayMode: "alias",
      historyRounds: 6,
      maxSteps: 12,
      imageGenerateModelId: null,
      imageEditModelId: null,
      imageReferenceModelId: null,
      webSearchServiceId: null,
      webFetchServiceId: null,
    },
    "PUT",
  );
}
async function add(
  alias: string,
  memberSelectable = true,
  capabilities = ["chat"],
  verified = true,
) {
  const { id } = await write("connections/" + connection + "/models", {
    upstreamModel: alias,
    alias,
    memberSelectable,
    capabilities,
    inputRate: 2,
    outputRate: 3,
  });
  // Verification is exercised separately by the Hub probe suite. Never call a live upstream here.
  if (verified)
    await db
      .updateTable("ai_hub_models")
      .set((eb) => ({
        enabled: 1,
        verified_capabilities_json: eb.ref("capabilities_json"),
      }))
      .where("id", "=", id)
      .execute();
  return id as string;
}
function bind(slot: string, modelId: string) {
  return write(
    "slots/" + slot,
    { modelId, revision: 0, confirmExternal: true },
    "PUT",
  );
}

beforeEach(async () => {
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", upstream);
  vi.stubEnv("DOCA_CREDENTIAL_MASTER_KEY", randomBytes(32).toString("hex"));
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  const password = randomUUID();
  const owner = await createUser(
    db,
    { login: "owner", password, displayName: "Owner" },
    { bootstrap: true },
  );
  userId = (
    await createUser(
      db,
      { login: "member", password, displayName: "Member" },
      { actor: { ...owner, admin: 1 } },
    )
  ).id;
  calls = [];
  app = await createApp(db, {
    origin,
    ai: {
      memory: { driver: "sqlite", url: ":memory:" },
      fetch: mockAI({ record: (body) => calls.push(body) }),
    },
  });
  admin = await login("owner", password);
  member = await login("member", password);
  connection = (
    await write("connections", {
      source: "gateway",
      providerFamily: "compatible",
      gatewayKind: "litellm",
      protocol: "openai_compatible",
      name: "Test",
      origin: upstream,
      basePath: "/v1",
      credential: secret,
    })
  ).id;
});
afterEach(async () => {
  await app?.close();
  await db?.destroy();
  vi.unstubAllEnvs();
});

it("only advertises explicitly enabled compatible effort and rejects a disabled selection before queueing", async () => {
  const id = await add("primary");
  await bind("chat", id);
  const options = async () =>
    (await request(member, "ai/options")).json().models;
  const [initial] = await options();
  expect(initial.reasoning).toBeNull();
  const settings = { revision: 1, reasoning: true };
  const path = "models/" + id;
  const denied = await request(
    member,
    "admin/ai/hub/unified/" + path,
    "PATCH",
    settings,
  );
  expect(denied.statusCode).toBe(403);
  const session = (
    await request(member, "ai/sessions", "POST", { modelId: initial.id })
  ).json().id;
  const submit = (level: string, kind = "compatible") =>
    request(member, "ai/sessions/" + session + "/messages", "POST", {
      id: randomUUID(),
      text: "fixture",
      scope: "all",
      modelId: initial.id,
      reasoning: { kind, level },
    });
  expect((await submit("low")).statusCode).toBe(400);
  const enabled = await write(path, settings, "PATCH");
  expect(enabled).toMatchObject({
    reasoning: true,
    revision: 2,
    verifiedCapabilities: ["chat"],
  });
  expect(
    (await write(path, { revision: 2, alias: "edited" }, "PATCH")).reasoning,
  ).toBe(true);
  expect(
    (await request(admin, "admin/ai/hub/unified/" + path, "PATCH", settings))
      .statusCode,
  ).toBe(409);
  const profile = { kind: "compatible", levels: ["low", "medium", "high"] };
  expect((await options())[0].reasoning).toEqual(profile);
  for (const level of ["xhigh", "off", "auto", "max"])
    expect((await submit(level)).statusCode).toBe(400);
  expect((await submit("high", "openai")).statusCode).toBe(400);
  const alternative = await add("alternative");
  await write("models/" + alternative, settings, "PATCH");
  await policy(true);
  expect((await options()).map((m: any) => m.reasoning)).toEqual([
    profile,
    profile,
  ]);
  await write(path, { revision: 3, reasoning: false }, "PATCH");
  expect((await options())[0].reasoning).toBeNull();
  const stale = await submit("medium");
  expect(stale.statusCode).toBe(400);
  expect(stale.json().message).toBe("unsupported_reasoning_level");
  expect(calls).toHaveLength(0);
  expect(await db.selectFrom("ai_jobs").select("id").execute()).toEqual([]);
});

it.each([
  { upstreamModel: "effort", levels: ["low", "medium", "high"], invalid: "max" },
  { upstreamModel: "deepseek-flash", levels: ["low", "high", "max"], invalid: "medium" },
])("advertises and sends only the explicit Chat efforts of $upstreamModel", async ({ upstreamModel, levels, invalid }) => {
  const id = await add(upstreamModel);
  await write(
    "models/" + id,
    { revision: 1, reasoning: true, contextLimit: 131072 },
    "PATCH",
  );
  await bind("chat", id);
  const model = (await request(member, "ai/options")).json().models[0];
  const modelId = model.id;
  expect(model.reasoning).toEqual({ kind: "compatible", levels });
  const sessionId = (
    await request(member, "ai/sessions", "POST", { modelId })
  ).json().id;
  const rejected = await request(member, "ai/sessions/" + sessionId + "/messages", "POST", {
    id: randomUUID(), text: "Hello", scope: "all", modelId,
    reasoning: { kind: "compatible", level: invalid },
  });
  expect(rejected.statusCode).toBe(400);
  expect(rejected.json().message).toBe("unsupported_reasoning_level");
  expect(await db.selectFrom("ai_jobs").select("id").execute()).toEqual([]);
  expect(calls).toEqual([]);
  for (const level of [undefined, ...levels]) {
    const session = (
      await request(member, "ai/sessions", "POST", { modelId })
    ).json().id;
    const jobId = randomUUID();
    const start = calls.length;
    const reasoning = level ? { kind: "compatible", level } : undefined;
    const response = await request(
      member,
      "ai/sessions/" + session + "/messages",
      "POST",
      {
        id: jobId,
        modelId,
        text: "Hello",
        scope: "all",
        ...(reasoning && { reasoning }),
      },
    );
    expect(response.statusCode, response.body).toBe(200);
    const job = await vi.waitFor(
      async () => {
        const row = await db
          .selectFrom("ai_jobs")
          .select(["input", "status", "error"])
          .where("id", "=", jobId)
          .executeTakeFirstOrThrow();
        expect(row.status, row.error).toBe("completed");
        return row;
      },
      { timeout: 6000 },
    );
    expect(JSON.parse(job.input).reasoning).toEqual(reasoning);
    const sent = calls.slice(start);
    expect(sent.length).toBeGreaterThan(0);
    for (const payload of sent) {
      if (level) expect(payload.reasoning_effort).toBe(level);
      else expect(payload).not.toHaveProperty("reasoning_effort");
    }
  }
}, 30000);

it("offers active chat grants once and resolves a selected member model through preferences, sessions and metering", async () => {
  const main = await add("main");
  await bind("chat", main);
  const id = await add("alternative", true, ["chat", "vision"]);
  await add("hidden", false);
  await add("image", true, ["image_generation"]);
  await add("unverified", true, ["chat"], false);
  const partial = await add("vision only", true, ["chat", "vision"]);
  await db
    .updateTable("ai_hub_models")
    .set({ verified_capabilities_json: '["vision"]' })
    .where("id", "=", partial)
    .execute();
  await add("reranker", true, ["rerank"]);
  const archived = await add("archived");
  await db
    .updateTable("ai_hub_models")
    .set({ archived_at: new Date().toISOString() })
    .where("id", "=", archived)
    .execute();
  expect(
    (await availableModels(db, userId)).models.map((m) => m.alias),
  ).toEqual(["main"]);
  await policy(true);
  const options = await request(member, "ai/options");
  expect(options.statusCode).toBe(200);
  expect(options.body).not.toContain(secret);
  expect(options.body).not.toContain(upstream);
  const { defaultModel, models } = options.json();
  expect(models.map((m: any) => m.name)).toEqual(["main", "alternative"]);
  expect(defaultModel).toBe(models[0].id);
  const selected = models[1].id;
  expect(selected).toMatch(/^hub:/);
  expect(selected.length).toBeLessThanOrEqual(64);
  await expect(requireModel(db, userId, id)).rejects.toMatchObject({
    status: 403,
  });
  expect(
    (
      await request(member, "ai/preferences", "PUT", {
        defaultModel: selected,
        memoryEnabled: false,
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (await request(member, "ai/sessions", "POST", { modelId: selected }))
      .statusCode,
  ).toBe(200);
  expect((await requireInferenceModel(db, userId, selected)).model.apiKey).toBe(
    secret,
  );
  const call = await beginCall(db, userId, selected, null, 16, 32);
  await settleCall(db, call.id, { input: 4, output: 2 });
  const usage = await db
    .selectFrom("ai_calls")
    .selectAll()
    .where("id", "=", call.id)
    .executeTakeFirstOrThrow();
  expect(usage.model_id).toBe(selected);
  expect(JSON.parse(usage.model_snapshot).usageRates).toMatchObject({
    input: 2,
    output: 3,
  });
  expect(JSON.stringify(usage)).not.toContain(secret);
  pluginServices(db).policies.set("member-test", {
    id: "member-test",
    async check(input) {
      if (input.action === "ai.create") fail(403, "denied");
    },
  });
  expect((await request(member, "ai/options")).statusCode).toBe(403);
  await expect(
    requireInferenceModel(db, userId, selected),
  ).rejects.toMatchObject({ status: 403 });
});

it("does not expose hidden chat models through a vision grant and revokes stale selections after policy or model changes", async () => {
  await bind("chat", await add("main", false));
  await bind("vision", await add("hidden", false, ["chat", "vision"]));
  const id = await add("alternative");
  await policy(true);
  const options = async () => (await availableModels(db, userId)).models;
  const first = await options();
  expect(first.map((m) => m.alias)).toEqual(["main", "alternative"]);
  const selected = first[1]!.id;
  await policy(false, 1);
  expect((await options()).map((m) => m.alias)).toEqual(["main"]);
  expect(
    (await request(member, "ai/sessions", "POST", { modelId: selected }))
      .statusCode,
  ).toBe(403);
  await policy(true, 2);
  await expect(
    requireInferenceModel(db, userId, selected),
  ).rejects.toMatchObject({ status: 403 });
  const fresh = (await options())[1]!.id;
  await write(
    "models/" + id,
    { revision: 1, memberSelectable: false },
    "PATCH",
  );
  expect((await options()).map((m) => m.alias)).toEqual(["main"]);
  await write("models/" + id, { revision: 2, memberSelectable: true }, "PATCH");
  await expect(beginCall(db, userId, fresh, null, 1, 1)).rejects.toMatchObject({
    status: 403,
  });
  expect(await db.selectFrom("ai_calls").select("id").execute()).toHaveLength(
    0,
  );
});

it("supports an explicitly enabled member grant without a primary binding and drops disabled or archived connections", async () => {
  await add("member-only");
  await policy(true);
  const list = async () => (await availableModels(db, userId)).models;
  const available = await list();
  expect(available.map((m) => m.alias)).toEqual(["member-only"]);
  expect(available[0]!.apiKey).toBeNull();
  const selected = available[0]!.id;
  await db
    .updateTable("ai_hub_connections")
    .set({ enabled: 0 })
    .where("id", "=", connection)
    .execute();
  expect(await list()).toHaveLength(0);
  await db
    .updateTable("ai_hub_connections")
    .set({ enabled: 1, archived_at: new Date().toISOString() })
    .where("id", "=", connection)
    .execute();
  await expect(requireModel(db, userId, selected)).rejects.toMatchObject({
    status: 403,
  });
});

it("scopes a mixed-capability member model to chat and fits the largest versioned grant in preferences", async () => {
  await bind("chat", await add("main", false));
  const id = await add("mixed", true, ["chat", "image_generation"]);
  await policy(true);
  await db
    .updateTable("ai_hub_models")
    .set({ revision: 2147483647 })
    .where("id", "=", id)
    .execute();
  await db
    .updateTable("ai_hub_policies")
    .set({ revision: 2147483647 })
    .where("id", "=", "system")
    .execute();
  const { models } = await availableModels(db, userId);
  expect(models.map((m) => m.alias)).toEqual(["main", "mixed"]);
  const selected = models[1]!.id;
  expect(selected.length).toBeLessThanOrEqual(64);
  expect(
    (
      await request(member, "ai/preferences", "PUT", {
        defaultModel: selected,
        memoryEnabled: false,
      })
    ).statusCode,
  ).toBe(200);
  const { model } = await requireInferenceModel(db, userId, selected);
  expect(model).toMatchObject({ tools: true, imageGeneration: false });
});

it("admits a mixed-capability primary model through the chat grant only", async () => {
  await bind("chat", await add("mixed", true, ["chat", "image_generation"]));
  await policy(true);
  const { models } = await availableModels(db, userId);
  expect(models).toHaveLength(1);
  const selected = models[0]!.id;
  expect(selected).toContain(":c:");
  const { model } = await requireInferenceModel(db, userId, selected);
  expect(model).toMatchObject({ tools: true, imageGeneration: false });
  expect(model.imageProfile).toBeUndefined();
  const call = await beginCall(db, userId, selected, null, 16, 32);
  await settleCall(db, call.id, { input: 4, output: 2 });
});
