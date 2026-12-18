import { randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApp } from "@server/app/create-app.js";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import { createContent } from "@core/workflows/resources.js";
import { openTestDatabase } from "./database.js";

const origin = "https://library-directory.test";
const host = new URL(origin).host;
const password = "isolated-directory-password";
let db: Awaited<ReturnType<typeof openTestDatabase>>;
let app: Awaited<ReturnType<typeof createApp>>;
let content: ReturnType<typeof createContent>;
let owner: Actor;
let reader: Actor;
let outsider: Actor;
let cookies: Record<"owner" | "reader" | "outsider", string>;
let libraryId: string;
let restrictedId: string;
let childId: string;
let publicId: string;
let roots: string[];
let children: string[];

const tree = (id = libraryId) => "/api/v1/resources/" + id + "/tree";
const full = () => "/api/v1/resources?scope=all&tree=true&libraryId=" + libraryId;
const read = (url: string, user?: keyof typeof cookies, encoding?: string) =>
  app.inject({
    url,
    headers: {
      host,
      ...(user ? { cookie: cookies[user] } : {}),
      ...(encoding ? { "accept-encoding": encoding } : {}),
    },
  });

beforeAll(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  content = createContent(db);
  owner = { ...await createUser(db, { login: "owner", displayName: "Owner", password }, { bootstrap: true }), admin: 1 };
  reader = { ...await createUser(db, { login: "reader", displayName: "Reader", password }, { actor: owner }), admin: 0 };
  outsider = { ...await createUser(db, { login: "outsider", displayName: "Outsider", password }, { actor: owner }), admin: 0 };
  const row = (id: string) =>
    db.selectFrom("resources").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
  const library = await content.create(owner, { kind: "library", format: "rich_text", title: "Private library" });
  libraryId = library.id;
  const publicLibrary = await content.create(owner, { kind: "library", format: "rich_text", title: "Public library" });
  publicId = publicLibrary.id;
  await content.permissions(owner, publicId, { version: publicLibrary.version, visibility: "public" });
  await content.create(owner, { kind: "document", format: "rich_text", title: "Public root", libraryId: publicId });
  const restricted = await content.create(owner, {
    kind: "document", format: "rich_text", title: "Restricted parent", libraryId,
  });
  restrictedId = restricted.id;
  const child = await content.create(owner, {
    kind: "document", format: "rich_text", title: "Aardvark shared child", parentId: restrictedId,
  });
  childId = child.id;
  await content.member(owner, libraryId, reader.id, {
    revision: (await row(libraryId)).authz_revision!, role: "reader", includeDescendants: true,
  });
  await content.permissions(owner, restrictedId, { version: restricted.version, accessMode: "custom", grants: [] });
  for (const account of [reader, outsider]) {
    await content.member(owner, child.id, account.id, {
      revision: (await row(child.id)).authz_revision!, role: "reader", includeDescendants: false,
    });
  }

  const template = await row(childId);
  const createSiblings = async (parentId: string | null) => {
    const ids = Array.from({ length: 102 }, () => randomUUID()).sort();
    const copies = ids.map((id, index) => ({
      ...template,
      id,
      title: "Fixture " + index,
      parent_id: parentId,
      tree_order: 10,
      deleted_at: null,
    }));
    for (let offset = 0; offset < copies.length; offset += 25)
      await db.insertInto("resources").values(copies.slice(offset, offset + 25)).execute();
    return ids;
  };
  roots = await createSiblings(null);
  children = await createSiblings(restrictedId);
  await db.updateTable("resources").set({ deleted_at: template.created_at }).where("id", "=", children[101]!).execute();
  app = await createApp(db, { origin, webhookDispatch: false });
  async function login(login: string) {
    const res = await app.inject({ method: "POST", url: "/api/v1/auth/login", headers: { host, origin }, payload: { login, password } });
    expect(res.statusCode).toBe(200);
    return String(res.headers["set-cookie"]).split(";")[0]!;
  }
  cookies = { owner: await login("owner"), reader: await login("reader"), outsider: await login("outsider") };
});

afterAll(async () => {
  await app?.close();
  await db?.destroy();
});

it("advertises the capability and keeps the existing whole outline for older clients", async () => {
  const bootstrap = await read("/api/v1/bootstrap", "reader");
  expect(bootstrap.json().capabilities.libraryTreePaging).toBe(true);
  const outline = await read(full(), "reader");
  expect(outline.statusCode).toBe(200);
  expect(outline.json().total).toBe(205);
  expect(outline.json().nextCursor).toBeNull();
  expect(outline.json().items.find((item: { id: string }) => item.id === restrictedId)).toMatchObject({
    role: "none", owner_id: "", title: "Restricted parent",
  });
});

it("paginates only direct siblings in stable order and scopes the cursor to the branch and account", async () => {
  const first = await read(tree(), "reader");
  expect(first.statusCode).toBe(200);
  const page = first.json();
  expect(page.items.map((item: { id: string }) => item.id)).toEqual([restrictedId, ...roots.slice(0, 99)]);
  expect(page.items[0]).toMatchObject({ role: "none", hasChildren: true, parent_id: null });
  expect(page.items[1]).toMatchObject({ role: "reader", hasChildren: false });
  expect(page.items[1]).not.toHaveProperty("owner_id");
  expect(page.nextCursor).toEqual(expect.any(String));
  const cursor = encodeURIComponent(page.nextCursor);
  const second = await read(tree() + "?cursor=" + cursor, "reader");
  expect(second.json().items.map((item: { id: string }) => item.id)).toEqual(roots.slice(99));
  expect(second.json().nextCursor).toBeNull();
  expect((await read(tree() + "?cursor=" + cursor, "owner")).statusCode).toBe(400);
  expect((await read(tree() + "?parentId=" + restrictedId + "&cursor=" + cursor, "reader")).statusCode).toBe(400);
  expect((await read(tree() + "?cursor=invalid", "reader")).statusCode).toBe(400);
  expect((await read(tree() + "?parentId=" + publicId, "reader")).statusCode).toBe(404);
  expect((await read(tree() + "?parentId=" + children[101], "reader")).statusCode).toBe(404);
});

it("keeps a restricted branch traversable and discloses the path only within a readable library", async () => {
  const branchUrl = tree() + "?parentId=" + restrictedId;
  const branch = await read(branchUrl, "reader");
  expect(branch.statusCode).toBe(200);
  expect(branch.json().items[0]).toMatchObject({ id: childId, role: "reader", parent_id: restrictedId });
  expect(branch.json().items[1]).toMatchObject({ role: "none" });
  const next = await read(branchUrl + "&cursor=" + encodeURIComponent(branch.json().nextCursor), "reader");
  expect(next.json().items.map((item: { id: string }) => item.id)).toEqual(children.slice(99, 101));
  const path = tree() + "/path?documentId=" + childId;
  expect((await read(path, "reader")).json().items.map(({ id, role }: { id: string; role: string }) => [id, role]))
    .toEqual([[restrictedId, "none"], [childId, "reader"]]);
  expect((await read(tree() + "/path?documentId=" + restrictedId, "reader")).statusCode).toBe(404);
  expect((await read(path, "outsider")).statusCode).toBe(404);
  expect((await read(branchUrl, "outsider")).statusCode).toBe(404);
  expect((await read("/api/v1/resources/" + childId, "outsider")).statusCode).toBe(200);
  expect((await read(tree())).statusCode).toBe(404);
  expect((await read(tree(publicId))).json().items[0]).toMatchObject({ title: "Public root", role: "reader" });
});

it("resolves the library entry by title among the roots of the readable forest", async () => {
  expect((await read(tree() + "/entry?locale=en", "owner")).json()).toEqual({ id: roots[0] });
  expect((await read(tree() + "/entry?locale=en", "reader")).json()).toEqual({ id: childId });
  expect((await read(tree() + "/entry?locale=en", "outsider")).statusCode).toBe(404);
});

it("negotiates gzip for large JSON in both directory modes and preserves decoded bytes and cache privacy", async () => {
  for (const path of [full(), tree()]) {
    const original = await read(path, "owner", "identity");
    const compressed = await read(path, "owner", "br, gzip");
    expect(original.statusCode).toBe(200);
    expect(original.headers["content-encoding"]).toBeUndefined();
    expect(compressed.headers["content-encoding"]).toBe("gzip");
    expect(compressed.headers.vary).toBe("Accept-Encoding");
    expect(compressed.headers["cache-control"]).toBe("no-store");
    expect(gunzipSync(compressed.rawPayload)).toEqual(original.rawPayload);
    expect(compressed.rawPayload.length).toBeLessThan(original.rawPayload.length / 2);
    expect((await read(path, "owner", "gzip;q=0, *;q=1")).headers["content-encoding"]).toBeUndefined();
  }
  expect((await read(tree(publicId), undefined, "gzip")).headers["content-encoding"]).toBeUndefined();
  expect((await read("/api/v1/resources?scope=all&libraryId=" + libraryId, "owner", "gzip")).headers["content-encoding"]).toBeUndefined();
});
