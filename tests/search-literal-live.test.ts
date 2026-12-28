import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createUser } from "@core/modules/identity/passwords.js";
import { createApp } from "@server/app/create-app.js";
import { storageRuntime } from "@server/adapters/storage.js";
import { waitForSearchTask } from "@server/services/search/wait-task.js";
import { openTestDatabase } from "./database.js";
import { createChunkMeili } from "./fixtures/chunk-meili.js";

const live = process.env.TEST_DOCA_CHUNK_MEILI;
const engines = live
  ? ["database", "fixture", "live"]
  : ["database", "fixture"];
const host = "localhost:39722";
const origin = "http://" + host;
const cases = [
  ["Customer profile", "Customer profile.txt", ["profile", "customer profile"]],
  [
    "Password reset policy",
    "Password reset policy.txt",
    ["password", "reset policy"],
  ],
  // The third file has no query terms in its name, only in its extracted body.
  ["Excellent feedback", "Survey.txt", ["excellent", "feedback"]],
] as const;

function mcpClient(app: Awaited<ReturnType<typeof createApp>>, token: string) {
  return async function rpc(name: string, args: object) {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: {
        host,
        authorization: "Bearer " + token,
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      payload: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      },
    });
    expect(response.statusCode).toBe(200);
    const { result } = response.json();
    expect(result.isError, response.body).not.toBe(true);
    return result.structuredContent.result;
  };
}

async function cleanIndexes(endpoint: string, indexName: string) {
  const options = {
    redirect: "error" as const,
    signal: AbortSignal.timeout(10_000),
  };
  const indexes = await (
    await fetch(endpoint + "/indexes?limit=1000", options)
  ).json();
  for (const { uid } of indexes.results) {
    if (!uid.startsWith(indexName + "__")) continue;
    const response = await fetch(
      endpoint + "/indexes/" + encodeURIComponent(uid),
      {
        ...options,
        method: "DELETE",
      },
    );
    expect(response.ok).toBe(true);
    await waitForSearchTask(
      await response.json(),
      async (path) => (await fetch(endpoint + path, options)).json(),
      () => false,
    );
  }
}

it.each(engines)(
  "preserves #319 queries across document, file, MCP and passage searches (%s)",
  async (engine) => {
    const endpoint = engine === "live" ? live! : "http://127.0.0.1:7700";
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint))
      throw new Error("Use a disposable loopback instance");
    const indexName = "literal_" + randomUUID();
    const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
    const credentials = { login: "search319", password: randomUUID() };
    await createUser(
      db,
      { ...credentials, displayName: "Search" },
      { bootstrap: true },
    );
    const noModel = vi.fn(async () => {
      throw new Error("Unexpected model request");
    });
    const app = await createApp(db, {
      origin,
      storage: storageRuntime(),
      search: {
        allowedOrigins: [endpoint],
        fetch: engine === "live" ? fetch : createChunkMeili().fetch,
        modelFetch: noModel,
      },
      ai: {
        memory: { driver: "sqlite", url: ":memory:" },
        fetch: noModel,
        imageFetch: noModel,
      },
    });
    let cookie = "";
    async function api(
      method: "GET" | "POST" | "PUT",
      path: string,
      payload?: object,
    ) {
      const response = await app.inject({
        method,
        url: "/api/v1" + path,
        headers: {
          host,
          origin,
          cookie,
          ...(Buffer.isBuffer(payload)
            ? { "content-type": "application/octet-stream" }
            : {}),
        },
        payload,
      });
      expect(response.statusCode, path + " " + response.body).toBe(200);
      if (response.headers["set-cookie"])
        cookie = String(response.headers["set-cookie"]).split(";")[0]!;
      return response.json();
    }

    const upload = (name: string, body: string) =>
      api(
        "POST",
        "/files/items?filename=" + encodeURIComponent(name),
        Buffer.from(body),
      );

    try {
      await api("POST", "/auth/login", credentials);
      for (const [title, filename] of cases) {
        await api("POST", "/resources", {
          title,
          kind: "document",
          format: "markdown",
          markdown: "# " + title,
        });
        const file = await upload(filename, title);
        if (filename === "Survey.txt") {
          const extract = {
            status: "ready",
            error: null,
            updated_at: new Date().toISOString(),
            result: JSON.stringify({ parts: [{ type: "text", text: title }] }),
          };
          await db
            .insertInto("file_extracts")
            .values({ storage_object_id: file.storage_object_id, ...extract })
            .onConflict((c) =>
              c.column("storage_object_id").doUpdateSet(extract),
            )
            .execute();
        }
      }
      // These decoys must not match words that used to be reduced to pass and lent.
      for (const [title, format] of [
        ["Boarding pass", "rich_text"],
        ["Lent budget", "spreadsheet"],
      ] as const) {
        await api("POST", "/resources", { title, kind: "document", format });
        await upload(title + ".txt", title);
      }

      if (engine !== "database") {
        await api("PUT", "/admin/search", {
          enabled: true,
          endpoint,
          indexName,
          imageRecognitionEnabled: false,
          reconcileIntervalHours: 6,
        });
        await vi.waitFor(
          async () => {
            const { indexing, lastError } = await api("GET", "/admin/search");
            expect(lastError).toBeFalsy();
            expect(indexing).toBe(false);
          },
          { timeout: 30_000, interval: 150 },
        );
        await api("PUT", "/admin/search/rag", { enabled: true });
      }

      await api("PUT", "/me/mcp", { enabled: true, revision: 0 });
      const { token } = await api("POST", "/me/mcp-services", {
        name: "Search regression",
        enabled: true,
        grantMode: "selected",
        toolIds:
          engine === "database"
            ? ["knowledge_search"]
            : ["knowledge_search", "rag_retrieve"],
        skillIds: [],
        expiresAt: null,
      });
      const rpc = mcpClient(app, token);
      const { contextId } = await rpc("doca_tools", {
        purpose: "Search regression",
      });
      const call = (tool: string, query: string) =>
        rpc("doca_call", {
          contextId,
          requestId: randomUUID(),
          tool,
          input: { query },
        });
      for (const [title, name, queries] of cases) {
        for (const query of queries) {
          const params = new URLSearchParams({ q: query, mode: "keyword" });
          const documents = await api("GET", "/search/documents?" + params);
          expect(documents.engine).toBe(
            engine === "database" ? "database" : "meilisearch",
          );
          expect
            .soft(documents, query)
            .toMatchObject({ mode: "keyword", items: [{ title }] });
          const files = await api("GET", "/files/search?" + params);
          expect
            .soft(files, query)
            .toMatchObject({ mode: "keyword", items: [{ name }] });
          if (engine !== "database")
            expect
              .soft(files.items[0]?.matchedAnchor, query)
              .toEqual(expect.any(String));
          const knowledge = await call("knowledge_search", query);
          expect.soft(knowledge, query).toMatchObject({
            intent: { topic: query },
            mode: "keyword",
            items: [{ title }],
          });
          if (engine === "database") continue;
          const passages = await api("POST", "/rag/retrieve", { query });
          const retrieved = await call("rag_retrieve", query);
          for (const hits of [passages.items, retrieved.items]) {
            expect.soft(hits, query).toHaveLength(2);
            expect
              .soft(hits, query)
              .toEqual(
                expect.arrayContaining([
                  expect.objectContaining({ sourceKind: "document", title }),
                  expect.objectContaining({ sourceKind: "file", title: name }),
                ]),
              );
          }
        }
      }
      await rpc("doca_context_close", { contextId });
      expect(noModel).not.toHaveBeenCalled();
    } finally {
      await app.close();
      await db.destroy();
      if (engine === "live") await cleanIndexes(endpoint, indexName);
    }
  },
  60_000,
);
