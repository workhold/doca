import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { createEditorDocument } from "@smartdoca/slate/headless";
import { openTestDatabase } from "./database.js";
import { createApp } from "@server/app/create-app.js";
import { storageRuntime } from "@server/adapters/storage.js";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import { createContent } from "@core/workflows/resources.js";
import { provisionSurface } from "@core/modules/documents/codecs/surfaces.js";
import { transact } from "@db/transactions.js";
import type { DB, Resource } from "@db/index.js";

const origin = "http://localhost:39130";
const password = "isolated-admin-document-view-2026";
const endpoint = "/api/v1/admin/document-resources";
const anonymous = { host: "localhost:39130", origin };
let db: DB, app: Awaited<ReturnType<typeof createApp>>, root: string;
let admin: Actor, owner: Actor, content: ReturnType<typeof createContent>;

async function login(name: string) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: anonymous,
    payload: { login: name, password },
  });
  expect(res.statusCode, res.body).toBe(200);
  return {
    ...anonymous,
    cookie: String(res.headers["set-cookie"]).split(";")[0]!,
  };
}

beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  root = await mkdtemp(join(tmpdir(), "doca-admin-document-view-"));
  admin = {
    ...(await createUser(
      db,
      { login: "admin-viewer", displayName: "Administrator", password },
      { bootstrap: true },
    )),
    admin: 1,
  };
  owner = {
    ...(await createUser(
      db,
      { login: "private-owner", displayName: "Member", password },
      { actor: admin },
    )),
    admin: 0,
  };
  content = createContent(db);
  app = await createApp(db, {
    origin,
    storage: storageRuntime({
      DOCA_FILE_STORE_ID: "local",
      DOCA_FILE_STORES_JSON: JSON.stringify({
        version: 1,
        stores: { local: { provider: "local", root } },
      }),
    }),
  });
});

afterEach(async () => {
  await app?.close();
  await db?.destroy();
  if (root) await rm(root, { recursive: true, force: true });
});

it("lists private libraries and nested pages, searches by title, and reads every current native format", async () => {
  const headers = await login("admin-viewer");
  const library = await content.create(owner, {
    kind: "library",
    title: "Internal library",
    format: "rich_text",
    private: true,
  });
  const parent = await content.create(owner, {
    kind: "document",
    title: "Internal introduction",
    format: "rich_text",
    libraryId: library.id,
    initialContent: createEditorDocument([
      {
        id: "headline",
        type: "paragraph",
        title: "h1",
        children: [{ text: "Internal introduction" }],
      },
      {
        id: "paragraph",
        type: "paragraph",
        children: [{ text: "Current private body" }],
      },
    ]),
  });
  const nested = await content.create(owner, {
    kind: "document",
    title: "Nested notes",
    format: "markdown",
    parentId: parent.id,
    markdown: "# Nested notes\n\nPrivate Markdown body",
  });
  const personal = await content.create(owner, {
    kind: "document",
    title: "Standalone % note",
    format: "rich_text",
    private: true,
  });
  const get = (url: string) => app.inject({ url, headers });
  expect((await get(endpoint + "?kind=document")).json().items).toEqual([
    expect.objectContaining({ id: personal.id }),
  ]);
  expect(
    (await get(endpoint + "?kind=document&q=Internal")).json().items,
  ).toEqual([]);
  expect(
    (
      await get(
        endpoint + "?kind=document&libraryId=" + library.id + "&q=Internal",
      )
    ).json().items,
  ).toEqual([expect.objectContaining({ id: parent.id })]);
  expect((await get(endpoint + "?kind=library")).json().items).toEqual([
    expect.objectContaining({ id: library.id, ownerName: "Member" }),
  ]);
  expect(
    (await get(endpoint + "?kind=library&q=%20TERNAL%20")).json().items,
  ).toEqual([expect.objectContaining({ id: library.id })]);
  expect(
    (await get(endpoint + "?kind=library&q=Nested")).json().items,
  ).toEqual([]);
  expect(
    (await get(endpoint + "?kind=document&libraryId=" + library.id)).json()
      .items,
  ).toEqual([expect.objectContaining({ id: parent.id, hasChildren: true })]);
  expect(
    (
      await get(
        endpoint +
          "?kind=document&libraryId=" +
          library.id +
          "&parentId=" +
          parent.id,
      )
    ).json().items,
  ).toEqual([expect.objectContaining({ id: nested.id, hasChildren: false })]);
  expect((await get(endpoint + "?kind=document&q=%25")).json().items).toEqual([
    expect.objectContaining({ id: personal.id }),
  ]);

  const before = await db
    .selectFrom("document_states")
    .selectAll()
    .where("resource_id", "=", parent.id)
    .executeTakeFirst();
  const rich = await get(endpoint + "/" + parent.id + "/preview");
  expect(rich.statusCode, rich.body).toBe(200);
  expect(rich.headers["cache-control"]).toBe("private, no-store");
  expect(JSON.stringify(rich.json().value)).toContain("Current private body");
  expect(
    (await get(endpoint + "/" + nested.id + "/preview")).json().markdown,
  ).toContain("Private Markdown body");
  expect(
    (await get(endpoint + "/" + personal.id + "/preview")).json().format,
  ).toBe("empty");
  expect(
    await db
      .selectFrom("document_states")
      .select("resource_id")
      .where("resource_id", "=", personal.id)
      .executeTakeFirst(),
  ).toBeUndefined();
  for (const format of [
    "spreadsheet",
    "canvas",
    "presentation",
  ] satisfies Resource["format"][]) {
    const doc = await content.create(owner, {
      kind: "document",
      title: format,
      format,
      private: true,
    });
    await transact(db, (tx) => provisionSurface(tx, doc));
    const res = await get(endpoint + "/" + doc.id + "/preview");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({
      format,
      surface: {
        format,
        epochId: expect.any(String),
        update: expect.any(String),
      },
    });
    if (format === "spreadsheet")
      expect(res.json().surface.baseline).toBeTruthy();
  }

  expect(
    await db
      .selectFrom("document_states")
      .selectAll()
      .where("resource_id", "=", parent.id)
      .executeTakeFirst(),
  ).toEqual(before);
  expect(
    await db
      .selectFrom("grants")
      .selectAll()
      .where("user_id", "=", admin.id)
      .execute(),
  ).toEqual([]);
  expect((await get("/api/v1/resources/" + parent.id)).statusCode).toBe(404);
  const visits = await db
    .selectFrom("security_audit")
    .selectAll()
    .where("action", "=", "admin.document_viewed")
    .execute();
  expect(visits).toHaveLength(6);
  expect(
    visits.find((visit) => JSON.parse(visit.details).resourceId === parent.id),
  ).toMatchObject({
    actor_id: admin.id,
    user_id: owner.id,
  });

  await db
    .updateTable("resources")
    .set({ deleted_at: new Date().toISOString() })
    .where("id", "=", library.id)
    .execute();
  expect((await get(endpoint + "/" + nested.id + "/preview")).statusCode).toBe(
    404,
  );
  expect((await get(endpoint + "?kind=library")).json().items).toEqual([]);
  await db
    .insertInto("resources")
    .values(
      Array.from({ length: 51 }, () => ({
        ...library,
        id: randomUUID(),
        title: "Paged library",
        deleted_at: null,
      })),
    )
    .execute();
  const pagePath = endpoint + "?kind=library&q=Paged";
  const page = (await get(pagePath)).json();
  expect(page.items).toHaveLength(50);
  const next = (
    await get(pagePath + "&cursor=" + encodeURIComponent(page.nextCursor))
  ).json();
  expect(next.items).toHaveLength(1);
  expect(page.items.map((row: { id: string }) => row.id)).not.toContain(
    next.items[0].id,
  );
  expect(next.nextCursor).toBeNull();
  expect(
    (
      await get(
        endpoint +
          "?kind=document&cursor=" +
          encodeURIComponent(page.nextCursor),
      )
    ).statusCode,
  ).toBe(400);
});

it("shows the owner's public user ID when the nickname is empty", async () => {
  const publicId = "owner-without-nickname";
  const ownerWithoutNickname: Actor = {
    ...(await createUser(
      db,
      { login: publicId, displayName: "", password },
      { actor: admin },
    )),
    admin: 0,
  };
  const library = await content.create(ownerWithoutNickname, {
    kind: "library",
    title: "Library without an owner nickname",
    format: "rich_text",
    private: true,
  });
  const document = await content.create(ownerWithoutNickname, {
    kind: "document",
    title: "Document without an owner nickname",
    format: "rich_text",
    private: true,
  });
  const headers = await login("admin-viewer");

  for (const resource of [library, document]) {
    const response = await app.inject({
      url: `${endpoint}?kind=${resource.kind}`,
      headers,
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().items).toMatchObject([
      { id: resource.id, ownerName: publicId },
    ]);
  }
});

it("scope-checks document attachments and denies non-admin or revoked sessions", async () => {
  const adminHeaders = await login("admin-viewer");
  const ownerHeaders = await login("private-owner");
  const doc = await content.create(owner, {
    kind: "document",
    title: "Image owner",
    format: "rich_text",
    private: true,
  });
  const other = await content.create(owner, {
    kind: "document",
    title: "Other document",
    format: "rich_text",
    private: true,
  });
  const image = await sharp({
    create: { width: 3, height: 3, channels: 3, background: "#378" },
  })
    .png()
    .toBuffer();
  const upload = await app.inject({
    method: "POST",
    url: `/api/v1/assets?purpose=attachment&resourceId=${doc.id}&filename=sample.png`,
    headers: { ...ownerHeaders, "content-type": "application/octet-stream" },
    payload: image,
  });
  expect(upload.statusCode, upload.body).toBe(201);
  const assetId = upload.json().id;
  const asset = `${endpoint}/${doc.id}/assets/${assetId}`;
  const paths = [
    asset,
    endpoint + "?kind=document",
    `${endpoint}/${doc.id}/preview`,
  ];
  for (const url of paths) {
    expect((await app.inject({ url, headers: anonymous })).statusCode).toBe(
      401,
    );
    expect((await app.inject({ url, headers: ownerHeaders })).statusCode).toBe(
      403,
    );
  }
  expect(
    (
      await app.inject({
        url: `${endpoint}/${other.id}/assets/${assetId}`,
        headers: adminHeaders,
      })
    ).statusCode,
  ).toBe(404);
  expect(
    (
      await app.inject({
        url: `/api/v1/assets/${assetId}/content?audit=1`,
        headers: adminHeaders,
      })
    ).statusCode,
  ).toBe(404);
  const res = await app.inject({ url: asset, headers: adminHeaders });
  expect(res.statusCode, res.body).toBe(200);
  expect(res.headers["cache-control"]).toBe("private, no-store");
  expect(res.headers["content-type"]).toMatch(/^image\//);
  const latestAudit = await db
    .selectFrom("security_audit")
    .selectAll()
    .where("action", "=", "admin.document_asset_viewed")
    .executeTakeFirstOrThrow();
  expect(latestAudit.actor_id).toBe(admin.id);
  expect(JSON.parse(latestAudit.details)).toEqual({
    resourceId: doc.id,
    assetId,
  });

  await db
    .updateTable("users")
    .set({ admin: 0 })
    .where("id", "=", admin.id)
    .execute();
  for (const url of paths)
    expect((await app.inject({ url, headers: adminHeaders })).statusCode).toBe(
      403,
    );
});
