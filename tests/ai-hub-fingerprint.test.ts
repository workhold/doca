import { createHash, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@db/index.js";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import type { AIModel } from "@core/modules/ai/config.js";
import {
  embeddingEndpointHash,
  embeddingFingerprint,
  embeddingIndexVersion,
  legacyEmbeddingFingerprint,
} from "@core/modules/ai/embeddings.js";
import { addHubEntry, createHubEntry, hubModel } from "@core/modules/ai/hub.js";
import {
  chunkVectorFingerprint,
  createChunkEmbedder,
} from "@server/services/search/chunk-embedder.js";
import { openTestDatabase } from "./database.js";

const origin = "https://vectors.invalid";
const model: AIModel = {
  id: "legacy",
  provider: "openai",
  baseUrl: origin + "/team-a/v1",
  apiKey: randomUUID(),
  alias: "Embedding",
  model: "text-embedding-3-small",
  enabled: true,
  embedding: true,
  maxInput: 4096,
  maxOutput: 1024,
  tools: false,
};
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

it("identifies the actual vector space independently of immutable credentials and billing metadata", () => {
  const fingerprint = embeddingFingerprint(model);
  // Pin the serialized v3 format. A field ordering change also invalidates
  // existing indexes and must be accompanied by a reviewed version change.
  expect(fingerprint).toBe(
    "v3:e58124231f9f1ddf298065380893ff1b5fa0a4ba461d95a899e475cdde513f6b",
  );
  expect(embeddingIndexVersion(fingerprint)).toBe(
    "v3-" + fingerprint.slice(3, 32),
  );
  expect(chunkVectorFingerprint(fingerprint, "h")).toBe(
    "v3:" + sha(fingerprint + "h"),
  );
  expect(
    embeddingFingerprint({
      ...model,
      id: "hub:" + randomUUID(),
      vendorId: randomUUID(),
      baseUrl: "HTTPS://VECTORS.INVALID:443/team-a/v1/",
      embeddingDimensions: 1536,
      embeddingApi: "openai",
      apiKey: randomUUID(),
      alias: "Rotated",
      inputRate: 20,
      outputRate: 4,
    }),
  ).toBe(fingerprint);
  const changes: Partial<AIModel>[] = [
    { baseUrl: origin + "/team-b/v1" },
    { baseUrl: origin + "/Team-a/v1" },
    { baseUrl: "https://other.invalid/team-a/v1" },
    { provider: "compatible", embeddingDimensions: 1536 },
    { gateway: true },
    { model: "same-dimensions", embeddingDimensions: 1536 },
    { embeddingApi: "doubao-multimodal", embeddingDimensions: 1536 },
    { apiVersion: "2026-01-01" },
    { embeddingDimensions: 768 },
  ];
  for (const change of changes)
    expect(embeddingFingerprint({ ...model, ...change })).not.toBe(fingerprint);
});

it("keeps exactly the v2 model and chunk digest encodings and rejects malformed fingerprints", () => {
  const fp = sha(
    JSON.stringify([
      "legacy",
      "openai",
      origin + "/team-a/v1",
      "openai",
      "text-embedding-3-small",
      1536,
    ]),
  );
  expect(legacyEmbeddingFingerprint(model)).toBe(fp);
  expect(embeddingIndexVersion(fp)).toBe("v2-" + fp.slice(0, 28));
  expect(chunkVectorFingerprint(fp, "h")).toBe(sha(fp + "h"));
  expect(embeddingIndexVersion()).toBe("v2-keyword");
  for (const bad of ["", "v3:x", "v4:" + fp, fp.slice(1)]) {
    expect(() => embeddingIndexVersion(bad)).toThrow();
    expect(() => chunkVectorFingerprint(bad, "h")).toThrow();
  }
});

describe("runtime embedding identity", () => {
  const endpoint = "http://localhost:7700";
  const chunk = { id: "one", text: "private source", content_hash: "a" };
  let db: DB, actor: Actor, active: AIModel;
  let sent: string[], beforeResponse: (() => Promise<void>) | undefined;
  const fetcher: typeof fetch = async (_, init) => {
    const body = JSON.parse(String(init?.body));
    sent.push(body.model);
    await beforeResponse?.();
    return Response.json({
      data: body.input.map(() => ({ embedding: [1, 2, 3] })),
      usage: { prompt_tokens: 4 },
    });
  };
  async function add(name: string) {
    const { id } = await addHubEntry(
      db,
      actor.id,
      createHubEntry.parse({
        source: "direct",
        provider: "compatible",
        origin,
        basePath: "/v1",
        apiKey: randomUUID(),
        capabilities: ["embedding"],
        dimensions: 3,
        model: name,
        alias: name,
        inputRate: 2,
      }),
    );
    return hubModel(db, id, "embedding");
  }
  const mark = (chunk_index_version: string | null) =>
    db.updateTable("search_settings").set({ chunk_index_version }).execute();
  beforeEach(async () => {
    vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", origin);
    db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
    actor = {
      ...(await createUser(
        db,
        {
          login: "owner",
          displayName: "Owner",
          password: randomUUID(),
        },
        { bootstrap: true },
      )),
      admin: 1,
    };
    active = await add("current");
    await db
      .insertInto("ai_hub_slots")
      .values({
        slot: "embedding",
        model_id: active.id,
        revision: 2,
        updated_at: new Date().toISOString(),
      })
      .execute();
    await db
      .updateTable("search_settings")
      .set({
        enabled: 1,
        endpoint,
        generation: 7,
        index_name: "doca",
        chunk_index_version: embeddingIndexVersion(
          embeddingFingerprint(active),
        ),
      })
      .execute();
    sent = [];
    beforeResponse = undefined;
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await db.destroy();
  });

  it("reads a matching legacy index in place, isolates caches and rejects stale markers before inference", async () => {
    const index = createChunkEmbedder(db, fetcher);
    const legacy = legacyEmbeddingFingerprint(active);
    const fp = embeddingFingerprint(active);
    expect(await index.queryVector("q", actor)).toEqual([1, 2, 3]);
    await mark(embeddingIndexVersion(legacy));
    expect(await index.modelFingerprint()).toBe(legacy);
    expect(await index.queryVector("q", actor)).toEqual([1, 2, 3]);
    expect(
      await index.embedChunks(
        [{ ...chunk, vector_fingerprint: sha(legacy + "a") }],
        false,
      ),
    ).toEqual(new Map());
    expect(
      (await index.embedChunks([chunk], true)).get("one")?.fingerprint,
    ).toBe(sha(legacy + "a"));
    for (const bad of [
      "v4-unknown",
      "v2-keyword",
      "v2-" + "0".repeat(28),
      "v3-" + "0".repeat(29),
    ]) {
      await mark(bad);
      expect(await index.modelFingerprint()).toBe(fp);
      await expect(index.queryVector("q", actor)).rejects.toThrow();
      await expect(index.embedChunks([chunk], true)).rejects.toThrow();
    }
    expect(sent).toEqual(["current", "current", "current"]);
    await mark(null);
    expect(
      (await index.embedChunks([chunk], true)).get("one")?.fingerprint,
    ).toBe("v3:" + sha(fp + "a"));
    expect(embeddingFingerprint(await add("current"))).toBe(fp);
  });

  async function journal() {
    const now = new Date().toISOString();
    const model = await add("candidate"),
      fp = embeddingFingerprint(model);
    const row = {
      id: randomUUID(),
      status: "building",
      active_key: "system",
      actor_id: actor.id,
      lease_token: randomUUID(),
      lease_until: new Date(Date.now() + 60000).toISOString(),
      old_model_id: active.id,
      old_fingerprint: embeddingFingerprint(active),
      target_model_id: model.id,
      target_fingerprint: fp,
      dimensions: 3,
      target_version: embeddingIndexVersion(fp),
      generation: 7,
      slot_revision: 2,
      endpoint_hash: embeddingEndpointHash(endpoint, "doca"),
      active_index: "active",
      staging_index: "stage",
      retained_index: null,
      swap_task_uid: null,
      validation_json: null,
      swap_confirmed: 0,
      last_error: null,
      created_at: now,
      updated_at: now,
    };
    await db.insertInto("ai_hub_embedding_rebuilds").values(row).execute();
    return row;
  }
  it("uses only a live, authorized candidate lease, charged to the site without switching active reads", async () => {
    const index = createChunkEmbedder(db, fetcher);
    const row = await journal();
    const run = () => index.embedCandidate(row.id, row.lease_token, [chunk]);
    await expect(
      index.embedCandidate(row.id, "wrong", [chunk]),
    ).rejects.toThrow();
    for (const change of [
      { lease_until: new Date(0).toISOString() },
      { status: "verifying" },
      { active_key: null },
      { generation: 8 },
      { slot_revision: 1 },
      { endpoint_hash: sha("other") },
      { dimensions: 2 },
      { target_fingerprint: row.old_fingerprint },
      { target_version: "v2-keyword" },
    ]) {
      await db
        .updateTable("ai_hub_embedding_rebuilds")
        .set({ ...row, ...change })
        .execute();
      await expect(run()).rejects.toThrow();
    }
    expect(sent).toEqual([]);
    await db
      .updateTable("ai_hub_embedding_rebuilds")
      .set({ ...row, status: "draining" })
      .execute();
    const result = await run();
    expect(result.get("one")).toEqual({
      vector: [1, 2, 3],
      fingerprint: "v3:" + sha(row.target_fingerprint + "a"),
    });
    const calls = await db.selectFrom("ai_calls").selectAll().execute();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      user_id: "site:search-index",
      state: "confirmed",
      model_id: row.target_model_id,
      input_tokens: 4,
    });
    expect(JSON.parse(calls[0]!.model_snapshot)).toMatchObject({
      callKind: "embedding",
      usageRates: { input: 2 },
    });
    expect(JSON.stringify(calls)).not.toContain(chunk.text);
    expect(await index.modelFingerprint()).toBe(row.old_fingerprint);
    await index.queryVector("q", actor);
    expect(sent).toEqual(["candidate", "current"]);
    await db
      .updateTable("users")
      .set({ admin: 0 })
      .where("id", "=", actor.id)
      .execute();
    await expect(run()).rejects.toThrow();
    expect(sent).toHaveLength(2);
  });

  it("pauses writes before swap and refuses cached or in-flight queries once a swap becomes possible", async () => {
    const index = createChunkEmbedder(db, fetcher);
    await journal();
    const phase = (status: string) =>
      db.updateTable("ai_hub_embedding_rebuilds").set({ status }).execute();
    await phase("draining");
    await expect(index.embedChunks([chunk], true)).rejects.toMatchObject({
      status: 409,
    });
    expect(await index.queryVector("cached", actor)).toEqual([1, 2, 3]);
    beforeResponse = async () => {
      await phase("swapping");
    };
    await expect(index.queryVector("in-flight", actor)).rejects.toMatchObject({
      status: 409,
    });
    await phase("ambiguous");
    await expect(index.queryVector("cached", actor)).rejects.toMatchObject({
      status: 409,
    });
    expect(sent).toEqual(["current", "current"]);
  });

  it.each([1, 33])(
    "discards %i chunks and stops later batches when the lease is lost during inference",
    async (length) => {
      const index = createChunkEmbedder(db, fetcher);
      const row = await journal();
      beforeResponse = async () => {
        await db
          .updateTable("ai_hub_embedding_rebuilds")
          .set({ lease_token: randomUUID() })
          .execute();
      };
      const batch = Array.from({ length }, (_, i) => ({
        ...chunk,
        id: String(i),
      }));
      await expect(
        index.embedCandidate(row.id, row.lease_token, batch),
      ).rejects.toThrow();
      expect(sent).toEqual(["candidate"]);
      const call = await db
        .selectFrom("ai_calls")
        .selectAll()
        .executeTakeFirstOrThrow();
      expect(call.state).toBe("confirmed");
    },
  );
});
