import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createSearchHost } from "@smartdoca/search-host";
import {
  MeilisearchSearchProvider,
  SearchRequestError,
} from "@server/services/search/meilisearch-provider.js";
import { expect, it } from "vitest";

// Run on an isolated, disposable local Meilisearch instance. Only the
// indexes created by this test's random namespace may be deleted.
const endpoint = process.env.DOCA_TEST_MEILISEARCH_URL;
it.runIf(endpoint)(
  "rebuilds a live chunk index, overfetches after ACL checks and retains vectors on ACL changes",
  async () => {
    if (!endpoint || !/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint))
      throw new Error("Use an isolated loopback Meilisearch instance");
    const config = { endpoint, index_name: "test_" + randomUUID() };
    const created = new Set<string>();
    async function request(
      _config: typeof config,
      path: string,
      method = "GET",
      body?: unknown,
    ) {
      const response = await fetch(endpoint + path, {
        method,
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok)
        throw new SearchRequestError(response.status, await response.text());
      return response.json();
    }
    async function waitTask(_config: typeof config, task: { taskUid: number }) {
      for (let i = 0; i < 500; i++) {
        const result = await request(config, "/tasks/" + task.taskUid);
        if (result.status === "succeeded") return;
        if (["failed", "canceled"].includes(result.status))
          throw new Error(JSON.stringify(result.error));
        await delay(20);
      }
      throw new Error("Meilisearch task timeout");
    }
    const provider = new MeilisearchSearchProvider({
      config: async () => config,
      request: async (c, path, method, body: any) => {
        const response = await request(c, path, method, body);
        if (path === "/indexes" && method === "POST") {
          expect(body.uid.startsWith(config.index_name + "__")).toBe(true);
          created.add(body.uid);
        }
        return response;
      },
      waitTask,
      dimensions: async () => 2,
    });
    const host = createSearchHost(provider, { rebuildBatchSize: 500 });
    const descriptor = {
      pluginId: "doca.documents",
      sourceId: "chunks",
      schemaVersion: 1,
      renderer: { kind: "chunk" },
    };
    let checked = 0;
    const reader = 'reader_ids IN ["member"]';
    const chunks = Array.from({ length: 1504 }, (_, i) => ({
      id: "chunk" + i,
      text: "topic",
      metadata: {
        source_id: "doc" + Math.floor(i / 2),
        source_kind: "document",
        parent_key: "p" + Math.floor(i / 2),
        reader_ids: ["member"],
        acl_hash: "before",
        content_hash: "h",
        _vectors: { default: { embeddings: [[1, 0]], regenerate: false } },
      },
    }));
    host.registry.register({
      descriptor,
      projections: () => chunks,
      prepareQuery: () => ({
        query: "topic",
        filter: [reader],
        limit: 100,
        overfetch: true,
      }),
      authorize: ({ candidateIds }) => {
        checked += candidateIds.length;
        return checked > 1500 ? candidateIds : [];
      },
      hydrate: ({ ids }) => new Map(ids.map((id) => [id, id])),
    });
    const alias = host.indexNames(descriptor).alias;
    provider.bindAlias(alias, descriptor);
    const physical = config.index_name + "__" + alias;
    try {
      const rebuild = {
        source: descriptor,
        context: null,
        retainPrevious: true,
      };
      await host.rebuild(rebuild);
      const result = await host.query({
        query: "topic",
        context: null,
        limit: 2,
      });
      expect(result.failures).toEqual([]);
      expect(result.items.length).toBe(2);
      expect(checked).toBe(1504);
      expect(
        await provider.sourceChunks(alias, "document", "doc0"),
      ).toHaveLength(2);
      expect(await provider.listDocuments(alias, 0, 5)).toMatchObject({
        total: 1504,
      });
      await host.upsertProjections({
        source: descriptor,
        projections: [
          {
            id: "chunk0",
            text: "topic",
            metadata: { reader_ids: ["revoked"], acl_hash: "after" },
          },
        ],
      });
      expect(
        await request(
          config,
          "/indexes/" + physical + "/documents/chunk0?retrieveVectors=true",
        ),
      ).toMatchObject({
        acl_hash: "after",
        _vectors: { default: { embeddings: [[1, 0]], regenerate: false } },
      });
      const hybrid = await provider.queryIndex(alias, {
        query: "unmatched",
        filter: ['reader_ids IN ["revoked"]'],
        distinct: "parent_key",
        vector: [1, 0],
        limit: 10,
      });
      expect(hybrid.map((hit) => hit.id)).toEqual(["chunk0"]);
      await host.deleteProjections({
        source: descriptor,
        documentIds: ["chunk0"],
      });
      expect(
        await provider.sourceChunks(alias, "document", "doc0"),
      ).toMatchObject([{ id: "chunk1" }]);
      const next = await host.rebuild(rebuild);
      expect(next.previousIndex).toBeDefined();
      expect(await provider.resolveAlias(alias)).toBe(alias);
      expect(
        await provider.listDocuments(next.previousIndex!, 0, 5),
      ).toMatchObject({ total: 1503 });
      expect(
        await provider.sourceChunks(alias, "document", "doc0"),
      ).toMatchObject([{ id: "chunk1" }]);
    } finally {
      await host.dispose();
      for (const uid of created) {
        try {
          await request(config, "/indexes/" + uid);
          await waitTask(
            config,
            await request(config, "/indexes/" + uid, "DELETE"),
          );
        } catch (error) {
          if (!(error instanceof SearchRequestError && error.status === 404))
            throw error;
        }
      }
    }
  },
  60_000,
);
