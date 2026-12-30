import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { createApp } from "@server/app/create-app.js";
import { createUser } from "@core/modules/identity/passwords.js";
import type { DB } from "@db/index.js";
import { openTestDatabase } from "./database.js";

const origin = "http://localhost:39146";
const upstream = "http://127.0.0.1:39147";
const secret = "unified-secret-" + randomUUID();
let db: DB;
let app: Awaited<ReturnType<typeof createApp>>;
let cookie: string;

function request(
  path: string,
  method: "GET" | "POST" | "PUT" | "DELETE" = "GET",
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
  const bound = await request("/unified/slots/image_generation", "PUT", {
    modelId,
    revision: 0,
    confirmExternal: true,
  });
  expect(bound.statusCode, bound.body).toBe(200);
  const stale = await request("/unified/slots/image_generation", "PUT", {
    modelId,
    revision: 0,
    confirmExternal: true,
  });
  expect(stale.statusCode).toBe(409);
  const slots = await request("/unified/slots");
  expect(slots.json().slots).toEqual(
    expect.arrayContaining([
      { slot: "image_generation", modelId, legacyModelId: null, revision: 1 },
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
    revision: 4,
    vendors: [{ id: "legacy", hasKey: true }],
  });
  const first = await request("/unified/legacy/import", "POST", {
    sourceDigest: preview.json().digest,
    sourceRevision: 4,
    confirm: true,
  });
  expect(first.statusCode, first.body).toBe(200);
  expect(first.body).not.toContain(secret);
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
