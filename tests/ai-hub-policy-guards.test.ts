import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { createApp } from "@server/app/create-app.js";
import { createUser } from "@core/modules/identity/passwords.js";
import type { DB } from "@db/index.js";
import { openTestDatabase } from "./database.js";

const origin = "http://localhost:39146";
const upstream = "http://127.0.0.1:39147";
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
    url: "/api/v1/admin/ai/hub/unified" + path,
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

const policy = {
  revision: 0,
  chatMemberSwitchEnabled: false,
  displayMode: "alias",
  historyRounds: 6,
  maxSteps: 12,
  memoryEnabled: true,
  imageGenerateModelId: null,
  imageReferenceModelId: null,
  imageEditModelId: null,
  webSearchServiceId: null,
  webFetchServiceId: null,
};
const overrides = [
  "imageGenerateModelId",
  "imageReferenceModelId",
  "imageEditModelId",
];
const archive = (path: string) =>
  request(path, "DELETE", { revision: 1, confirm: true });

async function addModel(capabilities: string[] = ["image_generation"]) {
  const created = await request("/connections", "POST", {
    source: "direct",
    providerFamily: "openai",
    protocol: "openai_compatible",
    origin: upstream,
    name: "Image fixture",
    credential: randomUUID(),
  });
  expect(created.statusCode).toBe(200);
  const connectionId = created.json().id as string;
  const response = await request(
    "/connections/" + connectionId + "/models",
    "POST",
    {
      upstreamModel: "gpt-image-1",
      alias: "Image",
      capabilities,
    },
  );
  expect(response.statusCode).toBe(200);
  return { connectionId, modelId: response.json().id as string };
}

it("rejects unverified, disabled, archived or non-image overrides before writing any policy", async () => {
  const { connectionId, modelId } = await addModel();
  const invalid = async (id: string) => {
    for (const field of overrides) {
      const r = await request("/policy", "PUT", { ...policy, [field]: id });
      expect(r.statusCode).toBe(409);
      expect(r.json().message).toBe("ai_hub_model_unavailable");
    }
  };
  await invalid(modelId);
  await invalid(randomUUID());
  await db
    .updateTable("ai_hub_models")
    .set({
      enabled: 1,
      capabilities_json: '["chat","image_generation"]',
      verified_capabilities_json: '["chat"]',
    })
    .where("id", "=", modelId)
    .execute();
  await invalid(modelId);
  for (const capabilities_json of ['["chat"]', '"image_generation"', "{"]) {
    await db
      .updateTable("ai_hub_models")
      .set({
        enabled: 1,
        capabilities_json,
        verified_capabilities_json: '["image_generation"]',
      })
      .where("id", "=", modelId)
      .execute();
    await invalid(modelId);
  }
  const now = new Date().toISOString();
  await db
    .updateTable("ai_hub_models")
    .set({ archived_at: now, capabilities_json: '["image_generation"]' })
    .where("id", "=", modelId)
    .execute();
  await invalid(modelId);
  await db
    .updateTable("ai_hub_models")
    .set({ archived_at: null })
    .where("id", "=", modelId)
    .execute();
  await db
    .updateTable("ai_hub_connections")
    .set({ enabled: 0 })
    .where("id", "=", connectionId)
    .execute();
  await invalid(modelId);
  await db
    .updateTable("ai_hub_connections")
    .set({ enabled: 1, archived_at: now })
    .where("id", "=", connectionId)
    .execute();
  await invalid(modelId);
  expect(await db.selectFrom("ai_hub_policies").select("id").execute()).toEqual(
    [],
  );
  const opts = await app.inject({
    method: "GET",
    url: "/api/v1/ai/options",
    headers: { host: "localhost:39146", origin, cookie },
  });
  expect(opts.statusCode).toBe(200);
});

it("protects each image override during model and connection archive until removed", async () => {
  const { connectionId, modelId } = await addModel();
  await db
    .updateTable("ai_hub_models")
    .set((eb) => ({
      enabled: 1,
      verified_capabilities_json: eb.ref("capabilities_json"),
    }))
    .where("id", "=", modelId)
    .execute();
  let revision = 0;
  for (const field of overrides) {
    expect(
      (
        await request("/policy", "PUT", {
          ...policy,
          revision,
          [field]: modelId,
        })
      ).statusCode,
    ).toBe(200);
    revision++;
    expect(
      (
        await request("/models/" + modelId, "PATCH", {
          revision: 1,
          capabilities: ["chat"],
        })
      ).statusCode,
    ).toBe(409);
    expect((await archive("/models/" + modelId)).statusCode).toBe(409);
    expect((await archive("/connections/" + connectionId)).statusCode).toBe(
      409,
    );
  }
  const denied = await request("/policy", "PUT", {
    ...policy,
    revision,
    imageGenerateModelId: modelId,
    imageEditModelId: randomUUID(),
  });
  expect(denied.statusCode).toBe(409);
  expect((await request("/connections")).json().policy).toMatchObject({
    revision,
    image_edit_model_id: modelId,
  });
  expect(
    (await request("/policy", "PUT", { ...policy, revision })).statusCode,
  ).toBe(200);
  expect((await archive("/models/" + modelId)).statusCode).toBe(200);
});

it("protects a model referenced by a scoped member preference", async () => {
  const { connectionId, modelId } = await addModel(["chat"]);
  const actor = await db
    .selectFrom("users")
    .select("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("ai_users")
    .values({
      user_id: actor.id,
      default_model: "hub:" + modelId + ":c:1",
      memory_enabled: 1,
      memory_revision: 0,
      lock_version: 0,
    })
    .execute();
  expect((await archive("/connections/" + connectionId)).statusCode).toBe(409);
  expect((await archive("/models/" + modelId)).statusCode).toBe(409);
});

it("restricts service creation and patch to the declared service kind", async () => {
  for (const [kind, allowed, denied] of [
    [
      "web_search",
      ["tavily", "brave", "searxng"],
      ["builtin", "firecrawl", "jina", "unknown"],
    ],
    [
      "web_fetch",
      ["builtin", "firecrawl", "jina", "tavily"],
      ["brave", "searxng", "unknown"],
    ],
  ] as const) {
    const created = await request("/services", "POST", {
      kind,
      provider: allowed[0],
    });
    expect(created.statusCode).toBe(200);
    const path = "/services/" + created.json().id;
    for (const provider of denied) {
      expect(
        (await request("/services", "POST", { kind, provider })).statusCode,
      ).toBe(400);
      expect(
        (await request(path, "PATCH", { revision: 1, provider })).statusCode,
      ).toBe(400);
    }
    let revision = 1;
    for (const provider of allowed) {
      expect(
        (await request(path, "PATCH", { revision, provider })).statusCode,
      ).toBe(200);
      revision++;
    }
  }
});

it("requires a fresh secret before changing a service's default destination", async () => {
  const created = await request("/services", "POST", {
    kind: "web_search",
    provider: "tavily",
    credential: randomUUID(),
  });
  expect(created.statusCode).toBe(200);
  const path = "/services/" + created.json().id;
  const patch = { revision: 1, provider: "brave" };
  const denied = await request(path, "PATCH", patch);
  expect(denied.statusCode).toBe(400);
  expect(denied.json().message).toBe(
    "ai_hub_credential_required_for_endpoint_change",
  );
  const secret = randomUUID();
  const replaced = await request(path, "PATCH", {
    ...patch,
    credential: secret,
  });
  expect(replaced.statusCode).toBe(200);
  expect(replaced.json()).toMatchObject({ revision: 2, provider: "brave" });
  expect(replaced.body).not.toContain(secret);
});

it("blocks inactive, missing, mismatched and unsupported service references without losing a valid policy", async () => {
  const created = await request("/services", "POST", {
    kind: "web_fetch",
    provider: "builtin",
  });
  const id = created.json().id;
  for (const body of [
    { webSearchServiceId: id },
    { webFetchServiceId: randomUUID() },
  ]) {
    expect(
      (await request("/policy", "PUT", { ...policy, ...body })).statusCode,
    ).toBe(409);
  }
  const selected = { ...policy, webFetchServiceId: id };
  expect((await request("/policy", "PUT", selected)).statusCode).toBe(200);
  expect((await archive("/services/" + id)).statusCode).toBe(409);
  for (const change of [
    { enabled: 0 },
    { enabled: 1, archived_at: new Date().toISOString() },
    { archived_at: null, provider: "unknown" },
  ]) {
    await db
      .updateTable("ai_hub_services")
      .set(change)
      .where("id", "=", id)
      .execute();
    expect(
      (await request("/policy", "PUT", { ...selected, revision: 1 }))
        .statusCode,
    ).toBe(409);
  }
  expect(
    (await request("/policy", "PUT", { ...policy, revision: 1 })).statusCode,
  ).toBe(200);
});

it("enforces revision zero on first policy write and a single winner per revision", async () => {
  expect(
    (await request("/policy", "PUT", { ...policy, revision: 2 })).statusCode,
  ).toBe(409);
  for (const revision of [0, 1]) {
    const replies = await Promise.all(
      [6, 9].map((historyRounds) =>
        request("/policy", "PUT", { ...policy, revision, historyRounds }),
      ),
    );
    expect(replies.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await request("/connections")).json().policy.revision).toBe(
      revision + 1,
    );
  }
});

it("uses product defaults for first-write settings without creating policy or disclosing legacy secrets", async () => {
  const config = JSON.stringify({
    display: "real",
    historyRounds: 17,
    maxSteps: 31,
    memoryEnabled: false,
    webSearch: { provider: "brave", apiKey: "search-private" },
    webFetch: {
      provider: "firecrawl",
      apiKey: "fetch-private",
      baseUrl: "https://private.invalid/path",
    },
  });
  await db
    .insertInto("account_settings")
    .values({ id: "ai", config, revision: 8 })
    .execute();
  const { aiConfig } = await import("@core/modules/ai/config.js");
  const before = await aiConfig(db);
  const snapshot = await request("/connections");
  expect(snapshot.statusCode).toBe(200);
  expect(snapshot.body).not.toMatch(/private|apiKey|credential_ref/);
  expect(snapshot.json().policy).toBeNull();
  expect(snapshot.json().policyContext).toEqual({
    defaults: {
      display_mode: "alias",
      history_rounds: 6,
      max_steps: 12,
      memory_enabled: true,
    },
    webSearch: { fallback: null, unavailable: false },
    webFetch: { fallback: "builtin", unavailable: false },
  });
  expect(before).toMatchObject({
    memoryEnabled: true,
    display: "alias",
    historyRounds: 6,
    maxSteps: 12,
  });
  expect(await db.selectFrom("ai_hub_policies").selectAll().execute()).toEqual(
    [],
  );
  const created = await request("/services", "POST", {
    kind: "web_search",
    provider: "searxng",
  });
  expect(created.statusCode).toBe(200);
  const value = {
    ...policy,
    displayMode: "real",
    historyRounds: 17,
    maxSteps: 31,
    webSearchServiceId: created.json().id,
  };
  expect((await request("/policy", "PUT", value)).statusCode).toBe(200);
  expect(
    (await request("/connections")).json().policyContext.webSearch,
  ).toEqual({ fallback: null, unavailable: true });
  expect((await aiConfig(db)).webSearch?.provider).toBe("searxng");
  expect(
    (
      await request("/policy", "PUT", {
        ...value,
        revision: 1,
        webSearchServiceId: null,
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (await request("/connections")).json().policyContext.webSearch,
  ).toEqual({ fallback: null, unavailable: false });
  expect(await aiConfig(db)).toMatchObject({
    webSearch: undefined,
    webFetch: before.webFetch,
    historyRounds: 17,
    maxSteps: 31,
  });
  expect(
    await db
      .selectFrom("account_settings")
      .select(["config", "revision"])
      .where("id", "=", "ai")
      .executeTakeFirst(),
  ).toEqual({ config, revision: 8 });
});

it("separates built-in fetch, missing search and malformed legacy settings from Hub availability", async () => {
  for (const config of [
    undefined,
    "broken-json",
    JSON.stringify({ models: [null], maxSteps: 108 }),
  ]) {
    if (config)
      await db
        .insertInto("account_settings")
        .values({ id: "ai", revision: 1, config })
        .onConflict((oc) => oc.column("id").doUpdateSet({ config }))
        .execute();
    const response = await request("/connections");
    expect(response.statusCode).toBe(200);
    expect(response.json().policyContext).toEqual({
      defaults: {
        display_mode: "alias",
        history_rounds: 6,
        max_steps: 12,
        memory_enabled: true,
      },
      webSearch: { fallback: null, unavailable: false },
      webFetch: { fallback: "builtin", unavailable: false },
    });
  }
});

it("flags a broken Hub fetch binding without restoring the previous JSON service", async () => {
  const { aiConfig } = await import("@core/modules/ai/config.js");
  await db
    .insertInto("account_settings")
    .values({
      id: "ai",
      revision: 1,
      config: JSON.stringify({ webFetch: { provider: "jina", apiKey: null } }),
    })
    .execute();
  const service = await request("/services", "POST", {
    kind: "web_fetch",
    provider: "firecrawl",
    credential: "encrypted-only",
  });
  expect(service.statusCode).toBe(200);
  const id = service.json().id;
  expect(
    (await request("/policy", "PUT", { ...policy, webFetchServiceId: id }))
      .statusCode,
  ).toBe(200);
  const active = await request("/connections");
  expect(active.json().policyContext.webFetch).toEqual({
    fallback: "builtin",
    unavailable: false,
  });
  expect(active.body).not.toMatch(/encrypted-only|credential_ref|sealed/);
  await db
    .updateTable("ai_hub_services")
    .set({ enabled: 0 })
    .where("id", "=", id)
    .execute();
  expect((await request("/connections")).json().policyContext.webFetch).toEqual(
    { fallback: "builtin", unavailable: true },
  );
  expect((await aiConfig(db)).webFetch).toBeUndefined();
});

it("keeps the Hub readable if the selected service cannot open its credential", async () => {
  const service = await request("/services", "POST", {
    kind: "web_search",
    provider: "brave",
    credential: "do-not-echo",
  });
  expect(service.statusCode).toBe(200);
  expect(
    (
      await request("/policy", "PUT", {
        ...policy,
        webSearchServiceId: service.json().id,
      })
    ).statusCode,
  ).toBe(200);
  vi.stubEnv("DOCA_CREDENTIAL_MASTER_KEY", undefined);
  const { aiConfig } = await import("@core/modules/ai/config.js");
  await expect(aiConfig(db)).rejects.toMatchObject({ code: "missing-key" });
  const response = await request("/connections");
  expect(response.statusCode).toBe(200);
  expect(response.json().policyContext.webSearch).toEqual({
    fallback: null,
    unavailable: true,
  });
  expect(response.body).not.toMatch(
    /do-not-echo|DOCA_CREDENTIAL_MASTER_KEY|ciphertext/,
  );
});
