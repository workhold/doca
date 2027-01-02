import { seedHubRuntime, grant } from "./fixtures/hub-runtime.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openTestDatabase } from "./database.js";
import { mockAI } from "./ai-mock.js";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import { createContent } from "@core/workflows/resources.js";
import { fail } from "@core/shared/errors.js";
import { pluginServices } from "@core/shared/plugin-services.js";
import { readAIDocument } from "@core/workflows/ai-documents.js";
import { storageRuntime } from "@server/adapters/storage.js";
import { createMcpRuntime } from "@server/services/ai/mcp-runtime.js";
import { waitForSearchTask } from "@server/services/search/wait-task.js";
import { createAIRunner, type AIContributionExecutionContext } from "@server/services/ai/runner.js";
import { createAssistantRegistry } from "@server/services/ai/runtime/registry.js";
import { AIContributionHost } from "@doca/ai-host";
import { provideAI } from "@server/plugins/ai-capability.js";
import { Context, ContributionStore, PluginContext } from "@smartdoca/plugin-sdk";
import { aiServiceToken } from "@smartdoca/plugin-sdk/ai";
import { activeMcpService, allowsMcpTool } from "@server/services/ai/mcp-access.js";
import { createApp } from "@server/app/create-app.js";
import type { DB } from "@db/index.js";
import { aiDefaults } from "@core/modules/ai/config.js";
import sharp from "sharp";

let db: DB,
  app: Awaited<ReturnType<typeof createApp>>,
  root: string,
  owner: Actor,
  other: Actor,
  cookie: string;
let imageFetch: typeof fetch, chatFetch: typeof fetch;
const origin = "http://localhost:39471",
  password = "isolated-mcp-password";
const all = {
  name: "Codex reports",
  enabled: true,
  grantMode: "all",
  toolIds: [],
  skillIds: [],
  expiresAt: null,
};
const request = (method: any, path: string, payload?: any, session = cookie) =>
  app.inject({
    method,
    url: "/api/v1" + path,
    headers: { host: "localhost:39471", origin, cookie: session },
    payload,
  });
async function service(
  kind: "personal" | "admin" = "personal",
  settings: Record<string, unknown> = {},
) {
  const response = await request(
    "POST",
    kind === "personal" ? "/me/mcp-services" : "/admin/mcp-services",
    { ...all, ...settings },
  );
  expect(response.statusCode, response.body).toBe(200);
  return response.json();
}
async function rpc(
  token: string,
  name: string,
  args: Record<string, unknown> = {},
) {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/mcp",
    headers: {
      host: "localhost:39471",
      authorization: `Bearer ${token}`,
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
  expect(response.statusCode, response.body).toBe(200);
  const result = response.json().result;
  return result.isError
    ? { error: JSON.parse(result.content[0].text) }
    : result.structuredContent.result;
}
const call = (
  token: string,
  contextId: string,
  tool: string,
  input: Record<string, unknown>,
  userId?: string,
  requestId = randomUUID(),
) =>
  rpc(token, "doca_call", {
    contextId,
    requestId,
    tool,
    input,
    ...(userId ? { userId } : {}),
  });
beforeEach(async () => {
  chatFetch = async () => {
    throw new Error("Unexpected chat provider request");
  };
  imageFetch = async () => {
    throw new Error("Unexpected image provider request");
  };
  root = await mkdtemp(join(tmpdir(), "doca-mcp-test-"));
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  owner = {
    ...(await createUser(
      db,
      { login: "owner", displayName: "Owner", password },
      { bootstrap: true },
    )),
    admin: 1,
  };
  other = {
    ...(await createUser(
      db,
      { login: "other", displayName: "Other", password },
      { actor: owner },
    )),
    admin: 0,
  };
  app = await createApp(db, {
    origin,
    storage: { ...storageRuntime(), root: join(root, "objects") },
    ai: {
      memory: { driver: "sqlite", url: ":memory:" },
      fetch: (...args) => chatFetch(...args),
      imageFetch: (...args) => imageFetch(...args),
    },
  });
  const login = await request(
    "POST",
    "/auth/login",
    { login: "owner", password },
    "",
  );
  cookie = String(login.headers["set-cookie"]).split(";")[0]!;
  expect(
    (await request("PUT", "/me/mcp", { enabled: true, revision: 0 }))
      .statusCode,
  ).toBe(200);
});
afterEach(async () => {
  await app?.close();
  await db?.destroy();
  if (root) await rm(root, { recursive: true, force: true });
});

it("returns the same literal keyword hits over the document API and MCP", async () => {
  const docs = [
    ["Customer profile", "profile"],
    ["Password reset policy", "password"],
    ["Excellent feedback", "excellent"],
  ] as const;
  const content = createContent(db);
  for (const [title] of docs)
    await content.create(owner, { kind: "document", format: "markdown", title });
  // These match only the fragments left by incorrectly stripping Word or Excel.
  await content.create(owner, { kind: "document", format: "rich_text", title: "Boarding pass" });
  await content.create(owner, { kind: "document", format: "spreadsheet", title: "Lent budget" });
  const { token } = await service();
  const { contextId } = await rpc(token, "doca_tools", { purpose: "Keyword search" });
  const titles = (items: { title: string }[]) => items.map((item) => item.title);
  for (const [title, query] of docs) {
    const page = await request("GET", "/search/documents?mode=keyword&q=" + query);
    expect(page.statusCode, page.body).toBe(200);
    expect(titles(page.json().items)).toEqual([title]);
    const result = await call(token, contextId, "knowledge_search", { query });
    expect(result.error).toBeUndefined();
    expect(result.intent).toEqual({ focus: "mixed", topic: query, requireEvidence: false });
    expect(titles(result.items)).toEqual([title]);
  }
  await rpc(token, "doca_context_close", { contextId });
});

it("intersects explicit knowledge search filters with user permissions and the literal query", async () => {
  const content = createContent(db);
  const library = await content.create(owner, { kind: "library", title: "Policies", format: "rich_text" });
  const first = await content.create(owner, {
    kind: "document", format: "markdown", title: "Word profile", libraryId: library.id,
  });
  await content.create(owner, {
    kind: "document", format: "rich_text", title: "Word profile notes", libraryId: library.id,
  });
  await content.create(owner, { kind: "document", format: "markdown", title: "Word profile outside" });
  await content.create(other, { kind: "document", format: "markdown", title: "Word profile private" });
  const { token } = await service();
  const { contextId } = await rpc(token, "doca_tools", { purpose: "Document filters" });
  const [tool] = await rpc(token, "doca_describe_tools", { contextId, tools: ["knowledge_search"] });
  expect(Object.keys(tool.inputSchema.properties)).toEqual(
    expect.arrayContaining(["format", "scope", "ownerIds", "libraryId", "offset", "mode"]),
  );
  const find = (filters: Record<string, unknown>) =>
    call(token, contextId, "knowledge_search", { query: "  Word profile  ", ...filters });
  const filters = {
    libraryId: library.id, format: "markdown", scope: "owned", ownerIds: [owner.id], mode: "keyword", offset: 0,
  };
  expect(await find(filters)).toMatchObject({
    intent: { topic: "Word profile" }, items: [{ id: first.id }],
  });
  expect((await find({ ...filters, scope: "personal" })).items).toMatchObject([{ id: first.id }]);
  expect((await find({ ...filters, scope: "public" })).items).toEqual([]);
  expect((await find({ ...filters, scope: "shared" })).items).toEqual([]);
  expect((await find({ ...filters, ownerIds: [other.id] })).items).toEqual([]);
  expect((await find({ ownerIds: [other.id] })).items).toEqual([]);
  const markdown = { ...filters, libraryId: undefined };
  const both = await find(markdown);
  expect(both.items).toHaveLength(2);
  const second = await find({ ...markdown, offset: 1 });
  expect(second.items.map((item: { id: string }) => item.id)).toEqual([both.items[1].id]);
  expect((await find({ ...filters, offset: 1 })).items).toEqual([]);
  for (const invalid of [
    { format: "excel" }, { scope: "trash" }, { ownerIds: [] }, { ownerIds: ["no"] },
    { ownerIds: [owner.id, owner.id] }, { ownerIds: Array.from({ length: 11 }, () => randomUUID()) },
  ]) expect((await find(invalid)).error.status).toBe(400);
  await rpc(token, "doca_context_close", { contextId });
});

it("keeps file and folder terms literal and combines file group, mode, folder and limit", async () => {
  const folder = await request("POST", "/files/folders", { name: "excellent", parentId: null });
  expect(folder.statusCode, folder.body).toBe(200);
  const folderId = folder.json().id;
  const upload = async (name: string, parentId?: string, payload = Buffer.from(name)) => {
    const params = new URLSearchParams({ filename: name });
    if (parentId) {
      params.set("parentType", "folder");
      params.set("parentId", parentId);
    }
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/files/items?" + params,
      headers: { host: "localhost:39471", origin, cookie, "content-type": "application/octet-stream" },
      payload,
    });
    expect(res.statusCode, res.body).toBe(200);
    return res.json().id;
  };
  const id = await upload("excellent.txt", folderId);
  await upload("lent.txt", folderId);
  await upload("excellent-outside.txt");
  const { token } = await service();
  const { contextId } = await rpc(token, "doca_tools", { purpose: "File filters" });
  const [tool] = await rpc(token, "doca_describe_tools", { contextId, tools: ["file_search"] });
  expect(Object.keys(tool.inputSchema.properties)).toEqual(
    expect.arrayContaining(["folderId", "limit", "group", "mode"]),
  );
  const find = (input: Record<string, unknown>) =>
    call(token, contextId, "file_search", { query: "excellent", ...input });
  const filters = { folderId, group: "text", mode: "keyword", limit: 1 };
  expect(await find(filters)).toMatchObject({ files: [{ id }], folders: [] });
  expect(await find({ ...filters, group: "image" })).toMatchObject({ files: [], folders: [] });
  expect((await find({ ...filters, group: "exe" })).error.status).toBe(400);
  expect((await find({ ...filters, mode: "bogus" })).error.status).toBe(400);
  expect((await find({})).folders).toMatchObject([{ id: folderId }]);
  expect((await find({ query: "文件" })).folders).not.toContainEqual(expect.objectContaining({ id: folderId }));

  // Newer files in another group must not crowd the text hit out of the candidate window.
  const jpeg = await sharp({
    create: { width: 1, height: 1, channels: 3, background: "white" },
  }).jpeg().toBuffer();
  const photoId = await upload("photo.jpg", folderId, jpeg);
  const photo = await db.selectFrom("file_items").selectAll()
    .where("id", "=", photoId).executeTakeFirstOrThrow();
  const updated_at = new Date(Date.now() + 60_000).toISOString();
  for (let i = 0; i < 1000; i += 100)
    await db.insertInto("file_items")
      .values(Array.from({ length: 100 }, (_, j) => ({
        ...photo, id: randomUUID(), name: `photo-${i + j}.jpg`, updated_at,
      })))
      .execute();
  expect(await find(filters)).toMatchObject({ files: [{ id }], folders: [] });
  await rpc(token, "doca_context_close", { contextId });
});

it("searches only the requested parent across folder pages with literal Unicode terms", async () => {
  const now = new Date().toISOString();
  const folder = (name: string, parent_id: string | null) => ({
    id: randomUUID(), owner_id: owner.id, storage_namespace: "host", name, parent_id,
    version: 1, created_at: now, updated_at: now, deleted_at: null, delete_batch: null,
  });
  const parent = folder("Parent", null);
  const target = folder("Z ÜBER_100%", parent.id);
  const roots = [null, "", "root"].map((id, i) => folder(`Z ${i} ÜBER_100%`, id));
  await db.insertInto("file_folders").values([
    parent, target, ...roots, folder("Z ÜBERx1000", parent.id),
    { ...folder("Z private ÜBER_100%", parent.id), owner_id: other.id },
  ]).execute();
  for (const id of [null, parent.id])
    await db.insertInto("file_folders")
      .values(Array.from({ length: 300 }, (_, i) => folder(`Alpha ${i}`, id)))
      .execute();
  const { token } = await service();
  const { contextId } = await rpc(token, "doca_tools", { purpose: "Scoped folders" });
  const find = (folderId: string) =>
    call(token, contextId, "file_search", { query: "über_100%", folderId, mode: "keyword" });
  expect((await find(parent.id)).folders).toMatchObject([{ id: target.id }]);
  expect((await find("root")).folders).toMatchObject(roots.map(({ id }) => ({ id })));
  await rpc(token, "doca_context_close", { contextId });
});

it("shares native assistant tools and edits all five formats without a Doca language model", async () => {
  const key = await service();
  const opened = await rpc(key.token, "doca_tools", {
    purpose: "MCP report demo",
  });
  expect(opened.error).toBeUndefined();
  expect(opened.sessionId).toBeUndefined();
  expect(opened.taskId).toBeTruthy();
  expect(await db.selectFrom("ai_sessions").selectAll().execute()).toEqual([]);
  expect(await db.selectFrom("ai_session_events").selectAll().execute()).toEqual([]);
  const task = await db.selectFrom("ai_jobs").selectAll().where("id", "=", opened.taskId).executeTakeFirstOrThrow();
  expect(task.session_id).toBeNull();
  expect(task.model_id).toBeNull();

  expect(opened.tools.map((tool: any) => tool.id)).toEqual(
    expect.arrayContaining([
      "document_create",
      "document_read",
      "rich_text_edit",
      "markdown_edit",
      "canvas_edit",
      "presentation_edit",
      "spreadsheet_edit",
      "file_upload_begin",
      "file_content",
    ]),
  );
  expect(
    (await rpc(key.token, "doca_load_skill", { id: "canvas" })).content,
  ).toContain("画板");
  for (const format of [
    "markdown",
    "rich_text",
    "canvas",
    "presentation",
    "spreadsheet",
  ] as const) {
    const created = await call(key.token, opened.contextId, "document_create", {
      title: `MCP ${format}`,
      format,
      ...(format === "markdown" ? { markdown: "# 测试报告\n全部通过" } : {}),
    });
    expect(created.error, JSON.stringify(created)).toBeUndefined();
    expect(created.id).toBeTruthy();
    const before = await readAIDocument(db, { actor: owner }, created.id);
    const native = before.value as any;
    const operations =
      format === "markdown" || format === "rich_text"
        ? [{ type: "append", text: "MCP 已写入报告" }]
        : format === "canvas"
          ? [
              {
                type: "add",
                element: {
                  id: "mcp-title",
                  tag: "Text",
                  text: "测试报告画板",
                  x: 40,
                  y: 40,
                  width: 500,
                  height: 80,
                  fontSize: 32,
                },
              },
            ]
          : format === "presentation"
            ? [
                {
                  type: "insert",
                  slideId: native.slideOrder[0],
                  element: {
                    id: "mcp-title",
                    type: "text",
                    paragraphs: [
                      {
                        type: "paragraph",
                        children: [{ text: "测试报告演示" }],
                      },
                    ],
                    transform: {
                      x: 762000,
                      y: 571500,
                      width: 6096000,
                      height: 762000,
                      rotation: 0,
                    },
                  },
                },
              ]
            : [
                {
                  type: "setCells",
                  sheetId: native.sheetOrder[0],
                  cells: {
                    0: { 0: { v: "通过" }, 1: { v: 12 }, 2: { f: "=B1*2" } },
                  },
                },
              ];
    const result = await call(key.token, opened.contextId, `${format}_edit`, {
      resourceId: created.id,
      seq: before.seq,
      epochId: before.epochId,
      operations,
    });
    expect(result.error, JSON.stringify(result)).toBeUndefined();
    expect(result.saved, JSON.stringify(result)).toBe(true);
    const read = await call(key.token, opened.contextId, "document_read", {
      resourceId: created.id,
      view: "content",
    });
    expect(read.error).toBeUndefined();
    expect(JSON.stringify(read)).toContain(
      format === "canvas"
        ? "测试报告画板"
        : format === "presentation"
          ? "测试报告演示"
          : format === "spreadsheet"
            ? "=B1*2"
            : "MCP 已写入报告",
    );
  }
  expect(
    await rpc(key.token, "doca_context_close", { contextId: opened.contextId }),
  ).toEqual({ closed: true });
}, 60000);

it("requires explicit admin targets and enforces their ACL rather than the creator's", async () => {
  const key = await service("admin");
  expect(
    (await rpc(key.token, "doca_tools", { purpose: "missing target" })).error
      .status,
  ).toBe(400);
  const context = await rpc(key.token, "doca_tools", {
    purpose: "company report",
    userId: other.id,
  });
  expect(context.error).toBeUndefined();
  const created = await call(
    key.token,
    context.contextId,
    "document_create",
    { title: "用户报告", format: "markdown", markdown: "自动报告" },
    other.id,
  );
  expect(created.error).toBeUndefined();
  expect(
    (
      await db
        .selectFrom("resources")
        .select("owner_id")
        .where("id", "=", created.id)
        .executeTakeFirstOrThrow()
    ).owner_id,
  ).toBe(other.id);
  const privateDoc = await createContent(db).create(owner, {
    kind: "document",
    format: "markdown",
    title: "Owner private",
    markdown: "PRIVATE_ADMIN_DATA",
  });
  const denied = await call(
    key.token,
    context.contextId,
    "document_read",
    { resourceId: privateDoc.id },
    other.id,
  );
  expect(JSON.stringify(denied)).not.toContain("PRIVATE_ADMIN_DATA");
  expect(denied.exists === false || !!denied.error).toBe(true);
  expect(
    (
      await call(
        key.token,
        context.contextId,
        "document_read",
        { resourceId: created.id },
        owner.id,
      )
    ).error.status,
  ).toBe(404);
  expect(
    (
      await db
        .selectFrom("security_audit")
        .selectAll()
        .where("action", "=", "mcp.tool.completed")
        .execute()
    ).some((row) => row.actor_id === owner.id && row.user_id === other.id),
  ).toBe(true);
});

it("filters grants and skills, rejects identity spoofing and repeated request IDs, and revokes immediately", async () => {
  const key = await service("personal", {
    grantMode: "selected",
    toolIds: ["document_read", "load_skill"],
    skillIds: ["writing"],
  });
  const context = await rpc(key.token, "doca_tools", {
    purpose: "limited read",
  });
  expect(context.tools.map((tool: any) => tool.id).sort()).toEqual([
    "document_read",
    "load_skill",
  ]);
  expect(
    (await rpc(key.token, "doca_tools", { purpose: "spoof", userId: other.id }))
      .error.status,
  ).toBe(400);
  expect(
    (
      await call(key.token, context.contextId, "document_create", {
        title: "denied",
      })
    ).error.status,
  ).toBe(403);
  expect(
    (await rpc(key.token, "doca_load_skill", { id: "canvas" })).error.status,
  ).toBe(403);
  expect(
    (await call(key.token, context.contextId, "load_skill", { id: "canvas" }))
      .error,
  ).toBeTruthy();
  const requestId = randomUUID();
  expect(
    (
      await call(
        key.token,
        context.contextId,
        "load_skill",
        { id: "writing" },
        undefined,
        requestId,
      )
    ).id,
  ).toBe("writing");
  expect(
    (
      await call(
        key.token,
        context.contextId,
        "load_skill",
        { id: "writing" },
        undefined,
        requestId,
      )
    ).error.status,
  ).toBe(409);
  const revoked = await request(
    "POST",
    `/me/mcp-services/${key.service.id}/revoke`,
    { revision: 1 },
  );
  expect(revoked.statusCode, revoked.body).toBe(200);
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/mcp",
    headers: {
      host: "localhost:39471",
      authorization: `Bearer ${key.token}`,
      accept: "application/json, text/event-stream",
    },
    payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
  });
  expect(response.statusCode).toBe(401);
});

it("uploads and downloads real binary file chunks without cookies and verifies byte identity", async () => {
  const key = await service(),
    context = await rpc(key.token, "doca_tools", { purpose: "file transfer" });
  const bytes = Buffer.from("MCP 报告附件\n".repeat(12000));
  const uploaded = await call(
    key.token,
    context.contextId,
    "file_upload_begin",
    {
      filename: "report.txt",
      mime: "text/plain",
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    },
  );
  expect(uploaded.error).toBeUndefined();
  for (
    let offset = 0;
    offset < bytes.length;
    offset += uploaded.maxChunkBytes
  ) {
    const result = await call(
      key.token,
      context.contextId,
      "file_upload_chunk",
      {
        uploadId: uploaded.uploadId,
        offset,
        base64: bytes
          .subarray(offset, offset + uploaded.maxChunkBytes)
          .toString("base64"),
      },
    );
    expect(result.error, JSON.stringify(result)).toBeUndefined();
  }
  const file = await call(
    key.token,
    context.contextId,
    "file_upload_complete",
    { uploadId: uploaded.uploadId, folderId: null, name: "report.txt" },
  );
  expect(file.error, JSON.stringify(file)).toBeUndefined();
  const taskHistory = (await request("GET", `/me/mcp-executions/${context.taskId}`)).json();
  expect(taskHistory.resources).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "file", resource_id: file.id })]));
  const chunks: Buffer[] = [];
  let offset: number | null = 0,
    version: number | undefined;
  while (offset !== null) {
    const content = await call(key.token, context.contextId, "file_content", {
      fileId: file.id,
      offset,
      ...(version ? { version } : {}),
    });
    expect(content.error, JSON.stringify(content)).toBeUndefined();
    const chunk = Buffer.from(content.base64, "base64");
    expect(createHash("sha256").update(chunk).digest("hex")).toBe(
      content.chunkSha256,
    );
    chunks.push(chunk);
    offset = content.nextOffset;
    version = content.version;
  }
  expect(Buffer.concat(chunks).equals(bytes)).toBe(true);
});

it("rotates credentials, preserves stored hashes, rejects expired tokens and disables all personal services", async () => {
  const key = await service(),
    second = await service();
  const stored = await db
    .selectFrom("mcp_services")
    .selectAll()
    .where("id", "=", key.service.id)
    .executeTakeFirstOrThrow();
  expect(stored.token_hash).toBe(
    createHash("sha256").update(key.token).digest("hex"),
  );
  expect(
    JSON.stringify((await request("GET", "/me/mcp-services")).json()),
  ).not.toContain(key.token);
  expect(
    JSON.stringify((await request("GET", "/me/mcp-services")).json()),
  ).not.toContain(stored.token_hash);
  const rotation = await request(
    "POST",
    `/me/mcp-services/${key.service.id}/rotate`,
    { revision: 1 },
  );
  expect(rotation.statusCode, rotation.body).toBe(200);
  const token = rotation.json().token;
  const authorized = (value: string) =>
    app.inject({
      method: "GET",
      url: "/api/v1/mcp",
      headers: { host: "localhost:39471", authorization: `Bearer ${value}` },
    });
  expect((await authorized(key.token)).statusCode).toBe(401);
  expect((await authorized(token)).statusCode).toBe(405);
  expect(
    (
      await request("POST", `/me/mcp-services/${key.service.id}/rotate`, {
        revision: 1,
      })
    ).statusCode,
  ).toBe(409);
  await db
    .updateTable("mcp_services")
    .set({ expires_at: "2000-01-01T00:00:00.000Z" })
    .where("id", "=", key.service.id)
    .execute();
  expect((await authorized(token)).statusCode).toBe(401);
  expect(
    (await request("PUT", "/me/mcp", { enabled: false, revision: 1 }))
      .statusCode,
  ).toBe(200);
  expect((await authorized(second.token)).statusCode).toBe(401);
});

it("validates Origin, protocol negotiation and management ownership and rejects all retired credentials", async () => {
  const key = await service();
  const headers = {
    host: "localhost:39471",
    authorization: `Bearer ${key.token}`,
    accept: "application/json, text/event-stream",
  };
  const initialize = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    },
  };
  expect(
    (
      await app.inject({
        method: "POST",
        url: "/api/v1/mcp",
        headers,
        payload: initialize,
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (
      await app.inject({
        method: "POST",
        url: "/api/v1/mcp",
        headers: { ...headers, origin: "https://foreign.invalid" },
        payload: initialize,
      })
    ).statusCode,
  ).toBe(403);
  expect(
    (
      await app.inject({
        method: "POST",
        url: "/api/v1/mcp",
        headers,
        payload: {
          ...initialize,
          params: { ...initialize.params, protocolVersion: "1900-01-01" },
        },
      })
    ).statusCode,
  ).toBe(400);
  expect(
    (
      await app.inject({
        method: "POST",
        url: "/api/v1/mcp",
        headers,
        payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      })
    ).statusCode,
  ).toBe(400);
  expect((await request("GET", "/ai/mcp-keys")).statusCode).toBe(404);
  expect(
    (
      await app.inject({
        method: "POST",
        url: "/api/v1/mcp",
        headers: {
          ...headers,
          origin,
          authorization: "Bearer doca_mcp_" + "a".repeat(64),
        },
        payload: initialize,
      })
    ).statusCode,
  ).toBe(401);
  const login = await request(
    "POST",
    "/auth/login",
    { login: "other", password },
    "",
  );
  const otherCookie = String(login.headers["set-cookie"]).split(";")[0]!;
  expect(
    (await request("GET", "/admin/mcp-services", undefined, otherCookie))
      .statusCode,
  ).toBe(403);
  expect(
    (
      await request(
        "POST",
        `/me/mcp-services/${key.service.id}/revoke`,
        { revision: 1 },
        otherCookie,
      )
    ).statusCode,
  ).toBe(404);
});

it("rechecks live ACLs, SKILL enablement, service grants and target account status", async () => {
  const key = await service("admin"),
    context = await rpc(key.token, "doca_tools", {
      purpose: "revocation",
      userId: other.id,
    });
  const created = await call(
    key.token,
    context.contextId,
    "document_create",
    { format: "markdown", title: "Revoked", markdown: "NO_LONGER_VISIBLE" },
    other.id,
  );
  await db
    .updateTable("resources")
    .set({ deleted_at: new Date().toISOString() })
    .where("id", "=", created.id)
    .execute();
  const read = await call(
    key.token,
    context.contextId,
    "document_read",
    { resourceId: created.id },
    other.id,
  );
  expect(read.exists).toBe(false);
  const skillId = randomUUID(),
    now = new Date().toISOString();
  await db
    .insertInto("ai_skills")
    .values({
      id: skillId,
      user_id: other.id,
      name: "Private",
      description: "Private",
      content: "PRIVATE_SKILL",
      formats: "[]",
      enabled: 1,
      revision: 1,
      updated_at: now,
    })
    .execute();
  expect(
    (
      await call(
        key.token,
        context.contextId,
        "load_skill",
        { id: skillId },
        other.id,
      )
    ).instructions,
  ).toBe("PRIVATE_SKILL");
  await db
    .updateTable("ai_skills")
    .set({ enabled: 0 })
    .where("id", "=", skillId)
    .execute();
  expect(
    JSON.stringify(
      await call(
        key.token,
        context.contextId,
        "load_skill",
        { id: skillId },
        other.id,
      ),
    ),
  ).not.toContain("PRIVATE_SKILL");
  await db
    .updateTable("mcp_services")
    .set({
      grant_mode: "selected",
      tool_ids: '["document_read"]',
      skill_ids: "[]",
    })
    .where("id", "=", key.service.id)
    .execute();
  expect(
    (
      await call(
        key.token,
        context.contextId,
        "document_create",
        { title: "denied" },
        other.id,
      )
    ).error.status,
  ).toBe(403);
  await db
    .updateTable("users")
    .set({ status: "disabled" })
    .where("id", "=", other.id)
    .execute();
  expect(
    (
      await call(
        key.token,
        context.contextId,
        "document_read",
        { resourceId: created.id },
        other.id,
      )
    ).error.status,
  ).toBe(403);
});

it("keeps chat approval pending when the same user's MCP grant permits the same create", async () => {
  chatFetch = mockAI();
  await seedHubRuntime(db, {
    ...aiDefaults,
    defaultModel: "chat",
    vendors: [{
      id: "vendor", name: "Test", provider: "compatible", enabled: true,
      baseUrl: "https://model.example.test/v1", apiKey: "test-key",
    }],
    models: [{
      id: "chat", vendorId: "vendor", model: "test", alias: "Test",
      enabled: true, maxInput: 128000, maxOutput: 1000, tools: true,
    }],
  }, 0);
  const key = await service("personal", {
    grantMode: "selected", toolIds: ["document_create"],
  });
  const context = await rpc(key.token, "doca_tools", { purpose: "Create a plan" });
  const session = await request("POST", "/ai/sessions", { modelId: grant("chat") });
  expect(session.statusCode, session.body).toBe(200);
  const sid = session.json().id;
  const chatId = randomUUID();
  const sent = await request("POST", `/ai/sessions/${sid}/messages`, {
    id: chatId, modelId: grant("chat"), scope: "document", text: "创建项目计划",
  });
  expect(sent.statusCode, sent.body).toBe(200);
  const chat = () => db.selectFrom("ai_jobs").selectAll().where("id", "=", chatId).executeTakeFirstOrThrow();
  const waiting = await vi.waitFor(async () => {
    const row = await chat();
    expect(["queued", "running"]).not.toContain(row.status);
    return row;
  }, { timeout: 10000 });
  expect(waiting.status, waiting.error).toBe("awaiting_approval");
  const approval = JSON.parse(waiting.result).progress.approvals[0];
  expect(approval).toMatchObject({
    state: "pending", action: "create", data: { title: "AI 创建的项目计划", formats: "rich_text" },
  });
  const requestId = randomUUID();
  const created = await call(key.token, context.contextId, "document_create",
    { title: approval.data.title, kind: "document" }, undefined, requestId);
  expect(created.id, JSON.stringify(created)).toBeTruthy();
  expect(JSON.parse((await chat()).result).progress.approvals).toEqual([approval]);
  const rejected = await request("POST", `/ai/jobs/${chatId}/approval`, {
    approvalId: approval.id, approved: false,
  });
  expect(rejected.statusCode, rejected.body).toBe(200);
  expect(JSON.parse((await chat()).result).progress.approvals).toMatchObject([
    { id: approval.id, state: "rejected" },
  ]);
  await rpc(key.token, "doca_context_close", { contextId: context.contextId });
  const jobs = await db.selectFrom("ai_jobs").select(["id", "session_id", "model_id", "status"]).execute();
  expect(jobs).toHaveLength(2);
  expect(jobs).toContainEqual({ id: chatId, session_id: sid, model_id: grant("chat"), status: "cancelled" });
  expect(jobs).toContainEqual({ id: context.taskId, session_id: null, model_id: null, status: "completed" });
  expect(await db.selectFrom("ai_calls").select("job_id").distinct().execute()).toEqual([{ job_id: chatId }]);
  expect(await db.selectFrom("ai_operations").select("job_id").execute()).toEqual([{ job_id: context.taskId }]);
  expect(await db.selectFrom("resources").select("id").where("title", "=", approval.data.title).execute())
    .toEqual([{ id: created.id }]);
  const audit = await db.selectFrom("security_audit").select(["details", "actor_id", "user_id"])
    .where("action", "=", "mcp.tool.completed").executeTakeFirstOrThrow();
  expect(audit).toMatchObject({ actor_id: owner.id, user_id: owner.id });
  expect(JSON.parse(audit.details)).toMatchObject({
    serviceId: key.service.id, contextId: context.contextId, requestId, tool: "document_create",
  });
});

it("runs MCP without a registered chat assistant and rechecks plugin approval and exposure at invocation", async () => {
  const { service: initial } = await service();
  const active = await activeMcpService(db, initial.id);
  // Replace the app's runner with one using a controllable plugin registry.
  await app.close();
  const contributions = new AIContributionHost<AIContributionExecutionContext>();
  const scope = new Context();
  const plugin = new PluginContext(
    scope, { schemaVersion: 1, id: "example.tool", version: "1.0.0", displayName: "Example" },
    {}, new ContributionStore().forContext(scope, "example.tool"),
  );
  provideAI(plugin, db, contributions);
  const ai = plugin.inject(aiServiceToken);
  const id = "example.tool.echo";
  const execute = vi.fn(async () => ({ ok: true }));
  const tool = { id, description: "Echo", inputSchema: { type: "object", properties: {} }, execute };
  const remove = ai.registerTool({ ...tool, approval: "policy" });
  const registry = createAssistantRegistry();
  const resolve = vi.spyOn(registry, "resolve");
  const runner = createAIRunner(db, { contributions, memory: { driver: "sqlite", url: ":memory:" } }, registry);
  const runtime = createMcpRuntime(db, runner);
  try {
    const { contextId, tools, taskId } = await runtime.open(active, owner, "Check tool policy");
    expect(tools.map(tool => tool.id)).toEqual(expect.arrayContaining([id, "document_create"]));
    const created = await runtime.call(active, owner, contextId, "document_create",
      { title: "AI 创建的项目计划", kind: "document" }, randomUUID());
    expect(created.output).toMatchObject({ id: expect.any(String) });
    created.delivered();
    const invoke = () => runtime.call(active, owner, contextId, id, {}, randomUUID());
    const allowed = await invoke();
    expect(allowed.output).toEqual({ ok: true });
    allowed.delivered();
    remove();
    const removeRestricted = ai.registerTool({ ...tool, approval: "always" });
    await expect(invoke()).rejects.toMatchObject({ status: 403, message: expect.stringMatching(/approval/i) });
    removeRestricted();
    contributions.tools.register({ id, exposure: ["chat"], approval: "never", execute });
    await expect(invoke()).rejects.toMatchObject({ status: 403, message: expect.stringMatching(/channel/i) });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(await db.selectFrom("mcp_tool_calls").select("status").where("context_id", "=", contextId)
      .where("tool_id", "=", id).orderBy("status").execute())
      .toEqual([{ status: "completed" }, { status: "failed" }, { status: "failed" }]);
    await runtime.closeContext(active, owner, contextId);
    expect(await db.selectFrom("ai_jobs").select(["id", "session_id", "status"]).execute())
      .toEqual([{ id: taskId, session_id: null, status: "completed" }]);
    expect(await db.selectFrom("ai_operations").select("job_id").execute()).toEqual([{ job_id: taskId }]);
    expect(resolve).not.toHaveBeenCalled();
  } finally {
    await runtime.close();
    await runner.close();
    await plugin.dispose();
  }
});

it("manages standalone MCP executions without creating conversations or deleting saved documents and audit facts", async () => {
  const key = await service(),
    context = await rpc(key.token, "doca_tools", {
      purpose: "Retain the report when deleting its closed execution session",
    });
  const created = await call(key.token, context.contextId, "document_create", {
    format: "markdown",
    title: "Retained after session deletion",
    markdown: "RETAIN_SAVED_REPORT",
  });
  expect(created.id).toBeTruthy();
  expect((await request("GET", "/ai/sessions")).json()).toEqual([]);
  const history = await request("GET", `/me/mcp-executions/${context.taskId}`);
  expect(history.statusCode, history.body).toBe(200);
  expect(history.json().calls).toHaveLength(1);
  expect(history.json().resources).toEqual(expect.arrayContaining([expect.objectContaining({ resource_id: created.id })]));
  expect(
    (await request("DELETE", `/me/mcp-executions/${context.taskId}`)).statusCode,
  ).toBe(409);
  await rpc(key.token, "doca_context_close", { contextId: context.contextId });
  const deleted = await request("DELETE", `/me/mcp-executions/${context.taskId}`);
  expect(deleted.statusCode, deleted.body).toBe(200);
  expect(
    await db
      .selectFrom("mcp_contexts")
      .selectAll()
      .where("id", "=", context.contextId)
      .execute(),
  ).toEqual([]);
  expect(
    await db
      .selectFrom("mcp_tool_calls")
      .selectAll()
      .where("context_id", "=", context.contextId)
      .execute(),
  ).toEqual([]);
  expect(
    await db
      .selectFrom("ai_sessions")
      .selectAll()
      .where("id", "=", context.taskId)
      .execute(),
  ).toEqual([]);
  const saved = await readAIDocument(db, { actor: owner }, created.id);
  expect(JSON.stringify(saved)).toContain("RETAIN_SAVED_REPORT");
  expect(
    (
      await db
        .selectFrom("security_audit")
        .selectAll()
        .where("action", "=", "mcp.tool.completed")
        .execute()
    ).length,
  ).toBeGreaterThan(0);
});

it("executes an image request from its formal MCP task and exposes schemas without provider credentials", async () => {
  await seedHubRuntime(
    db,
    {
      ...aiDefaults,
      imageModel: "image",
      webSearch: {
        provider: "searxng",
        baseUrl: "https://search.example.test",
        apiKey: null,
      },
      vendors: [
        {
          id: "image-vendor",
          name: "Image fixture",
          provider: "openai",
          baseUrl: "https://images.example.test/v1",
          apiKey: "NO_PROVIDER_SECRET_IN_MCP",
          enabled: true,
        },
      ],
      models: [
        {
          id: "image",
          vendorId: "image-vendor",
          model: "gpt-image-test",
          alias: "Image",
          enabled: true,
          tools: false,
          maxInput: 32000,
          maxOutput: 1000,
          imageGeneration: true,
          imageProfile: "gpt-image-2",
          imageRate: 250,
        },
      ],
    },
    0,
  );
  const key = await service(),
    context = await rpc(key.token, "doca_tools", {
      purpose: "生成一张测试图片，并检查工具目录",
    });
  expect(context.error, JSON.stringify(context)).toBeUndefined();
  expect(context.tools.map((tool: any) => tool.id)).toEqual(
    expect.arrayContaining([
      "image_generate",
      "image_reference_generate",
      "image_edit",
      "image_view",
      "http_request",
      "web_fetch",
      "web_search",
      "knowledge_book",
      "secret_write",
      "note_write",
    ]),
  );
  const described = await rpc(key.token, "doca_describe_tools", {
    contextId: context.contextId,
    tools: ["image_generate", "image_edit"],
  });
  expect(described[0].inputSchema).toBeTruthy();
  expect(JSON.stringify(described)).not.toContain("NO_PROVIDER_SECRET_IN_MCP");
  let calls = 0;
  imageFetch = async () => {
    calls++;
    return Response.json({
      data: [
        {
          b64_json: (
            await sharp({
              create: {
                width: 1024,
                height: 1024,
                channels: 3,
                background: "#248a66",
              },
            })
              .png()
              .toBuffer()
          ).toString("base64"),
        },
      ],
      usage: { input_tokens: 12, output_tokens: 30 },
    });
  };
  const requestId = randomUUID();
  const image = await call(
    key.token,
    context.contextId,
    "image_generate",
    { prompt: "生成一张测试图片", size: "1024x1024" },
    undefined,
    requestId,
  );
  expect(image.error, JSON.stringify(image)).toBeUndefined();
  expect(image.state).toBe("saved");
  expect(image.assetId).toBeTruthy();
  expect(image.rawCandidate).toBeTruthy();
  expect(
    (
      await call(
        key.token,
        context.contextId,
        "image_generate",
        { prompt: "生成一张测试图片", size: "1024x1024" },
        undefined,
        requestId,
      )
    ).error,
  ).toBeDefined();
  expect(calls).toBe(1);
  const file = await db.selectFrom("file_items").selectAll()
    .where("storage_object_id", "=", image.assetId).executeTakeFirstOrThrow();
  expect(JSON.parse(file.metadata)).toMatchObject({ aiTaskId: context.taskId });
  expect(JSON.parse(file.metadata)).not.toHaveProperty("aiSessionFolder");
  const separate = await rpc(key.token, "doca_tools", { purpose: "Independent tool execution" });
  const denied = await call(key.token, separate.contextId, "image_view", { referenceImageIds: [image.assetId] });
  expect(denied.error).toBeDefined();
  expect(calls).toBe(1);
  expect(await db.selectFrom("ai_calls").select("id").execute()).toHaveLength(
    1,
  );
  const canceledContext = await rpc(key.token, "doca_tools", { purpose: "Cancel an in-flight standalone image task" });
  const provider = imageFetch;
  let started!: () => void, release!: () => void;
  const began = new Promise<void>(resolve => { started = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  imageFetch = async (...args) => { started(); await gate; return provider(...args); };
  const canceledRequestId = randomUUID();
  const pending = call(key.token, canceledContext.contextId, "image_generate", { prompt: "Generate a cancellable fixture", size: "1024x1024" }, undefined, canceledRequestId);
  await began;
  expect((await request("POST", `/me/mcp-executions/${canceledContext.taskId}/cancel`, {})).statusCode).toBe(200);
  release();
  expect((await pending).error.status).toBe(409);
  const canceledCall = await db.selectFrom("mcp_tool_calls").select("status").where("request_id", "=", canceledRequestId).executeTakeFirstOrThrow();
  expect(canceledCall.status).toBe("interrupted");
  const usage = await db.selectFrom("ai_calls").selectAll().where("job_id", "=", canceledContext.taskId).executeTakeFirstOrThrow();
  expect(usage.state).toBe("confirmed");
  expect(await db.selectFrom("file_items").select("id").execute()).toHaveLength(1);
});

it("isolates execution ownership, cancels its lease and preserves existing ordinary conversations", async () => {
  const chat = (await request("POST", "/ai/sessions", { title: "Ordinary conversation" })).json();
  const key = await service(), context = await rpc(key.token, "doca_tools", { purpose: "Cancelable task" });
  expect((await request("GET", "/ai/sessions")).json().map((row: any) => row.id)).toEqual([chat.id]);
  const otherLogin = await request("POST", "/auth/login", { login: "other", password }, "");
  const otherCookie = String(otherLogin.headers["set-cookie"]).split(";")[0]!;
  for (const method of ["GET", "DELETE"] as const)
    expect((await request(method, `/me/mcp-executions/${context.taskId}`, undefined, otherCookie)).statusCode).toBe(404);
  expect((await request("POST", `/me/mcp-executions/${context.taskId}/cancel`, {}, otherCookie)).statusCode).toBe(404);
  expect((await request("POST", `/me/mcp-executions/${context.taskId}/cancel`, {})).statusCode).toBe(200);
  const task = await db.selectFrom("ai_jobs").selectAll().where("id", "=", context.taskId).executeTakeFirstOrThrow();
  expect(task).toMatchObject({ status: "interrupted", cancelled: 1, lease: null, session_id: null, model_id: null });
  expect((await call(key.token, context.contextId, "document_exists", { resourceId: randomUUID() })).error).toBeDefined();
  expect((await request("DELETE", `/me/mcp-executions/${context.taskId}`)).statusCode).toBe(200);
  expect((await request("GET", `/ai/sessions/${chat.id}`)).statusCode).toBe(200);
});

it("excludes retained historical MCP conversations without converting or deleting their records", async () => {
  const key = await service(), context = await rpc(key.token, "doca_tools", { purpose: "Separate new task" });
  await rpc(key.token, "doca_context_close", { contextId: context.contextId });
  const chat = (await request("POST", "/ai/sessions", { title: "Historical MCP execution" })).json();
  await db.updateTable("mcp_contexts").set({ session_id: chat.id }).where("id", "=", context.contextId).execute();
  await db.updateTable("ai_jobs").set({ session_id: chat.id, model_id: "mcp-client" }).where("id", "=", context.taskId).execute();
  const before = await db.selectFrom("ai_sessions").selectAll().execute();
  expect((await request("GET", "/ai/sessions")).json()).toEqual([]);
  expect((await request("GET", `/ai/sessions/${chat.id}`)).statusCode).toBe(404);
  expect((await request("POST", `/ai/sessions/${chat.id}/messages`, {})).statusCode).toBe(404);
  expect((await request("GET", "/me/mcp-executions")).json()).toEqual([]);
  expect(await db.selectFrom("ai_sessions").selectAll().execute()).toEqual(before);
});

const ragIds = ["rag_retrieve", "document_outline"];

it("keeps new retrieval tools out of existing all grants for both service kinds", async () => {
  const personal = await service();
  const company = await service("admin");
  for (const key of [personal, company]) {
    const current = await activeMcpService(db, key.service.id);
    expect(allowsMcpTool(current, "knowledge_search")).toBe(true);
    expect(allowsMcpTool(current, "document_read")).toBe(true);
    for (const id of ragIds) expect(allowsMcpTool(current, id)).toBe(false);
  }
  const enabled = await request("PUT", "/admin/search/rag", { enabled: true });
  expect(enabled.statusCode, enabled.body).toBe(200);
  for (const { token, service: entry } of [personal, company]) {
    const userId = entry.kind === "admin" ? other.id : undefined;
    const { contextId, tools } = await rpc(token, "doca_tools", { purpose: "existing service", userId });
    expect(tools.filter(({ id }: { id: string }) => ragIds.includes(id))).toEqual([]);
    for (const tool of ragIds) {
      const described = await rpc(token, "doca_describe_tools", { contextId, tools: [tool], userId });
      expect(described.error.status).toBe(403);
      expect((await call(token, contextId, tool, {}, userId)).error.status).toBe(403);
    }
  }
});

it("opens only explicitly selected outlines for the target user and respects a live site disable", async () => {
  const { token } = await service("admin", { grantMode: "selected", toolIds: ["document_outline"] });
  const userId = other.id;
  const args = { purpose: "team outline", userId };
  const disabled = await rpc(token, "doca_tools", args);
  expect(disabled.tools).toEqual([]);
  const enabled = await request("PUT", "/admin/search/rag", { enabled: true });
  expect(enabled.statusCode, enabled.body).toBe(200);
  const { tools, contextId } = await rpc(token, "doca_tools", args);
  expect(tools.map(({ id }: { id: string }) => id)).toEqual(["document_outline"]);
  const describe = () => rpc(token, "doca_describe_tools", { contextId, tools: ["document_outline"], userId });
  expect((await describe())[0].inputSchema.required).toContain("resourceId");
  const doc = await createContent(db).create(other, {
    kind: "document", format: "markdown", title: "Outline", markdown: "# Meeting notes\nAction items",
  });
  const privateDoc = await createContent(db).create(owner, {
    kind: "document", format: "markdown", title: "Private", markdown: "# PRIVATE_ADMIN_DATA",
  });
  const outline = (resourceId: string) => call(token, contextId, "document_outline", { resourceId }, userId);
  const response = await outline(doc.id);
  expect(response).toMatchObject({ resourceId: doc.id, view: "outline", outline: expect.any(Object) });
  expect(JSON.stringify(response.outline)).toContain("Meeting notes");
  expect(response).not.toHaveProperty("operations");
  const denied = await outline(privateDoc.id);
  expect([403, 404]).toContain(denied.error.status);
  expect(JSON.stringify(denied)).not.toContain("PRIVATE_ADMIN_DATA");
  for (const id of ["rag_retrieve", "document_read"])
    expect((await call(token, contextId, id, {}, userId)).error.status).toBe(403);
  pluginServices(db).policies.set("deny-outline", {
    id: "deny-outline",
    async check(input) {
      if (input.principalId === userId && input.action === "document.outline") fail(403, "Denied");
    },
  });
  expect((await describe()).error.status).toBe(403);
  expect((await outline(doc.id)).error.status).toBe(403);
  pluginServices(db).policies.delete("deny-outline");
  expect((await describe())[0].id).toBe("document_outline");
  expect((await request("PUT", "/admin/search/rag", { enabled: false })).statusCode).toBe(200);
  expect((await describe()).error.status).toBe(403);
  expect((await outline(doc.id)).error.status).toBe(403);
});

const meili = process.env.TEST_DOCA_CHUNK_MEILI;
it.runIf(meili)("retrieves authorized passages through an opted-in personal MCP service on a live index", async () => {
  if (!meili || !/^http:\/\/127\.0\.0\.1:\d+$/.test(meili)) throw new Error("Use a disposable loopback instance");
  const indexName = "mcp_" + randomUUID();
  const credentials = (await request("GET", "/admin/service-credentials")).json();
  credentials.config.search.allowedOrigins = [meili];
  expect((await request("PUT", "/admin/service-credentials", credentials)).statusCode).toBe(200);
  const doc = await createContent(db).create(owner, {
    kind: "document", format: "markdown", title: "Evidence", markdown: "# Agenda\nCopperstone roadmap",
  });
  await createContent(db).create(other, {
    kind: "document", format: "markdown", title: "Hidden", markdown: "# Agenda\nCopperstone private",
  });
  try {
    const saved = await request("PUT", "/admin/search", {
      enabled: true, endpoint: meili, indexName, imageRecognitionEnabled: false, reconcileIntervalHours: 6,
    });
    expect(saved.statusCode, saved.body).toBe(200);
    await vi.waitFor(async () => {
      const { indexing, lastError } = (await request("GET", "/admin/search")).json();
      expect(lastError).toBeFalsy();
      expect(indexing).toBe(false);
    }, { timeout: 30_000, interval: 200 });
    expect((await request("PUT", "/admin/search/rag", { enabled: true })).statusCode).toBe(200);
    const { token } = await service("personal", { grantMode: "selected", toolIds: ["rag_retrieve"] });
    const { contextId, tools } = await rpc(token, "doca_tools", { purpose: "personal citations" });
    expect(tools.map(({ id }: { id: string }) => id)).toEqual(["rag_retrieve"]);
    const result = await call(token, contextId, "rag_retrieve", { query: "Copperstone" });
    expect(result).toMatchObject({ items: [{
      sourceKind: "document", sourceId: doc.id, text: expect.stringContaining("Copperstone roadmap"),
      anchor: { content_hash: expect.stringMatching(/^[a-f0-9]{64}$/) },
    }] });
    expect(JSON.stringify(result)).not.toContain("Copperstone private");
  } finally {
    await app.close();
    const options = { redirect: "error" as const, signal: AbortSignal.timeout(10_000) };
    const indexes = await (await fetch(meili + "/indexes?limit=1000", options)).json();
    for (const { uid } of indexes.results) {
      if (!uid.startsWith(indexName + "__")) continue;
      const deleted = await fetch(meili + "/indexes/" + encodeURIComponent(uid), { ...options, method: "DELETE" });
      expect(deleted.ok).toBe(true);
      await waitForSearchTask(await deleted.json(), async (path) => (await fetch(meili + path, options)).json(), () => false);
    }
  }
}, 60_000);

it.each(["service", "site"])("discards a retrieval result after a concurrent %s revocation", async (scope) => {
  const { service: initial } = await service("personal", { grantMode: "selected", toolIds: ["rag_retrieve"] });
  const active = await activeMcpService(db, initial.id);
  expect((await request("PUT", "/admin/search/rag", { enabled: true })).statusCode).toBe(200);
  const aborted = vi.fn();
  const runtime = createMcpRuntime(db, {
    externalTools: async (_job, _signal, access) => ({
      tools: [], skills: [],
      call: async (id) => {
        await access.authorize(id);
        if (scope === "service") {
          await db.updateTable("mcp_services").set({
            revision: active.revision + 1, grant_mode: "all", tool_ids: "[]",
          }).where("id", "=", active.id).execute();
        } else {
          await db.updateTable("search_settings").set({ rag_enabled: 0 })
            .where("id", "=", "system").execute();
        }
        return { output: { items: ["revoked"] }, modelOutput: undefined, aborted, delivered() {} };
      },
    }),
  });
  try {
    const { contextId } = await runtime.open(active, owner, "retrieve passages");
    await expect(runtime.call(active, owner, contextId, "rag_retrieve", {}, randomUUID()))
      .rejects.toMatchObject({ status: 403 });
    expect(aborted).toHaveBeenCalledOnce();
  } finally {
    await runtime.close();
  }
});

const reviewIds = [
  "resource_list", "library_children", "comment_list", "comment_thread", "notification_list",
  "comment_create", "comment_reply", "comment_resolve", "comment_reopen", "notification_mark_read",
];

it("reserves review tools for explicit selected grants, including discovery and description", async () => {
  const list = await request("GET", "/me/mcp-services/catalog");
  expect(list.json().tools.map((t: any) => t.id)).toEqual(expect.arrayContaining(reviewIds));
  for (const settings of [{}, { grantMode: "selected", toolIds: ["document_read"] }]) {
    const { token } = await service("personal", settings);
    const ctx = await rpc(token, "doca_tools", { purpose: "ordinary documents" });
    expect(ctx.tools.filter((t: any) => reviewIds.includes(t.id))).toHaveLength(0);
    for (const id of reviewIds) {
      const desc = await rpc(token, "doca_describe_tools", { contextId: ctx.contextId, tools: [id] });
      expect(desc.error.status).toBe(403);
      expect((await call(token, ctx.contextId, id, {})).error.status).toBe(403);
    }
  }
  for (const tool of reviewIds.slice(5)) {
    const invalid = await request("POST", "/me/mcp-services", { ...all, grantMode: "selected", toolIds: [tool] });
    expect(invalid.statusCode).toBe(400);
  }
});

it("opts in on the same credential, reads a directory and verifies discussion writes and conflicts", async () => {
  const { service: current, token } = await service();
  const original = await rpc(token, "doca_tools", { purpose: "before opt-in" });
  const update = await request("PUT", "/me/mcp-services/" + current.id, {
    ...all, grantMode: "selected", toolIds: reviewIds, revision: current.revision,
  });
  expect(update.statusCode, update.body).toBe(200);
  expect((await call(token, original.contextId, "resource_list", { scope: "mine" })).error.status).toBe(404);
  const ctx = await rpc(token, "doca_tools", { purpose: "review discussion" });
  expect(ctx.tools.map((t: any) => t.id).sort()).toEqual([...reviewIds].sort());
  const described = await rpc(token, "doca_describe_tools", { contextId: ctx.contextId, tools: ["comment_reply"] });
  expect(described[0].inputSchema.required).toContain("threadStamp");
  const content = createContent(db);
  const library = await content.create(owner, { kind: "library", format: "rich_text", title: "Review" });
  const doc = await content.create(owner, { kind: "document", format: "markdown", libraryId: library.id, title: "Proposal", markdown: "# Proposal\n\nNot in metadata" });
  const invoke = (id: string, input: Record<string, unknown>, requestId = randomUUID()) =>
    call(token, ctx.contextId, id, input, undefined, requestId);
  const libraries = await invoke("resource_list", { scope: "libraries", q: "Review" });
  expect(libraries.items.map((r: any) => r.id)).toContain(library.id);
  const page = await invoke("library_children", { libraryId: library.id });
  expect(page.items[0]).toMatchObject({ id: doc.id, title: "Proposal", hasChildren: false });
  expect(JSON.stringify(page)).not.toContain("Not in metadata");
  const personal = await content.create(owner, {
    kind: "document", format: "markdown", title: "Personal", markdown: "# Personal\n\nNot in metadata",
  });
  const visible = await invoke("resource_list", { scope: "mine", q: "Personal" });
  expect(visible.items.map((r: any) => r.id)).toContain(personal.id);
  const hidden = await invoke("resource_list", { scope: "mine", q: "Not in metadata" });
  expect(hidden.items).toHaveLength(0);
  const resourceId = doc.id;
  expect((await invoke("comment_create", { resourceId, text: "hidden", anchor: "{}" })).error.status).toBe(400);
  const root = await invoke("comment_create", { resourceId, text: "Please review" });
  const target = { resourceId, commentId: root.commentId };
  const thread = await invoke("comment_thread", target);
  expect(thread.root.text).toBe("Please review");
  const requestId = randomUUID();
  const mutation = { resourceId, rootId: root.commentId, threadStamp: thread.threadStamp };
  const input = { ...mutation, text: "Reply exactly once" };
  const reply = await invoke("comment_reply", input, requestId);
  expect(reply.rootId).toBe(root.commentId);
  expect((await invoke("comment_reply", input, requestId)).error.status).toBe(409);
  expect((await invoke("comment_resolve", { ...mutation, version: thread.root.version })).error.status).toBe(409);
  const next = await invoke("comment_thread", { resourceId, commentId: reply.commentId });
  expect(next.replies).toHaveLength(1);
  expect(next.target.text).toBe(input.text);
  const closed = await invoke("comment_resolve", { ...mutation, version: next.root.version, threadStamp: next.threadStamp });
  expect(closed.resolved).toBe(true);
  expect((await invoke("comment_list", { resourceId, state: "open" })).items).toEqual([]);
  const resolved = await invoke("comment_thread", target);
  const reopened = await invoke("comment_reopen", { ...mutation, version: resolved.root.version, threadStamp: resolved.threadStamp });
  expect(reopened.resolved).toBe(false);
  expect((await invoke("notification_list", {})).items).toEqual([]);
  expect((await invoke("notification_mark_read", { notificationId: randomUUID() })).error).toBeTruthy();
  expect((await content.commentPage(owner, resourceId)).items.map((r) => r.body)).toContain(input.text);
});

it("uses the delegated identity for review tools and rejects changed grants and cancelled tasks", async () => {
  const { token, service: current } = await service("admin", { grantMode: "selected", toolIds: reviewIds });
  const open = (userId: string) => rpc(token, "doca_tools", { userId, purpose: "review private discussion" });
  const delegated = await open(other.id);
  const doc = await createContent(db).create(owner, { kind: "document", format: "rich_text", title: "Owner only" });
  const target = { resourceId: doc.id, text: "must not be saved" };
  expect((await call(token, delegated.contextId, "comment_create", target, other.id)).error.status).toBe(404);
  expect((await call(token, delegated.contextId, "comment_create", target, owner.id)).error.status).toBe(404);
  const mine = await open(owner.id);
  await db.updateTable("ai_jobs").set({ cancelled: 1 }).where("id", "=", mine.taskId).execute();
  expect((await call(token, mine.contextId, "comment_create", target, owner.id)).error.status).toBe(409);
  const stale = await open(owner.id);
  await db.updateTable("mcp_services").set({ revision: current.revision + 1 }).where("id", "=", current.id).execute();
  expect((await call(token, stale.contextId, "comment_create", target, owner.id)).error.status).toBe(404);
  expect((await createContent(db).commentPage(owner, doc.id)).items).toHaveLength(0);
});

it("invalidates open document and recipient clients after MCP commits without replaying editor state", async () => {
  const content = createContent(db);
  const doc = await content.create(owner, { kind: "document", format: "rich_text", title: "Review pushes" });
  await content.permissions(owner, doc.id, {
    version: doc.version,
    accessMode: "custom",
    visibility: "invited",
    grants: [{ userId: other.id, role: "commenter" }],
  });
  const { token } = await service("admin", { grantMode: "selected", toolIds: reviewIds });
  const writer = await rpc(token, "doca_tools", { purpose: "Discuss", userId: other.id });
  const reader = await rpc(token, "doca_tools", { purpose: "Inspect notices", userId: owner.id });
  const login = await request("POST", "/auth/login", { login: "other", password }, "");
  const listen = async (session: string) => {
    const headers = { host: "localhost:39471", origin, cookie: session };
    const socket = await app.injectWS("/api/v1/ws", { headers, rawHeaders: Object.entries(headers).flat() });
    const messages: { type: string; room?: string }[] = [];
    socket.on("message", (raw) => messages.push(JSON.parse(String(raw))));
    return { socket, messages };
  };
  const recipient = await listen(cookie);
  const editor = await listen(String(login.headers["set-cookie"]).split(";")[0]!);
  try {
    editor.socket.send(JSON.stringify({
      type: "join", room: doc.id, id: "review", protocolVersion: 1, codec: "slate-kit", schemaVersion: 3,
    }));
    const saw = (type: string) => editor.messages.some((m) => m.type === type);
    await expect.poll(() => saw("sync-response")).toBe(true);
    editor.messages.length = recipient.messages.length = 0;

    const sent = await call(token, writer.contextId, "comment_create", {
      resourceId: doc.id, text: "Only in the discussion",
    }, other.id);
    expect(sent.commentId).toBeTruthy();
    await expect.poll(() => saw("document.changed")).toBe(true);
    const notices = () => recipient.messages.filter((m) => m.type === "notifications.changed");
    await expect.poll(() => notices().length).toBe(1);
    expect(notices()).toEqual([{ type: "notifications.changed" }]);
    expect(saw("sync-response")).toBe(false);
    expect(JSON.stringify(editor.messages)).not.toContain("Only in the discussion");

    const page = await call(token, reader.contextId, "notification_list", {}, owner.id);
    expect(page.items).toMatchObject([{ commentId: sent.commentId, read: false }]);
    const selection = { notificationId: page.items[0].notificationId };
    const marked = await call(token, reader.contextId, "notification_mark_read", selection, owner.id);
    expect(marked.changed).toBe(true);
    await expect.poll(() => notices().length).toBe(2);
    const readback = await call(token, reader.contextId, "notification_list", selection, owner.id);
    expect(readback.items).toMatchObject([{ ...selection, read: true }]);
  } finally {
    recipient.socket.terminate();
    editor.socket.terminate();
  }
});

it("keeps a committed comment and its completed receipt when cancelled during realtime delivery", async () => {
  const { service: initial } = await service("personal", {
    grantMode: "selected", toolIds: ["comment_thread", "comment_create"],
  });
  const active = await activeMcpService(db, initial.id);
  const doc = await createContent(db).create(owner, {
    kind: "document", format: "rich_text", title: "Commit boundary",
  });
  let published = false;
  const runtime = createMcpRuntime(db, {
    externalTools: async () => ({
      tools: [], skills: [], call: async () => { throw Error("Unexpected assistant call"); },
    }),
  }, undefined, async () => {
    await runtime.invalidate(active.id);
    published = true;
  });
  try {
    const { contextId } = await runtime.open(active, owner, "commit boundary");
    const request = randomUUID();
    const { output } = await runtime.call(active, owner, contextId, "comment_create", {
      resourceId: doc.id, text: "Committed before close",
    }, request);
    expect(published).toBe(true);
    const page = await createContent(db).commentPage(owner, doc.id);
    expect(page.items).toHaveLength(1);
    expect(output).toMatchObject({ commentId: page.items[0]!.id });
    expect(await db.selectFrom("mcp_tool_calls").select("status")
      .where("context_id", "=", contextId).where("request_id", "=", request)
      .executeTakeFirstOrThrow()).toEqual({ status: "completed" });
  } finally {
    await runtime.close();
  }
});

it("pages restricted library outlines without granting access to the underlying documents or comments", async () => {
  const content = createContent(db);
  const library = await content.create(owner, { kind: "library", format: "rich_text", title: "Outline" });
  const libraryId = library.id;
  const doc = await content.create(owner, {
    kind: "document", format: "markdown", libraryId, title: "Restricted", markdown: "# Restricted\n\nPrivate body",
  });
  await content.permissions(owner, libraryId, {
    version: (await content.detail(owner, libraryId)).resource.version,
    accessMode: "custom", grants: [{ userId: other.id, role: "reader", includeDescendants: true }],
  });
  await content.permissions(owner, doc.id, {
    version: (await content.detail(owner, doc.id)).resource.version,
    accessMode: "custom", grants: [],
  });
  const template = await db.selectFrom("resources").selectAll().where("id", "=", doc.id).executeTakeFirstOrThrow();
  for (let i = 0; i < 4; i++)
    await db.insertInto("resources").values(Array.from({ length: 25 }, () =>
      ({ ...template, id: randomUUID(), tree_order: 99 }))).execute();
  const { token } = await service("admin", { grantMode: "selected", toolIds: reviewIds });
  const { contextId } = await rpc(token, "doca_tools", { purpose: "browse outline", userId: other.id });
  const list = (extra: Record<string, unknown>) =>
    call(token, contextId, "library_children", { libraryId, ...extra }, other.id);
  const first = await list({});
  expect(first.items).toHaveLength(100);
  const second = await list({ cursor: first.nextCursor });
  expect(second.nextCursor).toBeNull();
  const items = first.items.concat(second.items);
  expect(new Set(items.map((row: { id: string }) => row.id)).size).toBe(101);
  expect(items.find((r: { id: string }) => r.id === doc.id)).toMatchObject({ restricted: true, role: "none" });
  expect(JSON.stringify(items)).not.toContain("Private body");
  expect((await list({ cursor: first.nextCursor, parentId: doc.id })).error.status).toBe(400);
  const denied = await call(token, contextId, "comment_list", { resourceId: doc.id }, other.id);
  expect(denied.error.status).toBe(404);
});

it("does not upgrade an open context when another instance edits grants during an assistant call", async () => {
  const { service: initial } = await service();
  const active = await activeMcpService(db, initial.id);
  const runtime = createMcpRuntime(db, {
    externalTools: async (_job, _signal, access) => ({
      tools: [], skills: [],
      call: async (id) => {
        await db.updateTable("mcp_services").set({
          revision: active.revision + 1, grant_mode: "selected",
          tool_ids: JSON.stringify(["document_read", "comment_list"]),
        }).where("id", "=", active.id).execute();
        await access.authorize(id);
        throw Error("An outdated context must not keep running");
      },
    }),
  });
  try {
    const { contextId } = await runtime.open(active, owner, "read document");
    await expect(runtime.call(active, owner, contextId, "document_read", {}, randomUUID()))
      .rejects.toMatchObject({ status: 403 });
    const updated = await activeMcpService(db, initial.id);
    await expect(runtime.describe(updated, owner, contextId, ["comment_list"])).rejects.toThrow(/unavailable/);
  } finally {
    await runtime.close();
  }
});
