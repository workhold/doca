import { afterEach, beforeEach, expect, it } from "vitest";
import {
  addFileCopies,
  addSearchUsers,
  resource,
} from "./fixtures/chunk-sources.js";
import { createChunkMeili } from "./fixtures/chunk-meili.js";
import { openTestDatabase } from "./database.js";
import type { DB } from "@db/index.js";
import {
  allChunkProjections,
  chunkProjectionsForIds,
  chunkProjectionsForSource,
  createChunkSource,
  type ChunkProjection,
} from "../apps/server/src/services/search/chunk-source.js";
import type { SearchQueryContext } from "../apps/server/src/services/search/sources.js";
import { rebuildKnowledge } from "@core/modules/knowledge/service.js";

let db: DB;
const now = () => new Date().toISOString();

beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  await addSearchUsers(db);
});

afterEach(async () => {
  await db.destroy();
});

async function addDocument(id: string, title: string, text: string) {
  await db.insertInto("resources").values(resource(id, title)).execute();
  await db
    .insertInto("document_states")
    .values({
      resource_id: id,
      codec: "plain",
      checkpoint: "",
      checkpoint_seq: 0,
      seq: 0,
      text,
      updated_at: now(),
    })
    .execute();
}

type Context = Extract<SearchQueryContext, { kind: "chunks" }>;
const query = "helicopter";
const context: Context = {
  kind: "chunks",
  sourceKind: "document",
  actor: { id: "u", display_name: "U", admin: 0 },
  scoped: {},
  retrievalQuery: query,
};
const guest: Context = { ...context, actor: { ...context.actor, id: "guest" } };

async function all() {
  const results: ChunkProjection[] = [];
  for await (const batch of allChunkProjections(db)) results.push(...batch);
  return results;
}

async function authorized(ids: string[], ctx = context) {
  return [
    ...(await createChunkSource(db).authorize({
      context: ctx,
      query,
      candidateIds: ids,
    })),
  ];
}

async function hydrated(ids: string[], ctx = context) {
  return createChunkSource(db).hydrate({ context: ctx, query, ids });
}

it("projects canonical titles, repairs missing metadata, excludes books, and preserves vector state on ACL changes", async () => {
  await addDocument("d", "Empty", "");
  await addDocument("book", "Book", "hidden");
  await db
    .insertInto("knowledge_books")
    .values({
      id: "book",
      revision: 1,
      configuration: "{}",
      published_release_id: null,
      created_at: now(),
      updated_at: now(),
    })
    .execute();
  await rebuildKnowledge(db, "document", "d");
  await db
    .updateTable("knowledge_chunks")
    .set({ parent_key: null, acl_hash: null, vector_fingerprint: "same" })
    .where("source_id", "=", "d")
    .execute();
  const rows = await all();
  expect(rows).toHaveLength(1);
  const row = rows[0]!;
  expect(row).toMatchObject({
    text: "Empty",
    metadata: {
      title: "Empty",
      parent_key: "doc:d",
      source_kind: "document",
      source_id: "d",
      owner_id: "u",
      format: "rich_text",
      heading: "Empty",
      vector_fingerprint: "same",
    },
  });
  expect(row.metadata.reader_ids).toEqual(
    expect.arrayContaining([
      "u",
      "visibility:public",
      "visibility:authenticated",
    ]),
  );
  expect(row.metadata.updated_at_ts).toBeGreaterThan(0);
  expect(await chunkProjectionsForIds(db, [row.id, "unknown"])).toEqual(rows);
  await db
    .updateTable("resources")
    .set({ visibility: "invited" })
    .where("id", "=", "d")
    .execute();
  const [privateRow] = await chunkProjectionsForIds(db, [row.id]);
  expect(privateRow?.metadata.reader_ids).toEqual(["u"]);
  expect(privateRow?.metadata.acl_hash).not.toBe(row.metadata.acl_hash);
  expect(await chunkProjectionsForSource(db, "document", "d")).toEqual([
    privateRow,
  ]);
  await db
    .updateTable("document_states")
    .set({ text: "# New\nbody" })
    .where("resource_id", "=", "d")
    .execute();
  expect(
    (await chunkProjectionsForSource(db, "document", "d"))[0]?.metadata,
  ).toMatchObject({ heading: "New", vector_fingerprint: null });
});

it("prepares positive filters and a distinct parent without enumerating candidates", async () => {
  const source = createChunkSource(db);
  const scoped = {
    format: "markdown",
    ownerIds: ['u" OR 1'],
    libraryIds: ["library"],
  };
  const prepared = await source.prepareQuery!({
    context: { ...context, scoped, vector: [1, 2], minScore: 0.4 },
    query,
  });
  expect(prepared).toMatchObject({
    distinct: "parent_key",
    vector: [1, 2],
    semantic: true,
    rankingScoreThreshold: 0.4,
    overfetch: true,
    limit: 100,
  });
  expect(prepared?.candidateIds).toBeUndefined();
  expect(prepared?.filter).toEqual(
    expect.arrayContaining([
      'reader_ids IN ["u","visibility:authenticated","visibility:public"]',
      'source_kind = "document"',
      'format = "markdown"',
      'owner_id IN ["u\\" OR 1"]',
      'library_id IN ["library"]',
    ]),
  );
  expect(
    (
      await source.prepareQuery!({
        context: { ...context, chunkResults: true },
        query,
      })
    )?.distinct,
  ).toBeUndefined();
});

it("expands inherited group access, enforces live document scope and rechecks after revocation", async () => {
  await addDocument("parent", "Parent", "");
  await addDocument("d", "Flight", "# Takeoff\nrotorcraft");
  await db.updateTable("resources").set({ visibility: "invited" }).execute();
  await db
    .updateTable("resources")
    .set({ access_mode: "inherit", parent_id: "parent" })
    .where("id", "=", "d")
    .execute();
  await db
    .insertInto("user_groups")
    .values({
      id: "team",
      owner_id: "u",
      name: "Team",
      avatar: null,
      revision: 1,
      dissolved_at: null,
      cleaned_at: null,
      created_at: now(),
      updated_at: now(),
    })
    .execute();
  await db
    .insertInto("user_group_members")
    .values({
      group_id: "team",
      user_id: "guest",
      role: "member",
      joined_at: now(),
    })
    .execute();
  await db
    .insertInto("resource_group_grants")
    .values({
      group_id: "team",
      resource_id: "parent",
      role: "reader",
      status: "active",
      include_descendants: 1,
      created_by: "u",
      created_at: now(),
      updated_at: now(),
    })
    .execute();
  const [row] = await chunkProjectionsForSource(db, "document", "d");
  expect(row?.metadata.reader_ids).toEqual(["guest", "u"]);
  const ids = [row!.id];
  const scoped = { ...guest, scoped: { parentId: "parent" } };
  expect(await authorized(ids, scoped)).toEqual(ids);
  expect(
    await authorized(ids, { ...scoped, scoped: { format: "markdown" } }),
  ).toEqual([]);
  expect(await hydrated(ids, scoped)).toEqual(new Map());
  const values = await hydrated(ids, { ...scoped, vector: [1, 2] });
  expect(values).toEqual(
    new Map([
      [
        row!.id,
        expect.objectContaining({
          id: "d",
          matchedHeading: "Takeoff",
          matchedAnchor: row!.metadata.anchor,
        }),
      ],
    ]),
  );
  await db
    .deleteFrom("user_group_members")
    .where("user_id", "=", "guest")
    .execute();
  expect(await hydrated(ids, guest)).toEqual(new Map());
  expect(await authorized(ids, guest)).toEqual([]);
  await db
    .updateTable("resources")
    .set({ deleted_at: now() })
    .where("id", "=", "d")
    .execute();
  expect(await hydrated(ids)).toEqual(new Map());
  expect(await chunkProjectionsForIds(db, ids)).toEqual([]);
});

it("keeps authorization and hydration bound to the matching file copy", async () => {
  await addFileCopies(db);
  const results = await all();
  expect(results).toHaveLength(2);
  const [f, g] = results;
  expect(f?.metadata).toMatchObject({
    source_kind: "file",
    source_id: "f",
    parent_key: "file_obj:o",
    reader_ids: ["u"],
  });
  expect(g?.metadata).toMatchObject({
    source_kind: "file",
    source_id: "g",
    parent_key: "file_obj:o",
    reader_ids: ["guest"],
  });
  const ctx: Context = { ...context, sourceKind: "file" };
  const ids = [f!.id, g!.id];
  expect(await authorized(ids, ctx)).toEqual([f!.id]);
  expect(await authorized(ids, { ...ctx, allowedFileIds: ["g"] })).toEqual([]);
  expect(
    await authorized(ids, { ...ctx, fileScope: { ownerIds: ["guest"] } }),
  ).toEqual([]);
  expect(
    await authorized(ids, { ...ctx, fileScope: { location: "library" } }),
  ).toEqual([]);
  expect(await hydrated(ids, ctx)).toEqual(
    new Map([
      [
        f!.id,
        expect.objectContaining({ fileId: "f", fileIds: ["f"], objectId: "o" }),
      ],
    ]),
  );
  await db
    .updateTable("file_items")
    .set({ deleted_at: now() })
    .where("id", "=", "f")
    .execute();
  expect(await hydrated(ids, ctx)).toEqual(new Map());
});

it("authorizes the actual shared folder and discards attachments of books, even if the uploader still owns them", async () => {
  await addFileCopies(db);
  await db
    .insertInto("file_folders")
    .values(
      ["rootfolder", "child"].map((id) => ({
        id,
        owner_id: "u",
        parent_id: id === "child" ? "rootfolder" : "shared",
        name: id,
        version: 1,
        created_at: now(),
        updated_at: now(),
        deleted_at: null,
        delete_batch: null,
      })),
    )
    .execute();
  await db
    .insertInto("file_folder_shares")
    .values({
      folder_id: "rootfolder",
      user_id: "guest",
      role: "reader",
      version: 1,
      created_at: now(),
      updated_at: now(),
    })
    .execute();
  await db
    .updateTable("file_items")
    .set({ parent_type: "folder", parent_id: "child" })
    .where("id", "=", "f")
    .execute();
  await db
    .insertInto("resources")
    .values(resource("book", "A book", "library"))
    .execute();
  await db
    .insertInto("knowledge_books")
    .values({
      id: "book",
      revision: 1,
      configuration: "{}",
      published_release_id: null,
      created_at: now(),
      updated_at: now(),
    })
    .execute();
  await db
    .updateTable("file_items")
    .set({ parent_type: "document", parent_id: "book" })
    .where("id", "=", "g")
    .execute();
  const rows = await all();
  expect(rows).toHaveLength(1);
  expect(rows[0]!.metadata.reader_ids).toEqual(["guest", "u"]);
  const ids = rows.map((row) => row.id);
  const ctx: Context = { ...guest, sourceKind: "file" };
  expect(
    await authorized(ids, { ...ctx, fileScope: { scope: "shared" } }),
  ).toEqual(ids);
  expect(
    await authorized(ids, { ...ctx, fileScope: { scope: "owned" } }),
  ).toEqual([]);
  await db
    .deleteFrom("file_folder_shares")
    .where("user_id", "=", "guest")
    .execute();
  expect(await hydrated(ids, ctx)).toEqual(new Map());
  expect(
    (await chunkProjectionsForIds(db, ids))[0]?.metadata.reader_ids,
  ).toEqual(["u"]);
});

it("does not expose headings from a stale index and drops obsolete chunk ids after edits", async () => {
  await addDocument(
    "long",
    "Long",
    "# First\n" + "a".repeat(900) + "\n# Stale\nsecret",
  );
  const rows = await all();
  expect(rows).toHaveLength(2);
  const ids = rows.map((row) => row.id);
  const ctx: Context = { ...context, vector: [1, 2] };
  expect(await authorized(ids, ctx)).toEqual(ids);
  await db
    .updateTable("document_states")
    .set({ text: "# Changed\ncurrent" })
    .where("resource_id", "=", "long")
    .execute();
  expect(await hydrated(ids, ctx)).toEqual(new Map());
  expect(await chunkProjectionsForIds(db, ids)).toEqual([]);
  const [updated] = await chunkProjectionsForSource(db, "document", "long");
  expect(updated?.metadata.heading).toBe("Changed");
  expect(
    await db
      .selectFrom("knowledge_chunks")
      .select("id")
      .where("source_id", "=", "long")
      .execute(),
  ).toEqual([{ id: ids[0] }]);
});

it("removes deleted source chunks without removing knowledge blocked only by file-search settings", async () => {
  await addDocument("d", "Title", "body");
  await addFileCopies(db);
  const rows = await all();
  expect(rows).toHaveLength(3);
  await db
    .updateTable("resources")
    .set({ deleted_at: now() })
    .where("id", "=", "d")
    .execute();
  await db
    .updateTable("file_items")
    .set({ deleted_at: now() })
    .where("id", "=", "f")
    .execute();
  await db
    .insertInto("file_recognition_settings")
    .values({ id: "default", revision: 1, config: '{"searchGroups":[]}' })
    .onConflict((oc) =>
      oc.column("id").doUpdateSet({ config: '{"searchGroups":[]}' }),
    )
    .execute();
  expect(await chunkProjectionsForSource(db, "document", "d")).toEqual([]);
  expect(await chunkProjectionsForSource(db, "file", "f")).toEqual([]);
  expect(await chunkProjectionsForSource(db, "file", "g")).toEqual([]);
  const retained = await db
    .selectFrom("knowledge_chunks")
    .select("source_id")
    .execute();
  expect(retained).toEqual([{ source_id: "g" }]);
});

it("narrows explicit source sets before parent deduplication and again in the snapshot", async () => {
  await addDocument("d", "Aircraft", "helicopter");
  const [row] = await all();
  const ids = [row!.id];
  const source = createChunkSource(db);
  const docs = { ...context, scoped: { matchedIds: ["other"] } };
  expect(await authorized(ids, docs)).toEqual([]);
  expect(await hydrated(ids, docs)).toEqual(new Map());
  const files: Context = {
    ...context,
    sourceKind: "file",
    allowedFileIds: ["copy"],
  };
  expect(
    (await source.prepareQuery!({ context: files, query }))?.filter,
  ).toContain('source_id IN ["copy"]');
  expect(
    await source.prepareQuery!({
      context: { ...files, allowedFileIds: [] },
      query,
    }),
  ).toBeNull();
});

async function indexedCopies(ctx: Context, rows: ChunkProjection[]) {
  const mock = createChunkMeili();
  mock.indexes.set(
    "files",
    new Map(
      rows.map(({ id, text, metadata }) => [id, { id, text, ...metadata }]),
    ),
  );
  const source = createChunkSource(db);
  const prepared = await source.prepareQuery!({ context: ctx, query: "notes" });
  const response = await mock.fetch("http://localhost/indexes/files/search", {
    method: "POST",
    body: JSON.stringify({
      q: prepared!.query,
      filter: prepared!.filter,
      distinct: prepared!.distinct,
    }),
  });
  const hits = (await response.json()).hits as { id: string }[];
  return hits.map((hit) => hit.id);
}

it("filters out owned copies before selecting a distinct shared file, then rechecks live ownership", async () => {
  await addFileCopies(db);
  await addDocument("parent", "Container", "");
  await db
    .insertInto("grants")
    .values({
      resource_id: "parent",
      user_id: "guest",
      role: "reader",
      source_type: "direct",
      source_id: "",
      status: "active",
    })
    .execute();
  await db
    .updateTable("file_items")
    .set({ parent_type: "document", parent_id: "parent" })
    .where("id", "=", "f")
    .execute();
  const [shared, owned] = (await all()).filter(
    (row) => row.metadata.source_kind === "file",
  );
  const ctx: Context = {
    ...guest,
    sourceKind: "file",
    retrievalQuery: "notes",
    fileScope: { scope: "shared" },
  };
  // Both copies are readable. An owned copy ranks higher for the same object.
  expect(await indexedCopies(ctx, [owned!, shared!])).toEqual([shared!.id]);
  expect(await authorized([owned!.id, shared!.id], ctx)).toEqual([shared!.id]);
  await db
    .updateTable("file_items")
    .set({ owner_id: "guest" })
    .where("id", "=", "f")
    .execute();
  expect(await hydrated([shared!.id], ctx)).toEqual(new Map());
});

it.each(["public", "personal"])(
  "checks each matching copy against the host’s %s scope before grouping",
  async (scope) => {
    await addFileCopies(db);
    await addDocument("parent", "Container", "");
    await db
      .updateTable("distribution_settings")
      .set({ config: JSON.stringify({ publicModes: { document: "search" } }) })
      .where("id", "=", "system")
      .execute();
    await db
      .updateTable("file_items")
      .set({ parent_type: "document", parent_id: "parent" })
      .where("id", "=", "f")
      .execute();
    const [published, personal] = (await all()).filter(
      (row) => row.metadata.source_kind === "file",
    );
    const ctx: Context = {
      ...guest,
      sourceKind: "file",
      retrievalQuery: "notes",
      fileScope: { scope },
    };
    const [wrong, right] =
      scope === "public" ? [personal!, published!] : [published!, personal!];
    const hits = await indexedCopies(ctx, [wrong!, right!]);
    expect(await authorized(hits, ctx)).toEqual([right!.id]);
  },
);

it("keeps a copy's own description and its shared object's description searchable without borrowing sibling text", async () => {
  await addFileCopies(db);
  await db
    .updateTable("file_storage_objects")
    .set({ ai_description: "Quartz" })
    .where("id", "=", "o")
    .execute();
  await db
    .updateTable("file_items")
    .set({ ai_description_override: "Coral" })
    .where("id", "=", "f")
    .execute();
  await db
    .updateTable("file_items")
    .set({ ai_description_override: "Quartz" })
    .where("id", "=", "g")
    .execute();
  const rows = await all();
  const own = rows.find((x) => x.metadata.source_id === "f")!;
  const sibling = rows.find((x) => x.metadata.source_id === "g")!;
  expect(own.text).toContain("Coral");
  expect(own.text).toContain("Quartz");
  expect(sibling.text).not.toContain("Coral");
  expect(sibling.text.match(/Quartz/g)).toHaveLength(1);
});
