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
import * as recognition from "@server/services/ai/file-recognition.js";
import { pendingRecognitionModelId } from "@server/services/ai/file-recognition-model.js";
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

it("suggests only the Hub default for a stale preference without silently redirecting explicit requests", async () => {
  await request(member, "ai/options");
  await db
    .updateTable("ai_users")
    .set({ default_model: "retired-chat" })
    .where("user_id", "=", userId)
    .execute();
  const options = async () => (await request(member, "ai/options")).json();
  expect((await options()).preferences.default_model).toBeNull();
  const main = await add("primary");
  await bind("chat", main);
  const current = await options();
  expect(current.preferences.default_model).toBeNull();
  expect(current.defaultModel).toBe(current.models[0].id);
  expect(current.models).toHaveLength(1);
  expect(
    (await request(member, "ai/sessions", "POST", { modelId: "retired-chat" }))
      .statusCode,
  ).toBe(403);
  expect(
    (
      await db
        .selectFrom("ai_users")
        .select("default_model")
        .where("user_id", "=", userId)
        .executeTakeFirstOrThrow()
    ).default_model,
  ).toBe("retired-chat");
  expect(calls).toHaveLength(0);
});

it("loads official and custom skills independently of abandoned model and web settings", async () => {
  const skill = {
    id: "manual_hub_only",
    name: "Hub fixture",
    description: "HUB_ONLY_SKILL",
    content: "Use clean execution.",
    formats: ["markdown"],
    enabled: true,
  };
  const saved = JSON.stringify({
    models: "invalid",
    defaultModel: "retired-chat",
    webSearch: { provider: "brave", apiKey: "retired-web-key" },
    officialSkills: [
      skill,
      {
        ...skill,
        id: "disabled_skill",
        description: "DISABLED_HUB_SKILL",
        enabled: false,
      },
    ],
  });
  await db
    .insertInto("account_settings")
    .values({ id: "ai", revision: 4, config: saved })
    .execute();
  const main = await add("primary");
  await write("models/" + main, { revision: 1, contextLimit: 131072 }, "PATCH");
  await bind("chat", main);
  const options = (await request(member, "ai/options")).json();
  expect(options.webSearchAvailable).toBe(false);
  const listed = (await request(member, "ai/skills")).json().official;
  expect(listed).toContainEqual(skill);
  const modelId = options.defaultModel;
  const session = (
    await request(member, "ai/sessions", "POST", { modelId })
  ).json().id;
  const jobId = randomUUID();
  const submit = await request(
    member,
    "ai/sessions/" + session + "/messages",
    "POST",
    {
      id: jobId,
      text: "Hello",
      scope: "all",
      modelId,
      webSearch: true,
      skillIds: [skill.id],
    },
  );
  expect(submit.statusCode, submit.body).toBe(200);
  await vi.waitFor(
    async () => {
      const job = await db
        .selectFrom("ai_jobs")
        .select(["status", "error"])
        .where("id", "=", jobId)
        .executeTakeFirstOrThrow();
      expect(job.status, job.error).toBe("completed");
    },
    { timeout: 6000 },
  );
  expect(JSON.stringify(calls)).toContain("HUB_ONLY_SKILL");
  expect(JSON.stringify(calls)).not.toMatch(
    /DISABLED_HUB_SKILL|retired-web-key|retired-chat/,
  );
  for (const call of calls) {
    expect(call.tools).not.toContainEqual(
      expect.objectContaining({
        function: expect.objectContaining({ name: "web_search" }),
      }),
    );
  }
  expect(
    await db
      .selectFrom("account_settings")
      .selectAll()
      .where("id", "=", "ai")
      .executeTakeFirstOrThrow(),
  ).toEqual({ id: "ai", revision: 4, config: saved });
});

it.each(["not-json", '{"officialSkills": 7}'])(
  "isolates malformed official settings from Hub chat without enabling unverified skills (%s)",
  async (config) => {
    await db
      .insertInto("account_settings")
      .values({ id: "ai", revision: 8, config })
      .execute();
    const main = await add("primary");
    await write(
      "models/" + main,
      { revision: 1, contextLimit: 131072 },
      "PATCH",
    );
    await bind("chat", main);
    const listed = await request(member, "ai/skills");
    expect(listed.statusCode).toBe(200);
    expect(listed.json().official).toEqual([]);
    const modelId = (await request(member, "ai/options")).json().defaultModel;
    const session = (
      await request(member, "ai/sessions", "POST", { modelId })
    ).json().id;
    const id = randomUUID();
    const submit = await request(
      member,
      "ai/sessions/" + session + "/messages",
      "POST",
      {
        id,
        text: "Hello",
        modelId,
        scope: "all",
      },
    );
    expect(submit.statusCode, submit.body).toBe(200);
    await vi.waitFor(
      async () => {
        const job = await db
          .selectFrom("ai_jobs")
          .select(["status", "error"])
          .where("id", "=", id)
          .executeTakeFirstOrThrow();
        expect(job.status, job.error).toBe("completed");
      },
      { timeout: 6000 },
    );
    expect(calls.length).toBeGreaterThan(0);
    expect(
      await db
        .selectFrom("account_settings")
        .selectAll()
        .where("id", "=", "ai")
        .executeTakeFirstOrThrow(),
    ).toEqual({
      id: "ai",
      revision: 8,
      config,
    });
  },
);

it("mirrors only the Hub vision grant in file recognition without rewriting old settings on read", async () => {
  const path = "admin/files/recognition";
  const saved = JSON.stringify({ enabled: true, modelId: "retired-vision" });
  await db
    .insertInto("file_recognition_settings")
    .values({ id: "default", config: saved, revision: 8 })
    .execute();
  const before = (await request(admin, path)).json();
  expect(before.models).toEqual([]);
  expect(before.config.modelId).toBeNull();
  expect(await pendingRecognitionModelId(db)).toBeNull();
  expect(
    (await request(admin, path, "PUT", { revision: 8, config: before.config }))
      .statusCode,
  ).toBe(400);
  const vision = await add("vision", false, ["vision"]);
  await bind("vision", vision);
  const bound = (await request(admin, path)).json();
  expect(bound.models).toHaveLength(1);
  expect(await pendingRecognitionModelId(db)).toBe(bound.config.modelId);
  expect(bound.models[0].id).toMatch(/^hub:/);
  expect(bound.config.modelId).toBe(bound.models[0].id);
  expect(
    (
      await request(admin, path, "PUT", {
        revision: 8,
        config: { ...bound.config, modelId: "retired-vision" },
      })
    ).statusCode,
  ).toBe(400);
  expect(
    (
      await db
        .selectFrom("file_recognition_settings")
        .select("config")
        .where("id", "=", "default")
        .executeTakeFirstOrThrow()
    ).config,
  ).toBe(saved);
  expect(
    (await request(admin, path, "PUT", { revision: 8, config: bound.config }))
      .statusCode,
  ).toBe(200);
});

it("skips old and revoked pending recognition grants and rebinds only on explicit rescan", async () => {
  const first = await add("vision-a", false, ["vision"]);
  const second = await add("vision-b", false, ["vision"]);
  await bind("vision", first);
  const savedGrant = async () =>
    (await request(admin, "admin/files/recognition")).json().config.modelId;
  const original = await savedGrant();
  await write(
    "slots/vision",
    { modelId: second, revision: 1, confirmExternal: true },
    "PUT",
  );
  const revoked = await savedGrant();
  await write(
    "slots/vision",
    { modelId: first, revision: 2, confirmExternal: true },
    "PUT",
  );
  const active = await savedGrant();
  expect(active).not.toBe(original);
  await db
    .insertInto("file_recognition_settings")
    .values({
      id: "default",
      revision: 1,
      config: JSON.stringify({ enabled: true, modelId: active }),
    })
    .execute();
  const profile = await db
    .selectFrom("storage_profiles")
    .select("id")
    .executeTakeFirstOrThrow();
  const now = new Date().toISOString();
  const scan = vi.spyOn(recognition, "recognizeStoredFile").mockResolvedValue({
    status: "ready",
    text: "Rescanned",
    warning: "",
    strategy: "native-text",
    visualText: "",
    totalImages: 0,
    nextImageOffset: null,
    imageCount: 0,
  });
  try {
    const entries = [original, revoked, "legacy-model", null].map((model) => ({
      id: randomUUID(),
      item: randomUUID(),
      model,
    }));
    for (const { id, item, model } of entries) {
      await db
        .insertInto("file_storage_objects")
        .values({
          id,
          profile_id: profile.id,
          object_key: id,
          sha256: "0".repeat(64),
          size: 1,
          mime: "image/png",
          ai_model: model,
          ai_status: "pending",
          ai_description: "Existing description",
          created_at: now,
        })
        .execute();
      await db
        .insertInto("file_items")
        .values({
          id: item,
          owner_id: userId,
          parent_type: "system",
          parent_id: "root",
          storage_object_id: id,
          name: "test.png",
          mime: "image/png",
          size: 1,
          metadata: "{}",
          ai_description_override: null,
          locked: 0,
          version: 1,
          created_at: now,
          updated_at: now,
          deleted_at: null,
          delete_batch: null,
        })
        .execute();
    }
    const inspect = (id: string) =>
      db
        .selectFrom("file_storage_objects")
        .select(["ai_status", "ai_model", "ai_description"])
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
    await vi.waitFor(
      async () => {
        for (const { id, model } of entries)
          expect(await inspect(id)).toEqual({
            ai_status: "skipped",
            ai_model: model,
            ai_description: "Existing description",
          });
      },
      { timeout: 8000 },
    );
    expect(scan).not.toHaveBeenCalled();
    const entry = entries[0]!;
    const retry = await request(member, "files/recognize", "POST", {
      ids: [entry.item],
    });
    expect(retry.statusCode, retry.body).toBe(200);
    await vi.waitFor(
      async () => {
        expect(await inspect(entry.id)).toEqual({
          ai_status: "ready",
          ai_model: active,
          ai_description: "Rescanned",
        });
      },
      { timeout: 5000 },
    );
    expect(scan).toHaveBeenCalledTimes(1);
    expect(scan.mock.calls[0]?.[1].model?.id).toBe(active);
  } finally {
    scan.mockRestore();
  }
}, 16000);
