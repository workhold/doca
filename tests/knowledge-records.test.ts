import { storageRuntime } from "@server/adapters/storage.js";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { openTestDatabase } from "./database.js";
import { createApp } from "../apps/server/src/app/create-app.js";
import {
  enqueueMissingKnowledge,
  rebuildKnowledge,
  type KnowledgeIndexer,
} from "@core/modules/knowledge/service.js";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import type { DB } from "@db/index.js";

const origin = "http://localhost:39131";
const password = "test-only-password-2026";
let db: DB;
let app: Awaited<ReturnType<typeof createApp>>;
let directory = "";
let cookie = "";

async function request(
  method: "GET" | "POST" | "PUT",
  path: string,
  payload?: unknown,
  auth = cookie,
  contentType = "application/json",
) {
  return (app.inject as any)({
    method,
    url: "/api/v1" + path,
    headers: {
      host: "localhost:39131",
      origin,
      cookie: auth,
      ...(payload === undefined ? {} : { "content-type": contentType }),
    },
    ...(payload === undefined ? {} : { payload }),
  }) as Promise<any>;
}

async function login(loginName: string) {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: { host: "localhost:39131", origin },
    payload: { login: loginName, password },
  });
  expect(response.statusCode, response.body).toBe(200);
  return String(response.headers["set-cookie"]).split(";")[0]!;
}

it("requires an active reader before rebuilding or relating a document", async () => {
  const created = await request("POST", "/resources", {
    kind: "document",
    format: "markdown",
    title: "Private document",
    markdown: "# Private document\n\nOnly the owner can rebuild this.",
  });
  expect(created.statusCode, created.body).toBe(200);
  const id = created.json().id as string;

  const anonymousRebuild = await request(
    "POST",
    "/knowledge/rebuild",
    { kind: "document", id },
    "",
  );
  expect(anonymousRebuild.statusCode).toBe(401);
  const anonymousGraph = await request(
    "GET",
    "/knowledge/graph",
    undefined,
    "",
  );
  expect(anonymousGraph.statusCode).toBe(401);

  const bob = await login("bob");
  const deniedRebuild = await request(
    "POST",
    "/knowledge/rebuild",
    { kind: "document", id },
    bob,
  );
  expect(deniedRebuild.statusCode).toBe(404);
  const deniedRelated = await request(
    "POST",
    "/knowledge/related",
    { kind: "document", id },
    bob,
  );
  expect(deniedRelated.statusCode).toBe(404);
  expect(
    await db
      .selectFrom("knowledge_chunks")
      .select("id")
      .where("source_id", "=", id)
      .execute(),
  ).toEqual([]);

  const uploaded = await request(
    "POST",
    "/files/items?filename=private.txt",
    Buffer.from("private file"),
    cookie,
    "application/octet-stream",
  );
  expect(uploaded.statusCode, uploaded.body).toBe(200);
  const deniedFile = await request(
    "POST",
    "/knowledge/rebuild",
    { kind: "file", id: uploaded.json().id },
    bob,
  );
  expect(deniedFile.statusCode).toBe(404);
  const deniedFileRelated = await request(
    "POST",
    "/knowledge/related",
    { kind: "file", id: uploaded.json().id },
    bob,
  );
  expect(deniedFileRelated.statusCode).toBe(404);
});

it("rejects revoked and trashed sources even with a stale reader snapshot", async () => {
  const created = await request("POST", "/resources", {
    kind: "document",
    format: "markdown",
    title: "Quasar checkpoint",
    markdown: "Quasar checkpoint evidence",
  });
  expect(created.statusCode, created.body).toBe(200);
  const id = created.json().id as string;
  const source = { kind: "document", id };
  const bob = await login("bob");
  const { id: reader } = await db
    .selectFrom("users")
    .select("id")
    .where("login", "=", "bob")
    .executeTakeFirstOrThrow();
  const changeAccess = async (role: "reader" | null) => {
    const overview = await request(
      "GET",
      `/resources/${id}/permission-overview`,
    );
    const response = await request(
      "PUT",
      `/resources/${id}/members/${reader}`,
      {
        revision: overview.json().authzRevision,
        role,
      },
    );
    expect(response.statusCode, response.body).toBe(200);
  };
  const hits = async (session: string) => {
    const response = await request(
      "POST",
      "/knowledge/search",
      {
        query: "quasar checkpoint",
      },
      session,
    );
    expect(response.statusCode, response.body).toBe(200);
    return response
      .json()
      .items.map((item: { sourceId: string }) => item.sourceId);
  };
  const denied = async (session: string) => {
    for (const path of ["/knowledge/rebuild", "/knowledge/related"]) {
      const response = await request("POST", path, source, session);
      expect(response.statusCode, response.body).toBe(404);
    }
    expect(await hits(session)).not.toContain(id);
  };
  await changeAccess("reader");
  const rebuilt = await request("POST", "/knowledge/rebuild", source, bob);
  expect(rebuilt.statusCode, rebuilt.body).toBe(200);
  expect(await hits(bob)).toContain(id);
  await changeAccess(null);
  const snapshot = await db
    .selectFrom("knowledge_chunks")
    .select("reader_ids")
    .where("source_id", "=", id)
    .executeTakeFirstOrThrow();
  expect(JSON.parse(snapshot.reader_ids)).toContain(reader);
  await denied(bob);
  expect(await hits(cookie)).toContain(id);
  const current = await request("GET", `/resources/${id}`);
  const trashed = await request("POST", `/resources/${id}/trash`, {
    version: current.json().resource.version,
  });
  expect(trashed.statusCode, trashed.body).toBe(200);
  await denied(cookie);
});

it("requeues folder files when direct access or publication changes", async () => {
  const folder = await request("POST", "/files/folders", {
    name: "Indexed shared folder",
    parentId: "shared",
  });
  expect(folder.statusCode, folder.body).toBe(200);
  const folderId = folder.json().id as string;
  const uploaded = await request(
    "POST",
    `/files/items?parentType=folder&parentId=${folderId}&filename=shared.txt`,
    Buffer.from("shared folder content"),
    cookie,
    "application/octet-stream",
  );
  expect(uploaded.statusCode, uploaded.body).toBe(200);
  const fileId = uploaded.json().id as string;
  await db
    .deleteFrom("projection_jobs")
    .where("id", "=", `knowledge:file:${fileId}`)
    .execute();

  const bob = await db
    .selectFrom("users")
    .select("id")
    .where("login", "=", "bob")
    .executeTakeFirstOrThrow();
  const shared = await request("PUT", `/files/folders/${folderId}/shares`, {
    userId: bob.id,
    role: "reader",
  });
  expect(shared.statusCode, shared.body).toBe(200);
  expect(
    await db
      .selectFrom("projection_jobs")
      .select("id")
      .where("id", "=", `knowledge:file:${fileId}`)
      .executeTakeFirst(),
  ).toBeTruthy();

  await db
    .deleteFrom("projection_jobs")
    .where("id", "=", `knowledge:file:${fileId}`)
    .execute();
  const publication = await request(
    "PUT",
    `/files/folders/${folderId}/publication`,
    { enabled: true, revision: 0 },
  );
  expect(publication.statusCode, publication.body).toBe(200);
  expect(
    await db
      .selectFrom("projection_jobs")
      .select("id")
      .where("id", "=", `knowledge:file:${fileId}`)
      .executeTakeFirst(),
  ).toBeTruthy();

  const rebuilt = await request("POST", "/knowledge/rebuild", {
    kind: "file",
    id: fileId,
  });
  expect(rebuilt.statusCode, rebuilt.body).toBe(200);
  const chunk = await db
    .selectFrom("knowledge_chunks")
    .select("reader_ids")
    .where("source_id", "=", fileId)
    .executeTakeFirstOrThrow();
  expect(JSON.parse(chunk.reader_ids)).toEqual(
    expect.arrayContaining(["visibility:authenticated", "visibility:public"]),
  );
});

beforeEach(async () => {
  directory = await mkdtemp(
    join(process.env.TMPDIR ?? "/tmp", "doca-knowledge-test-"),
  );
  db = await openTestDatabase({
    driver: "sqlite",
    path: join(directory, "test.db"),
  });
  const admin = await createUser(
    db,
    { login: "admin", displayName: "管理员", password },
    { bootstrap: true },
  );
  await createUser(
    db,
    { login: "alice", displayName: "Alice", password },
    { actor: { ...admin, admin: 1 } as Actor },
  );
  await createUser(
    db,
    { login: "bob", displayName: "Bob", password },
    { actor: { ...admin, admin: 1 } as Actor },
  );
  app = await createApp(db, {
    origin,
    storage: {
      configuration: storageRuntime().configuration,
      root: join(directory, "uploads"),
      credentials: {},
      endpointHosts: [],
      cdnKeyPairId: undefined,
      cdnPrivateKey: undefined,
    },
  });
  cookie = await login("alice");
});

afterEach(async () => {
  await app?.close();
  await db?.destroy();
  if (directory) await rm(directory, { recursive: true, force: true });
});

it("chunks a document, hides it from other people, and reranks from feedback", async () => {
  const created = await request("POST", "/resources", {
    kind: "document",
    format: "markdown",
    title: "Nebula Roadmap",
    markdown:
      "# Nebula Roadmap\n\nNebula roadmap calibration notes for the mission archive.",
  });
  expect(created.statusCode, created.body).toBe(200);
  const other = await request("POST", "/resources", {
    kind: "document",
    format: "markdown",
    title: "Nebula Archive",
    markdown:
      "# Nebula Archive\n\nNebula roadmap calibration archive for the same mission.",
  });
  expect(other.statusCode, other.body).toBe(200);
  const first = await request("POST", "/knowledge/rebuild", {
    kind: "document",
    id: created.json().id,
  });
  const second = await request("POST", "/knowledge/rebuild", {
    kind: "document",
    id: other.json().id,
  });
  expect(first.json().chunks).toBeGreaterThan(0);
  expect(second.json().chunks).toBeGreaterThan(0);

  const found = await request("POST", "/knowledge/search", {
    query: "nebula roadmap calibration",
  });
  expect(found.statusCode, found.body).toBe(200);
  const items = found.json().items as Array<{
    id: string;
    sourceId: string;
    score: number;
  }>;
  expect(items.length).toBeGreaterThan(1);
  const marked = items[0]!;
  const feedback = await request("POST", "/knowledge/feedback", {
    chunkId: marked.id,
    judgment: "irrelevant",
    query: "nebula roadmap calibration",
  });
  expect(feedback.statusCode, feedback.body).toBe(200);
  const reranked = await request("POST", "/knowledge/search", {
    query: "nebula roadmap calibration",
  });
  expect(reranked.json().items[0].id).not.toBe(marked.id);

  const bob = await login("bob");
  const hidden = await request(
    "POST",
    "/knowledge/search",
    { query: "nebula roadmap calibration" },
    bob,
  );
  expect(hidden.json().items).toEqual([]);
  const graph = await request("GET", "/knowledge/graph", undefined, bob);
  expect(graph.json().sources).toEqual([]);
});

it("lists similar candidates and records a gap when nothing matches", async () => {
  const created = await request("POST", "/resources", {
    kind: "document",
    format: "markdown",
    title: "Nebula Roadmap",
    markdown:
      "# Nebula Roadmap\n\nNebula roadmap calibration notes for the mission archive.",
  });
  const other = await request("POST", "/resources", {
    kind: "document",
    format: "markdown",
    title: "Nebula Archive",
    markdown:
      "# Nebula Archive\n\nNebula roadmap calibration archive for the same mission.",
  });
  await request("POST", "/knowledge/rebuild", {
    kind: "document",
    id: created.json().id,
  });
  await request("POST", "/knowledge/rebuild", {
    kind: "document",
    id: other.json().id,
  });
  const related = await request("POST", "/knowledge/related", {
    kind: "document",
    id: other.json().id,
  });
  expect(related.statusCode, related.body).toBe(200);
  const similar = related
    .json()
    .links.find(
      (link: { relation: string; reason: string }) =>
        link.relation === "similar",
    );
  expect(similar?.reason).toContain("共用");

  // A stored edge must not bring a trashed endpoint back into the graph.
  const id = created.json().id;
  const current = await request("GET", `/resources/${id}`);
  const trash = await request("POST", `/resources/${id}/trash`, {
    version: current.json().resource.version,
  });
  expect(trash.statusCode, trash.body).toBe(200);
  const afterTrash = await request("GET", "/knowledge/graph");
  expect(afterTrash.statusCode, afterTrash.body).toBe(200);
  expect(afterTrash.json().links).toEqual([]);

  const missing = await request("POST", "/knowledge/search", {
    query: "zzzz-missing-topic",
  });
  expect(missing.json().items).toEqual([]);
  const graph = await request("GET", "/knowledge/graph");
  expect(
    graph
      .json()
      .gaps.some(
        (gap: { query: string; status: string }) =>
          gap.query === "zzzz-missing-topic" && gap.status === "open",
      ),
  ).toBe(true);
});

it("marks an open gap covered once a local document matches the query", async () => {
  const missing = await request("POST", "/knowledge/search", {
    query: "星港巡检纪要",
  });
  expect(missing.json().items).toEqual([]);
  const created = await request("POST", "/resources", {
    kind: "document",
    format: "markdown",
    title: "星港巡检纪要",
    markdown: "# 星港巡检纪要\n\n星港巡检纪要已经写入本地文档。",
  });
  expect(created.statusCode, created.body).toBe(200);
  await request("POST", "/knowledge/rebuild", {
    kind: "document",
    id: created.json().id,
  });
  const graph = await request("GET", "/knowledge/graph");
  expect(
    graph
      .json()
      .gaps.some(
        (gap: { query: string; status: string }) =>
          gap.query === "星港巡检纪要" && gap.status === "covered",
      ),
  ).toBe(true);
  const found = await request("POST", "/knowledge/search", {
    query: "星港巡检纪要",
  });
  expect(found.json().items[0].terms.join("、")).toContain("星港");
});

it("suggests folder and library organization without moving files", async () => {
  const library = await request("POST", "/resources", {
    kind: "library",
    format: "rich_text",
    title: "Mission Library",
  });
  expect(library.statusCode, library.body).toBe(200);
  const alpha = await request("POST", "/resources", {
    kind: "document",
    format: "markdown",
    title: "Nebula Alpha",
    markdown: "# Nebula Alpha\n\nNebula notes.",
    libraryId: library.json().id,
  });
  const beta = await request("POST", "/resources", {
    kind: "document",
    format: "markdown",
    title: "Nebula Beta",
    markdown: "# Nebula Beta\n\nMore nebula notes.",
    libraryId: library.json().id,
  });
  expect(alpha.statusCode, alpha.body).toBe(200);
  expect(beta.statusCode, beta.body).toBe(200);
  const libraryLinks = await request("POST", "/knowledge/related", {
    kind: "library",
    id: library.json().id,
  });
  expect(
    libraryLinks
      .json()
      .links.some((link: { relation: string }) => link.relation === "organize"),
  ).toBe(true);

  const folder = await request("POST", "/files/folders", {
    name: "任务资料",
    parentId: null,
  });
  expect(folder.statusCode, folder.body).toBe(200);
  const upload = await request(
    "POST",
    `/files/items?parentType=folder&parentId=${folder.json().id}&filename=Nebula.txt`,
    Buffer.from("nebula file"),
    cookie,
    "application/octet-stream",
  );
  expect(upload.statusCode, upload.body).toBe(200);
  const document = await request("POST", "/resources", {
    kind: "document",
    format: "markdown",
    title: "Nebula Guide",
    markdown: "# Nebula Guide\n\nA nebula guide.",
  });
  await request("POST", "/knowledge/rebuild", {
    kind: "document",
    id: document.json().id,
  });
  const before = await db
    .selectFrom("file_items")
    .select("parent_id")
    .where("name", "=", "Nebula.txt")
    .executeTakeFirst();
  const suggestion = await request("POST", "/knowledge/related", {
    kind: "folder",
    id: folder.json().id,
  });
  expect(
    suggestion
      .json()
      .links.some((link: { relation: string }) => link.relation === "organize"),
  ).toBe(true);
  const after = await db
    .selectFrom("file_items")
    .select("parent_id")
    .where("name", "=", "Nebula.txt")
    .executeTakeFirst();
  expect(after?.parent_id).toBe(before?.parent_id);
});

it("clears only stale document projections for a knowledge book on rebuild", async () => {
  const book = await request("POST", "/resources", {
    kind: "library",
    format: "rich_text",
    title: "Book",
  });
  expect(book.statusCode, book.body).toBe(200);
  const id = book.json().id as string;
  const at = new Date().toISOString();
  const record = {
    id, revision: 1, configuration: "{}", published_release_id: null,
    created_at: at, updated_at: at,
  };
  await db.insertInto("knowledge_books").values(record).execute();
  const { owner_id: user } = await db.selectFrom("resources").select("owner_id")
    .where("id", "=", id).executeTakeFirstOrThrow();
  const chunk = {
    source_id: id, title: "Old projection", text: "Old projection", ordinal: 0,
    anchor: "{}", content_hash: "old", reader_ids: JSON.stringify([user]),
    updated_at: at, parent_key: null, format: null, library_id: null, heading: null,
    acl_hash: null, vector_fingerprint: null, vector_synced_at: null, vector_error: null,
  };
  const stale = randomUUID();
  const keep = randomUUID();
  await db.insertInto("knowledge_chunks").values([
    { ...chunk, source_kind: "document", id: stale },
    { ...chunk, source_kind: "file", id: keep },
  ]).execute();
  const other = randomUUID();
  const link = {
    from_kind: "document", from_id: id, to_kind: "document", to_id: other,
    score: 1, relation: "similar", reason: "old", created_at: at,
  };
  const organize = randomUUID();
  const unrelated = randomUUID();
  await db.insertInto("knowledge_links").values([
    { ...link, id: randomUUID() },
    { ...link, id: randomUUID(), from_id: other, to_id: id },
    { ...link, id: organize, relation: "organize" },
    { ...link, id: unrelated, from_kind: "file" },
  ]).execute();
  await db.insertInto("knowledge_link_hides").values({
    user_id: user, link_id: organize, created_at: at,
  }).execute();
  await db.insertInto("knowledge_feedback").values({
    id: randomUUID(), user_id: user, chunk_id: stale,
    judgment: "useful", query: "projection", created_at: at,
  }).execute();
  const remote = new Set<string>([stale, keep]);
  const indexer: KnowledgeIndexer = {
    async replace(removed, docs) {
      for (const key of removed) remote.delete(key);
      for (const doc of docs) remote.add(doc.id);
    },
    async search() { return null; },
  };
  for (let pass = 0; pass < 2; pass++) {
    expect(await rebuildKnowledge(db, "document", id, indexer)).toEqual({ chunks: 0 });
    expect(remote).toEqual(new Set([keep]));
    expect(await db.selectFrom("knowledge_chunks").select("id").execute()).toEqual([{ id: keep }]);
    const links = await db.selectFrom("knowledge_links").select("id").execute();
    expect(new Set(links.map((row) => row.id))).toEqual(new Set([organize, unrelated]));
    expect(await db.selectFrom("knowledge_books").selectAll().execute()).toEqual([record]);
    expect(await db.selectFrom("knowledge_link_hides").select("link_id").execute()).toEqual([{ link_id: organize }]);
    expect(await db.selectFrom("knowledge_feedback").select("chunk_id").execute()).toEqual([{ chunk_id: stale }]);
  }
});

it("queues missing document attachments but skips book attachments", async () => {
  const doc = await request("POST", "/resources", {
    kind: "document",
    format: "markdown",
    title: "Manual",
    markdown: "Manual",
  });
  const book = await request("POST", "/resources", {
    kind: "library",
    format: "rich_text",
    title: "Book",
  });
  expect(doc.statusCode, doc.body).toBe(200);
  expect(book.statusCode, book.body).toBe(200);
  const at = new Date().toISOString();
  await db
    .insertInto("knowledge_books")
    .values({
      id: book.json().id,
      revision: 1,
      configuration: "{}",
      published_release_id: null,
      created_at: at,
      updated_at: at,
    })
    .execute();
  const jobs = [];
  for (const parent of [doc, book]) {
    const file = await request(
      "POST",
      "/files/items?filename=test.txt",
      Buffer.from("example"),
      cookie,
      "application/octet-stream",
    );
    expect(file.statusCode, file.body).toBe(200);
    const { id } = file.json();
    await db
      .updateTable("file_items")
      .set({
        parent_type: "document",
        parent_id: parent.json().id,
      })
      .where("id", "=", id)
      .execute();
    jobs.push(`knowledge:file:${id}`);
  }
  await db.deleteFrom("projection_jobs").where("id", "in", jobs).execute();
  await enqueueMissingKnowledge(db);
  const queued = await db
    .selectFrom("projection_jobs")
    .select("id")
    .where("id", "in", jobs)
    .execute();
  expect(queued).toEqual([{ id: jobs[0] }]);
});

it("keeps file extract text in a chunk without rewriting the extract record", async () => {
  const upload = await request(
    "POST",
    "/files/items?filename=calibration.txt",
    Buffer.from("plain"),
    cookie,
    "application/octet-stream",
  );
  expect(upload.statusCode, upload.body).toBe(200);
  const item = upload.json();
  const result = JSON.stringify({
    parts: [{ type: "text", text: "轨道校准手册正文" }],
  });
  await db
    .insertInto("file_extracts")
    .values({
      storage_object_id: item.storage_object_id,
      status: "ready",
      result,
      error: null,
      updated_at: new Date().toISOString(),
    })
    .onConflict((oc) =>
      oc
        .column("storage_object_id")
        .doUpdateSet({ status: "ready", result, error: null }),
    )
    .execute();
  const rebuilt = await request("POST", "/knowledge/rebuild", {
    kind: "file",
    id: item.id,
  });
  expect(rebuilt.json().chunks).toBeGreaterThan(0);
  const chunk = await db
    .selectFrom("knowledge_chunks")
    .select(["text", "parent_key", "format"])
    .where("source_id", "=", item.id)
    .executeTakeFirstOrThrow();
  expect(chunk.text).toContain("轨道校准手册正文");
  expect(chunk.format).toBe("file");
  expect(chunk.parent_key).toBe(`file_obj:${item.storage_object_id}`);
  const stored = await db
    .selectFrom("file_extracts")
    .select("result")
    .where("storage_object_id", "=", item.storage_object_id)
    .executeTakeFirstOrThrow();
  expect(stored.result).toBe(result);
  const found = await request("POST", "/knowledge/search", {
    query: "轨道校准",
  });
  expect(
    found
      .json()
      .items.some((hit: { sourceKind: string }) => hit.sourceKind === "file"),
  ).toBe(true);
});
