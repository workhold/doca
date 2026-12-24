import { openTestDatabase as openDatabase } from "./database.js";
import { publishIntegrationEvents } from "@core/modules/automation/events.js";
import { beforeEach, afterEach, it, expect } from "vitest";
import { type DB } from "@db/index.js";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import { createContent } from "@core/workflows/resources.js";
import { createDocuments } from "./editor-client.js";
import { listTime } from "../apps/web/src/shared/utils/list-time.js";
let db: DB,
  owner: Actor,
  guest: Actor,
  content: ReturnType<typeof createContent>;
const commentBody = (text: string) => ({
  version: 1 as const,
  blocks: [
    { type: "paragraph" as const, children: [{ type: "text" as const, text }] },
  ],
});
beforeEach(async () => {
  db = await openDatabase({ driver: "sqlite", path: ":memory:" });
  owner = {
    ...(await createUser(
      db,
      { login: "owner", displayName: "Owner", password: "test-password-2026" },
      { bootstrap: true },
    )),
    admin: 1,
  };
  guest = {
    ...(await createUser(
      db,
      { login: "guest", displayName: "Guest", password: "test-password-2026" },
      { actor: owner },
    )),
    admin: 0,
  };
  content = createContent(db);
});
afterEach(() => db.destroy());
const make = (title = "Trash test") =>
  content.create(owner, { kind: "document", format: "rich_text", title });
const targets = async () =>
  (await content.list(owner, { scope: "trash" })).items.map(
    ({ id, version }) => ({ id, version }),
  );

it("previews deleted rich text only for managers without recreating or editing state", async () => {
  const r = await make();
  await createDocuments(db).exchange(owner, r.id, {});
  const before = await db.selectFrom("document_states").selectAll().execute();
  await content.trash(owner, r.id, r.version);
  const preview = await content.trashPreview(owner, r.id);
  expect(preview.value).toBeDefined();
  expect(await db.selectFrom("document_states").selectAll().execute()).toEqual(
    before,
  );
  await expect(content.trashPreview(guest, r.id)).rejects.toThrow();
  await expect(content.detail(owner, r.id)).rejects.toThrow();
  const [target] = await targets();
  await content.trash(owner, r.id, target!.version, true);
  await expect(content.trashPreview(owner, r.id)).rejects.toThrow("已恢复");
});
it("previews spreadsheet baseline and original Yjs updates without joining or changing it", async () => {
  const r = await content.create(owner, {
    kind: "document",
    format: "spreadsheet",
    title: "Sheet",
  });
  const live = await createDocuments(db).exchange(owner, r.id, {});
  await content.trash(owner, r.id, r.version);
  const preview = await content.trashPreview(owner, r.id);
  expect(preview.surface).toMatchObject({
    epochId: live.epochId,
    baseline: (live as any).baseline,
    update: live.update,
  });
});
it("retains a library subtree, its dependent rows and audit when clearing trash", async () => {
  const lib = await content.create(owner, {
    kind: "library",
    format: "rich_text",
    title: "Library",
  });
  const doc = await content.create(owner, {
    kind: "document",
    format: "rich_text",
    title: "Child",
    libraryId: lib.id,
  });
  const keep = await make("Keep");
  await createDocuments(db).exchange(owner, doc.id, {});
  await content.visit(owner, doc.id);
  const comment = await content.comment(
    owner,
    doc.id,
    commentBody("comment"),
    null,
  );
  await content.commentReaction(owner, doc.id, comment.id, "👍", true);
  await content.reaction(owner, doc.id, "like", true);
  await content.trash(owner, lib.id, lib.version);
  const preview = await content.trashPreview(owner, lib.id);
  expect(preview.children).toEqual([{ id: doc.id, title: "Child" }]);
  await expect(
    content.purgeTrash(
      owner,
      (await targets()).filter((r) => r.id === lib.id),
    ),
  ).rejects.toThrow("子文档");
  expect(
    await db.selectFrom("comment_reactions").selectAll().execute(),
  ).toHaveLength(1);
  const result = await content.purgeTrash(owner, await targets());
  expect(result.count).toBe(2);
  expect(await targets()).toEqual([]);
  const retained = await db.selectFrom("resources").selectAll().execute();
  expect(retained).toHaveLength(3);
  expect(retained.find((r) => r.id === keep.id)).toMatchObject({
    deleted_at: null,
    purged_at: null,
  });
  expect(retained.find((r) => r.id === doc.id)).toMatchObject({
    library_id: lib.id,
    deleted_at: expect.any(String),
    purged_at: expect.any(String),
    delete_batch: preview.resource.delete_batch,
  });
  for (const table of [
    "comments",
    "document_states",
    "comment_reactions",
    "reactions",
    "resource_visits",
  ] as const)
    expect(await db.selectFrom(table).selectAll().execute()).toHaveLength(1);
  await publishIntegrationEvents(db);
  expect(
    await db
      .selectFrom("integration_events")
      .selectAll()
      .where("type", "=", "resource.purged")
      .execute(),
  ).toHaveLength(2);
  expect(
    await db
      .selectFrom("audit_events")
      .selectAll()
      .where("resource_id", "=", doc.id)
      .where("action", "=", "resource.purged")
      .execute(),
  ).toHaveLength(1);
});
it("purges one trashed root together with already trashed descendants", async () => {
  const lib = await content.create(owner, {
    kind: "library",
    format: "rich_text",
    title: "Library",
  });
  const doc = await content.create(owner, {
    kind: "document",
    format: "rich_text",
    title: "Child",
    libraryId: lib.id,
  });
  await content.trash(owner, lib.id, lib.version);
  const root = (await content.list(owner, { scope: "trash" })).items.find(
    (item) => item.id === lib.id,
  )!;
  const result = await content.purgeDeleted(owner, root.id, root.version);
  expect(result.count).toBe(2);
  expect(await targets()).toEqual([]);
  const rows = await db.selectFrom("resources").selectAll().execute();
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    expect(row.purged_at).toBeTruthy();
    await expect(content.trashPreview(owner, row.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      content.trash(owner, row.id, row.version, true),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      content.purgeDeleted(owner, row.id, row.version),
    ).rejects.toMatchObject({ status: 404 });
  }
});
it("refuses to purge a trashed parent that still has a live child", async () => {
  const lib = await content.create(owner, {
    kind: "library",
    format: "rich_text",
    title: "Library",
  });
  const doc = await content.create(owner, {
    kind: "document",
    format: "rich_text",
    title: "Child",
    libraryId: lib.id,
  });
  await content.trash(owner, lib.id, lib.version);
  await db
    .updateTable("resources")
    .set({ deleted_at: null, delete_batch: null })
    .where("id", "=", doc.id)
    .execute();
  const root = (await content.list(owner, { scope: "trash" })).items.find(
    (item) => item.id === lib.id,
  )!;
  await expect(
    content.purgeDeleted(owner, root.id, root.version),
  ).rejects.toThrow("子文档");
  expect(await db.selectFrom("resources").selectAll().execute()).toHaveLength(
    2,
  );
});
it("rejects unauthorized, duplicate, active, stale or restored purge targets atomically", async () => {
  const a = await make("A"),
    b = await make("B");
  await expect(
    content.purgeTrash(owner, [{ id: a.id, version: a.version }]),
  ).rejects.toThrow();
  await content.trash(owner, a.id, a.version);
  await content.trash(owner, b.id, b.version);
  const selected = await targets();
  await expect(content.purgeTrash(guest, selected)).rejects.toThrow();
  await expect(
    content.purgeTrash(owner, [selected[0]!, selected[0]!]),
  ).rejects.toThrow();
  const bv = selected.find((r) => r.id === b.id)!;
  await content.trash(owner, b.id, bv.version, true);
  await expect(content.purgeTrash(owner, selected)).rejects.toThrow();
  expect(await db.selectFrom("resources").selectAll().execute()).toHaveLength(
    2,
  );
});
it("formats list times at day boundaries with invalid fallbacks", () => {
  const now = new Date(2026, 8, 11, 15, 0).getTime();
  expect(listTime(new Date(now - 1000).toISOString(), now)).toBe("刚刚");
  expect(listTime(new Date(now - 120000).toISOString(), now)).toBe("2 分钟前");
  expect(listTime(new Date(now - 7200000).toISOString(), now)).toBe("2 小时前");
  expect(listTime(new Date(2026, 8, 11, 8, 0).toISOString(), now)).toBe(
    "今天 08:00",
  );
  expect(listTime(new Date(2026, 8, 10, 8, 0).toISOString(), now)).toBe(
    "昨天 08:00",
  );
  expect(listTime(new Date(2026, 8, 1).toISOString(), now)).toBe("2026/09/01");
  expect(listTime("invalid", now)).toBe("—");
  expect(listTime(undefined, now)).toBe("—");
});

it("skips an already removed child in parent preview, restore and subsequent bulk removal", async () => {
  const lib = await content.create(owner, {
    kind: "library",
    format: "rich_text",
    title: "Library",
  });
  const child = await content.create(owner, {
    kind: "document",
    format: "markdown",
    title: "Hidden",
    libraryId: lib.id,
  });
  await content.trash(owner, lib.id, lib.version);
  const deleted = (await targets()).find((r) => r.id === child.id)!;
  await content.purgeDeleted(owner, child.id, deleted.version);
  expect((await content.trashPreview(owner, lib.id)).children).toEqual([]);
  await content.trash(owner, lib.id, (await targets())[0]!.version, true);
  await expect(content.detail(owner, child.id)).rejects.toMatchObject({
    status: 404,
  });
  const live = await content.detail(owner, lib.id);
  await content.trash(owner, lib.id, live.resource.version);
  expect((await content.purgeTrash(owner, await targets())).count).toBe(1);
  expect(await targets()).toEqual([]);
});

it("upgrades retained rows with NULL, rejects partial changes and refuses a subsequently lost marker", async () => {
  const { createSchema } = await import("@db/create-schema.js");
  const { sql } = await import("kysely");
  const active = await make("Active"),
    removed = await make("In trash");
  await content.trash(owner, removed.id, removed.version);
  const rows = () =>
    db.selectFrom("resources").selectAll().orderBy("id").execute();
  const before = await rows();
  const baseline = await db
    .selectFrom("schema_baseline")
    .selectAll()
    .executeTakeFirstOrThrow();
  const footprint = JSON.parse(baseline.structure_json!);
  footprint.resources = footprint.resources.filter(
    (name: string) => name !== "purged_at",
  );
  await db.schema.alterTable("resources").dropColumn("purged_at").execute();
  await db
    .updateTable("schema_baseline")
    .set({ structure_json: JSON.stringify(footprint) })
    .execute();
  await sql`create table review_resource (id text primary key)`.execute(db);
  await expect(createSchema(db)).rejects.toThrow(/review_resource/);
  expect((await rows())[0]).not.toHaveProperty("purged_at");
  await db.schema.dropTable("review_resource").execute();
  await Promise.all([createSchema(db), createSchema(db)]);
  await createSchema(db);
  expect(await rows()).toEqual(before);
  expect(
    (await content.detail(owner, active.id)).resource.purged_at,
  ).toBeNull();
  const [target] = await targets();
  await content.purgeDeleted(owner, removed.id, target!.version);
  const kept = await rows();
  await createSchema(db);
  expect(await rows()).toEqual(kept);
  await db.schema.alterTable("resources").dropColumn("purged_at").execute();
  await expect(createSchema(db)).rejects.toThrow(/purged_at/);
  expect((await rows())[0]).not.toHaveProperty("purged_at");
});
