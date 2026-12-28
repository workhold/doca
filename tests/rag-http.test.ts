import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import { fail } from "@core/shared/errors.js";
import { pluginServices } from "@core/shared/plugin-services.js";
import { createApp } from "@server/app/create-app.js";
import { storageRuntime } from "@server/adapters/storage.js";
import { openTestDatabase } from "./database.js";
import { createChunkMeili } from "./fixtures/chunk-meili.js";
import { createContent } from "@core/workflows/resources.js";

const host = "localhost:39541";
const origin = "http://" + host;
let app: Awaited<ReturnType<typeof createApp>>;
let db: Awaited<ReturnType<typeof openTestDatabase>>;
let owner: Actor;
let root: string, admin: string, member: string;
const settings = "/admin/search/rag";
const retrieve = "/rag/retrieve";
const post = { query: "needle" };
function send(
  method: "GET" | "POST" | "PUT",
  path: string,
  payload?: object,
  cookie = admin,
  authorization = "",
) {
  return app.inject({
    method,
    url: "/api/v1" + path,
    headers: {
      origin,
      host,
      cookie,
      ...(authorization ? { authorization } : {}),
    },
    payload,
  });
}
beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  root = await mkdtemp(join(tmpdir(), "doca-rag-"));
  const password = "test-only-phase3";
  owner = {
    ...(await createUser(
      db,
      { login: "owner", password, displayName: "Owner" },
      { bootstrap: true },
    )),
    admin: 1,
  };
  await createUser(
    db,
    { login: "member", password, displayName: "Member" },
    { actor: { ...owner, admin: 1 } },
  );
  app = await createApp(db, {
    origin,
    search: {
      allowedOrigins: ["http://127.0.0.1:7700"],
      fetch: createChunkMeili().fetch,
    },
    storage: { ...storageRuntime(), root },
    ai: { memory: { driver: "sqlite", url: ":memory:" } },
  });
  const signIn = async (login: string) => {
    const r = await send("POST", "/auth/login", { login, password }, "");
    expect(r.statusCode, r.body).toBe(200);
    return String(r.headers["set-cookie"]).split(";")[0]!;
  };
  admin = await signIn("owner");
  member = await signIn("member");
});
it("resolves a session citation only for its authorized reader and refuses changed content", async () => {
  const doc = await createContent(db).create(owner, {
    kind: "document",
    format: "markdown",
    title: "Agenda",
    markdown: "# Agenda\n\nSilverleaf checklist",
  });
  const response = await send("PUT", "/admin/search", {
    enabled: true,
    endpoint: "http://127.0.0.1:7700",
    indexName: "rag_http",
    imageRecognitionEnabled: false,
    reconcileIntervalHours: 6,
  });
  expect(response.statusCode, response.body).toBe(200);
  await vi.waitFor(
    async () => {
      const { chunk_index_version } = await db
        .selectFrom("search_settings")
        .select("chunk_index_version")
        .executeTakeFirstOrThrow();
      expect(chunk_index_version).toBe("v2-keyword");
    },
    { timeout: 10000 },
  );
  await send("PUT", settings, { enabled: true });
  const result = await send("POST", retrieve, { query: "Silverleaf" });
  expect(result.statusCode, result.body).toBe(200);
  expect(result.headers["cache-control"]).toContain("no-store");
  const [hit] = result.json().items;
  expect(hit).toMatchObject({
    sourceId: doc.id,
    sourceKind: "document",
    text: expect.stringContaining("Silverleaf"),
  });
  const ref = { sourceId: doc.id, sourceKind: "document", anchor: hit.anchor };
  const resolve = (cookie = admin) => send("POST", "/rag/resolve", ref, cookie);
  expect((await resolve()).json()).toMatchObject({ ...ref, text: hit.text });
  expect((await resolve(member)).statusCode).toBe(404);
  await db
    .updateTable("document_states")
    .set({ text: "Changed body" })
    .where("resource_id", "=", doc.id)
    .execute();
  const stale = await resolve();
  expect(stale.statusCode).toBe(409);
  expect(stale.body).toContain("rag_reference_stale");
  expect(stale.body).not.toContain("Changed body");
  await send("PUT", settings, { enabled: false });
  expect((await resolve()).statusCode).toBe(403);
});
afterEach(async () => {
  await app?.close();
  await db?.destroy();
  if (root) await rm(root, { recursive: true, force: true });
});
it("requires a Doca session and keeps the disabled switch independent of search and embeddings", async () => {
  const current = () =>
    db
      .selectFrom("search_settings")
      .selectAll()
      .where("id", "=", "system")
      .executeTakeFirstOrThrow();
  const before = await current();
  expect((await send("GET", settings)).json()).toEqual({ enabled: false });
  expect((await send("GET", settings, undefined, member)).statusCode).toBe(403);
  expect(
    (await send("PUT", settings, { enabled: true }, member)).statusCode,
  ).toBe(403);
  expect((await send("PUT", settings, { enabled: "yes" })).statusCode).toBe(
    400,
  );
  expect((await send("POST", retrieve, post, "")).statusCode).toBe(401);
  const denied = await send("POST", retrieve, post, member);
  expect(denied.statusCode).toBe(403);
  expect(denied.body).toContain("rag_disabled");
  expect((await send("PUT", settings, { enabled: true })).json()).toEqual({
    enabled: true,
  });
  expect(await current()).toEqual({ ...before, rag_enabled: 1 });
  // Even a valid personal service token cannot substitute for an HTTP session.
  await send("PUT", "/me/mcp", { enabled: true, revision: 0 });
  const created = await send("POST", "/me/mcp-services", {
    name: "RAG",
    enabled: true,
    grantMode: "all",
    toolIds: [],
    skillIds: [],
    expiresAt: null,
  });
  expect(created.statusCode, created.body).toBe(200);
  expect(
    (await send("POST", retrieve, post, "", "Bearer " + created.json().token))
      .statusCode,
  ).toBe(401);
  expect((await send("POST", retrieve, post, member)).statusCode).toBe(503);
  expect((await send("PUT", settings, { enabled: false })).json()).toEqual({
    enabled: false,
  });
  expect(await current()).toEqual(before);
  expect(
    await db
      .selectFrom("security_audit")
      .select("action")
      .where("action", "=", "search.rag_updated")
      .execute(),
  ).toHaveLength(2);
});
it("rejects invalid bounds, caller-supplied scopes and unauthorized operations before provider work", async () => {
  await send("PUT", settings, { enabled: true });
  for (const invalid of [
    { query: " " },
    { limit: 21 },
    { maxChunksPerSource: 0 },
    { includeNeighbors: "yes" },
    { actorId: "other" },
    { documentIds: [] },
    { mode: "invalid" },
  ])
    expect(
      (await send("POST", retrieve, { ...post, ...invalid })).statusCode,
    ).toBe(400);
  expect(
    (
      await send("POST", "/rag/resolve", {
        sourceId: "x",
        sourceKind: "file",
        anchor: {},
      })
    ).statusCode,
  ).toBe(400);
  const check = vi.fn(async ({ action }: { action: string }) => {
    if (action === "rag.retrieve") fail(403, "Denied by policy");
  });
  pluginServices(db).policies.set("rag-test", { id: "rag-test", check });
  const denied = await send("POST", retrieve, post, member);
  expect(denied.statusCode, denied.body).toBe(403);
  expect(denied.body).toContain("Denied by policy");
  expect(check.mock.calls.map(([e]) => e.action)).toEqual(
    expect.arrayContaining(["ai.rag", "rag.retrieve"]),
  );
});
