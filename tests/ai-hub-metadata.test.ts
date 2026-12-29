import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DB } from "@db/index.js";
import {
  hubMetadata,
  refreshHubMetadata,
} from "@server/services/ai/hub-metadata.js";
import { openTestDatabase } from "./database.js";

let db: DB;
beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db.destroy();
});

const fixture = {
  openai: {
    id: "openai",
    api: "https://untrusted.example/api",
    models: {
      "embed-one": {
        id: "embed-one",
        type: "embedding",
        tool_call: false,
        modalities: { input: ["text"], output: ["text"] },
        limit: { context: 8021 },
      },
      "chat-one": {
        id: "chat-one",
        tool_call: true,
        description: "never-store-this",
        modalities: { input: ["text", "image"], output: ["text"] },
        limit: { context: 12000 },
      },
    },
  },
};
const good = async () => Response.json(fixture);
const saved = () =>
  db
    .selectFrom("ai_hub_catalog")
    .selectAll()
    .where("id", "=", "models.dev")
    .executeTakeFirstOrThrow();

it("ships advisory labels without creating model settings, database rows or making network calls", async () => {
  const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error());
  const snapshot = await hubMetadata(db);
  expect(network).not.toHaveBeenCalled();
  expect(snapshot).toMatchObject({
    source: "models.dev",
    provenance: "bundled",
    revision: 0,
  });
  expect(snapshot.models).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        provider: "openai",
        model: "text-embedding-3-small",
        capabilities: ["embedding"],
      }),
      expect.objectContaining({
        provider: "compatible",
        model: "BAAI/bge-reranker-v2-m3",
        capabilities: ["rerank"],
      }),
      expect.objectContaining({
        provider: "anthropic",
        model: "claude-sonnet-4-6",
        capabilities: ["chat", "vision", "search_summary"],
      }),
    ]),
  );
  expect(snapshot.payloadHash).toEqual(
    createHash("sha256").update(JSON.stringify(snapshot.models)).digest("hex"),
  );
  expect(await db.selectFrom("ai_hub_catalog").selectAll().execute()).toEqual(
    [],
  );
});

it("refreshes only the HTTPS metadata endpoint, strips untrusted fields and never activates a model", async () => {
  const upstream = vi.fn<typeof fetch>(good);
  const next = await refreshHubMetadata(db, 0, upstream);
  expect(upstream).toHaveBeenCalledWith(
    "https://models.dev/api.json",
    expect.objectContaining({
      redirect: "error",
      signal: expect.any(AbortSignal),
    }),
  );
  expect(upstream.mock.calls[0]?.[1]?.headers).toBeUndefined();
  expect(next).toMatchObject({
    revision: 1,
    provenance: "refresh",
    status: "verified",
  });
  expect(next.models).toMatchObject([
    {
      provider: "openai",
      model: "chat-one",
      capabilities: ["chat", "vision", "search_summary"],
      tools: true,
      context: 12000,
    },
    {
      provider: "openai",
      model: "embed-one",
      capabilities: ["embedding"],
      tools: false,
      context: 8021,
    },
  ]);
  expect(await hubMetadata(db)).toEqual(next);
  const row = await saved();
  expect(row.credential_ref).toBeNull();
  expect(JSON.stringify([row, next])).not.toMatch(
    /never-store-this|untrusted\.example/,
  );
  expect(await db.selectFrom("ai_hub_slots").selectAll().execute()).toEqual([]);
  expect(
    await db.selectFrom("ai_hub_credentials").selectAll().execute(),
  ).toEqual([]);
});

it("keeps the offline fallback on a first failure, then allows recovery and reports expiry without writes", async () => {
  const pinned = await hubMetadata(db);
  const stale = await refreshHubMetadata(db, 0, async () => {
    throw new Error("upstream failure");
  });
  expect(stale).toEqual({ ...pinned, status: "stale", revision: 1 });
  const next = await refreshHubMetadata(db, 1, good);
  expect(next).toMatchObject({
    status: "verified",
    revision: 2,
    provenance: "refresh",
  });
  vi.spyOn(Date, "now").mockReturnValue(Date.parse(next.expiresAt) + 1);
  expect(await hubMetadata(db)).toEqual({ ...next, status: "stale" });
  expect((await saved()).status).toEqual("verified");
});

it("keeps the last verified payload on upstream errors, invalid content, partial records and oversized bodies", async () => {
  const snapshot = await refreshHubMetadata(db, 0, good);
  const { payload, fetched_at } = await saved();
  let revision = snapshot.revision;
  for (const response of [
    new Response("private-upstream-error", { status: 502 }),
    new Response("not-json"),
    Response.json({}),
    Response.json({
      openai: {
        ...fixture.openai,
        models: { ...fixture.openai.models, injected: {} },
      },
    }),
    Response.json(fixture, { headers: { "Content-Length": "100000000" } }),
    new Response(new Uint8Array(16 * 1024 * 1024 + 1)),
  ]) {
    const stale = await refreshHubMetadata(db, revision, async () => response);
    revision++;
    expect(stale).toEqual({ ...snapshot, revision, status: "stale" });
    expect(await saved()).toMatchObject({
      payload,
      fetched_at,
      status: "stale",
    });
  }
});

it("rejects stale and racing writers even if a slower response is a failure", async () => {
  const late = async () => {
    await refreshHubMetadata(db, 0, good);
    return new Response(null, { status: 503 });
  };
  await expect(refreshHubMetadata(db, 0, late)).rejects.toMatchObject({
    status: 409,
  });
  const never = vi.fn<typeof fetch>(good);
  await expect(refreshHubMetadata(db, 0, never)).rejects.toMatchObject({
    status: 409,
  });
  expect(never).not.toHaveBeenCalled();
  expect(await hubMetadata(db)).toMatchObject({
    revision: 1,
    status: "verified",
  });
  const race = await Promise.allSettled([
    refreshHubMetadata(db, 1, good),
    refreshHubMetadata(db, 1, good),
  ]);
  expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(race).toContainEqual(
    expect.objectContaining({
      status: "rejected",
      reason: expect.objectContaining({ status: 409 }),
    }),
  );
});

it("refuses to serve corrupt persisted metadata or expose its content", async () => {
  await refreshHubMetadata(db, 0, good);
  await db
    .updateTable("ai_hub_catalog")
    .set({ payload: '{"secret":"test-secret"}' })
    .where("id", "=", "models.dev")
    .execute();
  await expect(hubMetadata(db)).rejects.toMatchObject({
    status: 500,
    message: expect.not.stringContaining("test-secret"),
  });
});

it("only suggests hints supported by a Doca adapter and never accepts directory traversal as a model ID", async () => {
  const google = {
    id: "google",
    models: { "embed-one": fixture.openai.models["embed-one"] },
  };
  const filtered = await refreshHubMetadata(db, 0, async () =>
    Response.json({ ...fixture, google }),
  );
  expect(filtered.status).toBe("verified");
  expect(filtered.models.map((x) => x.provider)).toEqual(["openai", "openai"]);
  const injected = "../private";
  const bad = await refreshHubMetadata(db, 1, async () =>
    Response.json({
      openai: {
        ...fixture.openai,
        models: {
          ...fixture.openai.models,
          [injected]: { ...fixture.openai.models["chat-one"], id: injected },
        },
      },
    }),
  );
  expect(bad.status).toBe("stale");
  expect(bad.models).toEqual(filtered.models);
});
