import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import Fastify from "fastify";
import { expect, it } from "vitest";
import { createContent } from "@core/workflows/resources.js";
import { chunkSearchSource } from "@server/services/search/chunk-source.js";
import { registerSearch } from "@server/routes/search.js";
import { openTestDatabase } from "./database.js";
import {
  addFileCopies,
  addSearchUsers,
  resource,
} from "./fixtures/chunk-sources.js";

const endpoint = process.env.TEST_DOCA_CHUNK_MEILI;
const owner = { id: "u", display_name: "U", admin: 1 };
const reader = { id: "guest", display_name: "Guest", admin: 0 };

async function eventually(check: () => Promise<boolean>, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  do {
    if (await check()) return;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error("Timed out waiting for the local search worker");
}

it.runIf(endpoint)(
  "queries a live chunk alias with over 1,500 sources, honors current ACLs and keeps file copies separate",
  async () => {
    if (!endpoint || !/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint))
      throw new Error("Use a disposable loopback Meilisearch instance");
    const indexName = "test_" + randomUUID();
    const created = new Set<string>();
    const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
    const app = Fastify();
    const traced: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin !== endpoint) throw new Error("Unexpected search origin");
      const create = url.pathname === "/indexes" && init?.method === "POST";
      const uid = create ? String(JSON.parse(String(init?.body)).uid) : "";
      if (create && !uid.startsWith(indexName + "__"))
        throw new Error("Unexpected index namespace");
      const res = await fetch(input, { ...init, redirect: "error" });
      if (create && res.ok) created.add(uid);
      return res;
    };
    try {
      await addSearchUsers(db);
      await db
        .updateTable("users")
        .set({ admin: 1 })
        .where("id", "=", owner.id)
        .execute();
      await addFileCopies(db);
      await db
        .updateTable("file_items")
        .set({ name: "sapphire.txt" })
        .where("id", "=", "f")
        .execute();
      await db
        .updateTable("file_items")
        .set({ name: "opal.txt" })
        .where("id", "=", "g")
        .execute();
      // No knowledge chunks or precomputed document states yet. The last entry
      // sorts behind all other candidates by update time.
      for (let page = 0; page < 15; page++) {
        const docs = Array.from({ length: 100 }, (_, i) => ({
          ...resource(
            "bulk" + String(page * 100 + i).padStart(4, "0"),
            "Cold source " + (page * 100 + i),
          ),
          visibility: "invited" as const,
        }));
        await db.insertInto("resources").values(docs).execute();
      }
      await db
        .insertInto("resources")
        .values([
          {
            ...resource("tail", "Zephyrstone"),
            visibility: "invited",
            updated_at: "2020-01-01T00:00:00.000Z",
          },
          { ...resource("protected", "Latticewind"), visibility: "invited" },
        ])
        .execute();
      const service = await registerSearch(app, db, () => owner, {
        allowedOrigins: [endpoint],
        fetch: traced,
      });
      const saved = await app.inject({
        method: "PUT",
        url: "/api/v1/admin/search",
        payload: {
          enabled: true,
          endpoint,
          indexName,
          imageRecognitionEnabled: false,
          reconcileIntervalHours: 6,
        },
      });
      expect(saved.statusCode, saved.body).toBe(200);
      await eventually(async () => {
        const response = await app.inject({ url: "/api/v1/admin/search" });
        expect(response.statusCode, response.body).toBe(200);
        const status = response.json();
        if (status.lastError) throw new Error(status.lastError);
        return !status.indexing;
      }, 60_000);
      const tail = await service.search(owner, {
        q: "Zephyrstone",
        mode: "keyword",
      });
      expect(tail.engine).toBe("meilisearch");
      expect(tail.items).toMatchObject([
        { id: "tail", matchedHeading: "Zephyrstone" },
      ]);
      expect(
        await db
          .selectFrom("knowledge_chunks")
          .select("id")
          .where("source_kind", "=", "document")
          .execute(),
      ).toHaveLength(1502);
      expect(
        (
          await service.search(owner, {
            q: "Zephyrstone",
            mode: "keyword",
            format: "canvas",
          })
        ).items,
      ).toEqual([]);
      const files = await service.searchFileChunks(
        owner,
        "sapphire",
        "keyword",
        { scope: "owned" },
      );
      expect(files?.items).toMatchObject([
        { fileId: "f", fileIds: ["f"], objectId: "o" },
      ]);
      expect(await service.searchFileChunks(owner, "opal", "keyword")).toEqual({
        mode: "keyword",
        items: [],
      });
      expect(
        await service.searchFileChunks(reader, "sapphire", "keyword"),
      ).toEqual({ mode: "keyword", items: [] });
      expect(
        await service.searchFileChunks(reader, "opal", "keyword"),
      ).toMatchObject({
        mode: "keyword",
        items: [{ fileId: "g", fileIds: ["g"] }],
      });
      const { id: chunkId } = await db
        .selectFrom("knowledge_chunks")
        .select("id")
        .where("source_id", "=", "protected")
        .executeTakeFirstOrThrow();
      const alias = service.searchHost.indexNames(chunkSearchSource).alias;
      const physical = indexName + "__" + alias;
      expect(created.has(physical)).toBe(true);
      async function indexedAudience() {
        const response = await fetch(
          endpoint + "/indexes/" + physical + "/documents/" + chunkId,
          {
            redirect: "error",
            signal: AbortSignal.timeout(5000),
          },
        );
        expect(response.ok).toBe(true);
        return (await response.json()) as {
          reader_ids: string[];
          acl_hash: string;
          content_hash: string;
        };
      }
      const initial = await indexedAudience();
      expect(initial.reader_ids).toEqual([owner.id]);
      expect(initial.acl_hash).toMatch(/^[a-f0-9]{64}$/);
      const content = createContent(db);
      async function change(role: "reader" | null) {
        const row = await db
          .selectFrom("resources")
          .select("authz_revision")
          .where("id", "=", "protected")
          .executeTakeFirstOrThrow();
        await content.member(owner, "protected", reader.id, {
          role,
          revision: row.authz_revision!,
        });
      }
      async function visibleToReader() {
        const result = await service.search(reader, {
          q: "Latticewind",
          mode: "keyword",
        });
        expect(result.engine).toBe("meilisearch");
        return result.items.map((item) => item.id);
      }
      expect(await visibleToReader()).toEqual([]);
      await change("reader");
      await eventually(async () => {
        await service.drain();
        return (await visibleToReader()).includes("protected");
      });
      expect(
        (
          await service.search(reader, {
            q: "Latticewind",
            mode: "keyword",
            scope: "owned",
          })
        ).items,
      ).toEqual([]);
      const granted = await indexedAudience();
      expect(granted.reader_ids).toContain(reader.id);
      expect(granted.acl_hash).not.toBe(initial.acl_hash);
      expect(granted.content_hash).toBe(initial.content_hash);
      await change(null);
      // The worker has not refreshed this projection yet. The local ACL still wins.
      expect(await visibleToReader()).toEqual([]);
      await eventually(async () => {
        await service.drain();
        const revoked = await indexedAudience();
        return (
          revoked.acl_hash === initial.acl_hash &&
          !revoked.reader_ids.includes(reader.id)
        );
      });
      // Intentionally leave the provider stale while the host filters trash.
      await db
        .updateTable("resources")
        .set({ deleted_at: new Date().toISOString() })
        .where("id", "=", "tail")
        .execute();
      const trashed = await service.search(owner, {
        q: "Zephyrstone",
        mode: "keyword",
      });
      expect(trashed.engine).toBe("meilisearch");
      expect(trashed.items).toEqual([]);
    } finally {
      await app.close();
      await db.destroy();
      for (const uid of created) {
        if (!uid.startsWith(indexName + "__"))
          throw new Error("Unexpected cleanup namespace");
        const deleted = await fetch(
          endpoint + "/indexes/" + encodeURIComponent(uid),
          {
            method: "DELETE",
            redirect: "error",
            signal: AbortSignal.timeout(5000),
          },
        );
        if (deleted.status === 404) continue;
        expect(deleted.ok).toBe(true);
        const task = await deleted.json();
        await eventually(async () => {
          const response = await fetch(endpoint + "/tasks/" + task.taskUid, {
            redirect: "error",
            signal: AbortSignal.timeout(5000),
          });
          const state = await response.json();
          if (
            state.status === "failed" &&
            state.error?.code === "index_not_found"
          )
            return true;
          if (state.status === "failed" || state.status === "canceled")
            throw new Error(JSON.stringify(state.error));
          return state.status === "succeeded";
        });
      }
    }
  },
  120_000,
);
