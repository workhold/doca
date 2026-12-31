import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import { aiDefaults, saveAIConfig } from "@core/modules/ai/config.js";
import {
  beginCall,
  publicModelSnapshot,
  settleCall,
  type AssistantAttributionBase,
} from "@core/modules/ai/usage.js";
import type { DB } from "@db/index.js";
import { openTestDatabase } from "./database.js";
import { pluginServices } from "@core/shared/plugin-services.js";
import { MeilisearchRagProvider } from "@server/services/rag/provider.js";
import { rerankPassages } from "@server/services/ai/rerank.js";
import { createApp } from "@server/app/create-app.js";

let db: DB;
let owner: Actor;
const testPassword = "pw-for-testing";
const attribution: AssistantAttributionBase = {
  version: 1,
  assistantId: "reference.reader",
  assistantVersion: "1.0.0",
  slot: "chat",
  turnAttemptId: "turn-1",
};

beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  owner = {
    ...(await createUser(
      db,
      { login: "owner", displayName: "Owner", password: testPassword },
      { bootstrap: true },
    )),
    admin: 1,
  };
  await saveAIConfig(
    db,
    {
      ...aiDefaults,
      defaultModel: "test",
      vendors: [
        {
          id: "vendor",
          name: "Vendor",
          provider: "compatible",
          baseUrl: "https://model.example.test/v1",
          apiKey: "should-never-leak",
          enabled: true,
        },
      ],
      models: [
        {
          id: "test",
          vendorId: "vendor",
          model: "model",
          alias: "Test",
          enabled: true,
          maxInput: 10000,
          maxOutput: 1000,
          tools: true,
        },
      ],
    },
    0,
  );
});

afterEach(async () => {
  await db.destroy();
});

it("stores external attribution per provider attempt while preserving old usage fields", async () => {
  const first = await beginCall(
    db,
    owner.id,
    "test",
    null,
    10,
    10,
    undefined,
    undefined,
    attribution,
  );
  const second = await beginCall(
    db,
    owner.id,
    "test",
    null,
    10,
    10,
    undefined,
    undefined,
    attribution,
  );
  expect(first.id).not.toBe(second.id);
  const rows = await db
    .selectFrom("ai_calls")
    .select(["id", "model_snapshot"])
    .orderBy("created_at")
    .execute();
  const snapshots = rows.map((row) => JSON.parse(row.model_snapshot));
  expect(snapshots[0].assistantAttribution).toMatchObject(attribution);
  expect(snapshots[1].assistantAttribution).toMatchObject(attribution);
  expect(snapshots[0].assistantAttribution.providerAttemptId).not.toBe(
    snapshots[1].assistantAttribution.providerAttemptId,
  );
  await settleCall(db, first.id, { input: 1, output: 1, cached: 0 });
  await settleCall(db, second.id, null);
});

it("keeps attribution out of public usage responses and integration facts", async () => {
  const call = await beginCall(
    db,
    owner.id,
    "test",
    null,
    10,
    10,
    undefined,
    undefined,
    attribution,
  );
  await settleCall(db, call.id, {
    input: 1,
    output: 1,
    raw: { providerAttemptId: "private" },
  });
  const pending = await db
    .selectFrom("pending_integration_events")
    .select("payload")
    .where("type", "=", "ai.usage.recorded")
    .executeTakeFirstOrThrow();
  expect(pending.payload).not.toContain("assistantAttribution");
  expect(pending.payload).not.toContain("providerAttemptId");
});

it("does not add attribution to the ai.call policy facts", async () => {
  const facts: Record<string, unknown>[] = [];
  pluginServices(db).policies.set("capture", {
    id: "capture",
    async check(input) {
      if (input.action === "ai.call") facts.push(input.facts);
    },
  });
  const call = await beginCall(
    db,
    owner.id,
    "test",
    null,
    10,
    10,
    undefined,
    undefined,
    attribution,
  );
  expect(facts).toHaveLength(1);
  expect(JSON.stringify(facts[0])).not.toContain("assistantAttribution");
  await settleCall(db, call.id, null);
});

it("rejects malformed attribution before reserving a call", async () => {
  await expect(
    beginCall(db, owner.id, "test", null, 10, 10, undefined, undefined, {
      ...attribution,
      slot: "unknown",
    } as never),
  ).rejects.toThrow("invalid assistant attribution");
  expect(await db.selectFrom("ai_calls").select("id").execute()).toEqual([]);
});

it("passes external attribution to indirect embedding and rerank attempts", async () => {
  const runtimeAttribution = { ...attribution, slot: "embedding" as const };
  const queryVector = vi.fn(async () => [0.1, 0.2]);
  const ragProvider = new MeilisearchRagProvider({
    host: {
      query: vi.fn(async () => ({ items: [], failures: [] })),
    } as never,
    config: async () =>
      ({
        generation: 1,
        chunk_index_version: "v1",
        ai_min_score: 0,
      }) as never,
    ready: async () => true,
    indexRevision: async () => "1",
    indexedHashes: async () => new Map(),
    generation: {
      run: (_generation: number, fn: () => unknown) => fn(),
    } as never,
    queryVector,
  });
  await ragProvider.search(
    owner,
    {
      query: "needle",
      mode: "ai",
      limit: 2,
      maxChunksPerSource: 1,
      includeNeighbors: false,
    },
    undefined,
    undefined,
    { attribution: runtimeAttribution },
  );
  expect(queryVector).toHaveBeenCalledWith(
    "needle",
    owner,
    undefined,
    runtimeAttribution,
  );

  const ranker = {
    id: "ranker",
    model: "ranker-model",
    alias: "Ranker",
    enabled: true,
    vendorId: "vendor",
    tools: false,
    rerank: true,
    maxInput: 10000,
    maxOutput: 1000,
  };
  await saveAIConfig(
    db,
    {
      ...aiDefaults,
      vendors: [
        {
          id: "vendor",
          name: "Vendor",
          provider: "compatible",
          baseUrl: "https://model.example.test/v1",
          apiKey: "test-key",
          enabled: true,
        },
      ],
      models: [ranker],
    },
    1,
  );
  await db
    .updateTable("search_settings")
    .set({ enabled: 1, rag_enabled: 1, rerank_model_id: ranker.id })
    .where("id", "=", "system")
    .execute();
  await rerankPassages(
    db,
    {
      userId: owner.id,
      modelId: ranker.id,
      query: "needle",
      documents: ["one", "two"],
      attribution: { ...attribution, slot: "rerank" },
    },
    async () =>
      Response.json({
        results: [
          { index: 1, relevance_score: 0.9 },
          { index: 0, relevance_score: 0.1 },
        ],
      }),
  );
  const rows = await db
    .selectFrom("ai_calls")
    .select("model_snapshot")
    .execute();
  const rerankSnapshot = rows
    .map((row) => JSON.parse(row.model_snapshot))
    .find((snapshot) => snapshot.callKind === "rerank");
  expect(rerankSnapshot.assistantAttribution).toMatchObject({
    assistantId: attribution.assistantId,
    slot: "rerank",
  });
});

it("projects model snapshots without internal external-assistant attribution", () => {
  const snapshot = {
    id: "test",
    displayName: "Test",
    callKind: "chat",
    usageRates: { input: 1, output: 1, image: 1 },
    assistantAttribution: {
      ...attribution,
      providerAttemptId: "provider-1",
    },
    credentialRef: "encrypted-secret",
    apiKey: "secret",
    baseUrl: "https://private.example.test/v1",
  };
  const publicSnapshot = publicModelSnapshot(snapshot);
  expect(publicSnapshot).toEqual({
    id: "test",
    displayName: "Test",
    callKind: "chat",
    usageRates: { input: 1, output: 1, image: 1 },
  });
  expect(JSON.stringify(publicSnapshot)).not.toContain("assistantAttribution");
  expect(JSON.stringify(publicSnapshot)).not.toContain("secret");
});

it("keeps assistant attribution out of the public admin usage HTTP response", async () => {
  const origin = "http://localhost:39211";
  const app = await createApp(db, {
    origin,
    ai: { memory: { driver: "sqlite", url: ":memory:" } },
  });
  try {
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { origin, host: "localhost:39211" },
      payload: { login: "owner", password: testPassword },
    });
    const cookie = String(login.headers["set-cookie"]).split(";")[0]!;
    const call = await beginCall(
      db,
      owner.id,
      "test",
      null,
      10,
      10,
      undefined,
      undefined,
      attribution,
    );
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/admin/ai/usage",
      headers: { origin, host: "localhost:39211", cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(JSON.stringify(response.json())).not.toContain(
      "assistantAttribution",
    );
    await settleCall(db, call.id, null);
  } finally {
    await app.close();
  }
});

it("keeps malformed historical model snapshots from breaking admin usage", async () => {
  const origin = "http://localhost:39212";
  const app = await createApp(db, {
    origin,
    ai: { memory: { driver: "sqlite", url: ":memory:" } },
  });
  try {
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { origin, host: "localhost:39212" },
      payload: { login: "owner", password: testPassword },
    });
    const cookie = String(login.headers["set-cookie"]).split(";")[0]!;
    const call = await beginCall(db, owner.id, "test", null, 10, 10);
    await db
      .updateTable("ai_calls")
      .set({ model_snapshot: "not-json" })
      .where("id", "=", call.id)
      .execute();
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/admin/ai/usage",
      headers: { origin, host: "localhost:39212", cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().calls[0].model_snapshot).toEqual({});
  } finally {
    await app.close();
  }
});
