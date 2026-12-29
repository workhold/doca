import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { it, expect, vi } from "vitest";
import { aiDefaults, saveAIConfig } from "@core/modules/ai/config.js";
import { enqueueProjection } from "@core/modules/automation/jobs.js";
import { registerSearch } from "@server/routes/search.js";
import { registerRag } from "@server/routes/rag.js";
import { registerFiles } from "@server/routes/files.js";
import { openTestDatabase } from "./database.js";
import { createChunkMeili } from "./fixtures/chunk-meili.js";
import {
  resource,
  addSearchUsers,
  addFileCopies,
} from "./fixtures/chunk-sources.js";

const live = process.env.TEST_DOCA_CHUNK_MEILI;
const path = "/api/v1/admin/search";
const actor = { id: "u", display_name: "U", admin: 1 };
const settings = {
  id: "local-model",
  alias: "Local",
  vendorId: "local",
  model: "test-embedding",
  enabled: true,
  tools: false,
  maxInput: 8000,
  maxOutput: 32,
  embedding: true,
  embeddingDimensions: 3,
};
const engines = live ? ["fixture", "live"] : ["fixture"];

it.each(engines)(
  "publishes a verified hybrid index, coalesces updates and preserves ACL-only vectors (%s)",
  async (engine) => {
    const endpoint = engine === "live" ? live! : "http://127.0.0.1:7700";
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint))
      throw new Error("Use an isolated loopback instance");
    const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
    const server = Fastify();
    const indexName = "hybrid_" + randomUUID();
    const created = new Set<string>();
    const requests: string[][] = [];
    const mock = createChunkMeili();
    const wire = engine === "live" ? fetch : mock.fetch;
    let rejectWrites = false;
    let staleInventory = false;
    const client: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      if (url.origin === "http://localhost:11434") {
        expect(url.pathname).toBe("/v1/embeddings");
        requests.push(body.input);
        return Response.json({
          data: body.input.map((_: unknown, index: number) => ({
            index,
            embedding: [1, 0, 0],
          })),
          usage: { prompt_tokens: 5 },
        });
      }
      if (url.origin !== endpoint) throw new Error("Unexpected host");
      const create = url.pathname === "/indexes" && init?.method === "POST";
      if (create && !body.uid.startsWith(indexName + "__"))
        throw new Error("Wrong index namespace");
      if (
        rejectWrites &&
        url.pathname.endsWith("/documents") &&
        Array.isArray(body) &&
        body.some((row) => row.source_kind === "document")
      )
        return new Response("failed", { status: 503 });
      const response = await wire(input, { ...init, redirect: "error" });
      if (create && response.ok) created.add(body.uid);
      if (staleInventory && url.pathname.endsWith("/documents") && !body) {
        const page = await response.json();
        for (const row of page.results) row.space_id = "v3:" + "0".repeat(64);
        return Response.json(page);
      }
      return response;
    };
    try {
      await addSearchUsers(db);
      await db
        .updateTable("users")
        .set({ admin: 1 })
        .where("id", "=", "u")
        .execute();
      await addFileCopies(db);
      await db
        .insertInto("resources")
        .values(resource("car", "Automobile"))
        .execute();
      await saveAIConfig(
        db,
        {
          ...aiDefaults,
          display: "real",
          vendors: [
            {
              id: "local",
              name: "Local",
              provider: "ollama",
              baseUrl: "http://localhost:11434/v1",
              apiKey: "",
              enabled: true,
            },
          ],
          models: [settings],
        },
        0,
      );
      await db.schema.dropTable("search_embedding_task").execute();
      await db.schema.dropTable("search_embedding_models").execute();
      const service = await registerSearch(server, db, () => actor, {
        allowedOrigins: [endpoint],
        fetch: client,
      });
      registerRag(
        server,
        db,
        () => actor,
        () => actor,
        service.rag,
      );
      registerFiles(
        server,
        db,
        () => actor,
        undefined,
        undefined,
        service.searchFileChunks,
      );
      const status = async () => (await server.inject({ url: path })).json();
      const wait = async () => {
        await vi.waitFor(
          async () => expect((await status()).indexing).toBe(false),
          { timeout: 30000, interval: 75 },
        );
        return status();
      };
      const saved = await server.inject({
        method: "PUT",
        url: path,
        payload: {
          enabled: true,
          endpoint,
          indexName,
          imageRecognitionEnabled: false,
          reconcileIntervalHours: 6,
        },
      });
      expect(saved.statusCode, saved.body).toBe(200);
      const before = await wait();
      expect(before).toMatchObject({
        lastError: "",
        chunk_index_version: "v2-keyword",
      });
      expect(await service.semanticStatus()).toEqual({ status: "disabled" });
      expect(requests).toHaveLength(0);
      const enabled = await server.inject({
        method: "PUT",
        url: path + "/embeddings",
        payload: {
          modelId: settings.id,
          generation: before.generation,
          aiRevision: 1,
        },
      });
      expect(enabled.statusCode, enabled.body).toBe(200);
      expect(await wait()).toMatchObject({
        lastError: "",
        chunk_index_version: expect.stringMatching(/^v3-[0-9a-f]{29}$/),
      });
      expect(await service.semanticStatus()).toEqual({ status: "ready" });
      const doc = () =>
        db
          .selectFrom("knowledge_chunks")
          .selectAll()
          .where("source_id", "=", "car")
          .executeTakeFirstOrThrow();
      const initial = await doc();
      expect(initial.vector_fingerprint).toMatch(/^v3:[a-f0-9]{64}$/);
      if (engine === "fixture") {
        const indexed = [...mock.indexes.values()]
          .map((index) => index.get(initial.id))
          .find(Boolean);
        expect(indexed.space_id).toMatch(/^v3:[a-f0-9]{64}$/);
        expect(indexed.vector_fingerprint).toBe(initial.vector_fingerprint);
      }
      expect(
        (await service.search(actor, { q: "vehicle", mode: "keyword" })).items,
      ).toHaveLength(0);
      const result = await service.search(actor, { q: "vehicle", mode: "ai" });
      expect(result).toMatchObject({
        mode: "ai",
        engine: "meilisearch",
        items: [
          {
            id: "car",
            matchedHeading: "Automobile",
            matchedAnchor: expect.any(String),
          },
        ],
      });
      const file = await server.inject({
        url: "/api/v1/files/search?q=vehicle&mode=ai",
      });
      expect(file.statusCode, file.body).toBe(200);
      expect(file.json().mode).toBe("ai");
      expect(file.json().notice).toBeUndefined();
      expect(file.json().items).toMatchObject([
        {
          id: "f",
          matchedHeading: expect.any(String),
          matchedAnchor: expect.any(String),
        },
      ]);
      expect(file.body).not.toContain('"id":"g"');
      const empty = await server.inject({
        url: "/api/v1/files/search?q=vehicle&mode=ai&ownerIds=" + randomUUID(),
      });
      expect(empty.json()).toEqual({ mode: "ai", items: [] });
      const toggle = await server.inject({
        method: "PUT",
        url: path + "/rag",
        payload: { enabled: true },
      });
      expect(toggle.statusCode, toggle.body).toBe(200);
      const passages = await server.inject({
        method: "POST",
        url: "/api/v1/rag/retrieve",
        payload: { query: "vehicle", mode: "ai", sourceKind: "document" },
      });
      expect(passages.statusCode, passages.body).toBe(200);
      expect(passages.json().items).toMatchObject([
        {
          sourceId: "car",
          text: "Automobile",
          anchor: { content_hash: initial.content_hash },
          score: expect.any(Number),
        },
      ]);
      expect(requests.filter((q) => q.includes("vehicle"))).toHaveLength(1);
      const calls = requests.length;
      const enqueue = async () => {
        await enqueueProjection(db, "search", "car", { resourceId: "car" });
        await service.drain();
      };
      const flush = async () => {
        await db
          .updateTable("projection_jobs")
          .set({ available_at: new Date(0).toISOString() })
          .where("kind", "=", "search-chunk")
          .execute();
        await service.drain();
      };
      await db
        .updateTable("resources")
        .set({ visibility: "invited" })
        .where("id", "=", "car")
        .execute();
      await enqueue();
      await flush();
      await vi.waitFor(
        async () =>
          expect((await doc()).acl_hash).not.toEqual(initial.acl_hash),
        { timeout: 5000 },
      );
      expect((await doc()).vector_fingerprint).toBe(initial.vector_fingerprint);
      expect(requests.length).toBe(calls);
      for (const title of ["Draft", "Published"]) {
        await db
          .updateTable("resources")
          .set({ title })
          .where("id", "=", "car")
          .execute();
        await enqueue();
      }
      expect(requests.length).toBe(calls);
      await flush();
      // A changed body clears the old fingerprint before the provider has
      // acknowledged its write. Wait for the new receipt, not the cleared row.
      await vi.waitFor(
        async () => {
          const current = await doc();
          expect(current.vector_fingerprint).toBeTruthy();
          expect(current.vector_fingerprint).not.toEqual(
            initial.vector_fingerprint,
          );
          expect(current.vector_synced_at).toBeTruthy();
        },
        { timeout: 5000 },
      );
      expect(requests.slice(calls)).toEqual([["Published"]]);
      const published = await doc();
      expect(published.vector_fingerprint).toBeTruthy();
      expect(published.vector_synced_at).toBeTruthy();
      rejectWrites = true;
      await server.inject({ method: "POST", url: path + "/reindex" });
      const failed = await wait();
      expect(failed.lastError).toBeTruthy();
      expect(failed.chunk_index_version).toBeNull();
      expect((await doc()).vector_fingerprint).toBe(
        published.vector_fingerprint,
      );
      expect(
        await service.search(actor, { q: "Published", mode: "keyword" }),
      ).toMatchObject({ engine: "database", items: [{ id: "car" }] });
      rejectWrites = false;
      if (engine === "fixture") {
        // An equally large index from another space must never become ready.
        staleInventory = true;
        await server.inject({ method: "POST", url: path + "/reindex" });
        expect(await wait()).toMatchObject({
          lastError: expect.stringMatching(/.+/),
          chunk_index_version: null,
        });
        staleInventory = false;
      }
      await server.inject({ method: "POST", url: path + "/reindex" });
      expect((await wait()).lastError).toBe("");
      expect(
        await service.search(actor, { q: "vehicle", mode: "ai" }),
      ).toMatchObject({ engine: "meilisearch", items: [{ id: "car" }] });
      if (engine === "fixture") {
        // A matching content digest and vector receipt cannot make a remote
        // chunk from a different vector space safe to reuse.
        const active = [...mock.indexes.entries()].find(
          ([uid, index]) => uid.endsWith("__current") && index.has(initial.id),
        )![1];
        const expected = active.get(initial.id).space_id;
        active.get(initial.id).space_id = "v3:" + "0".repeat(64);
        const beforeRepair = requests.length;
        await enqueue();
        await flush();
        await vi.waitFor(() =>
          expect(active.get(initial.id).space_id).toBe(expected),
        );
        expect(requests.slice(beforeRepair)).toEqual([["Published"]]);
        // Unknown formats must remain intact for an explicit recovery decision.
        const attempts = requests.length;
        const indexes = [...mock.indexes.keys()];
        await db
          .updateTable("search_settings")
          .set({ chunk_index_version: "v4-unknown" })
          .execute();
        await service.drain();
        await wait();
        expect((await status()).chunk_index_version).toBe("v4-unknown");
        expect([...mock.indexes.keys()]).toEqual(indexes);
        expect(requests).toHaveLength(attempts);
      }
    } finally {
      await server.close();
      await db.destroy();
      if (engine === "live")
        for (const uid of created)
          await fetch(endpoint + "/indexes/" + encodeURIComponent(uid), {
            method: "DELETE",
            redirect: "error",
          });
    }
  },
  90000,
);
