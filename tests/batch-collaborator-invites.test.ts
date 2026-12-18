import { afterEach, beforeEach, expect, it } from "vitest";
import { openTestDatabase } from "./database.js";
import { createApp } from "@server/app/create-app.js";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import { createContent } from "@core/workflows/resources.js";
import { distributionDefaults } from "@core/modules/deployment/policies.js";
import { authorize } from "@core/modules/access/queries.js";
import { respondInvitation } from "@core/modules/access/invitations.js";
import type { DB, Resource } from "@db/index.js";

const origin = "http://localhost:39130";
const password = "isolated-batch-invitations-2026";
let db: DB, app: Awaited<ReturnType<typeof createApp>>;
let admin: Actor,
  owner: Actor,
  existing: Actor,
  pending: Actor,
  first: Actor,
  second: Actor,
  doc: Resource;
let content: ReturnType<typeof createContent>;

async function config(grantMode: "direct" | "invite") {
  await db
    .updateTable("distribution_settings")
    .set({
      config: JSON.stringify({ ...distributionDefaults, grantMode }),
    })
    .execute();
}

async function login(name: string) {
  const result = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: { host: "localhost:39130", origin },
    payload: { login: name, password },
  });
  expect(result.statusCode, result.body).toBe(200);
  return {
    host: "localhost:39130",
    origin,
    cookie: String(result.headers["set-cookie"]).split(";")[0]!,
  };
}

async function revision() {
  return (
    await db
      .selectFrom("resources")
      .select("authz_revision")
      .where("id", "=", doc.id)
      .executeTakeFirstOrThrow()
  ).authz_revision!;
}

beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  admin = {
    ...(await createUser(
      db,
      { login: "site-admin", displayName: "Site Admin", password },
      { bootstrap: true },
    )),
    admin: 1,
  };
  async function add(login: string): Promise<Actor> {
    return {
      ...(await createUser(
        db,
        { login, displayName: login, password },
        { actor: admin },
      )),
      admin: 0,
    };
  }
  owner = await add("doc-owner");
  existing = await add("grant-existing");
  pending = await add("invite-pending");
  first = await add("batch-first");
  second = await add("batch-second");
  content = createContent(db);
  const library = await content.create(owner, {
    kind: "library",
    title: "Batch library",
    format: "rich_text",
    private: true,
  });
  doc = await content.create(owner, {
    kind: "document",
    title: "Batch page",
    format: "rich_text",
    libraryId: library.id,
  });
  app = await createApp(db, { origin });
});

afterEach(async () => {
  await app?.close();
  await db?.destroy();
});

it("invites eligible users with individual roles and leaves existing grants and invitations intact", async () => {
  await config("direct");
  await content.member(owner, doc.id, existing.id, {
    role: "editor",
    revision: await revision(),
    includeDescendants: false,
  });
  await config("invite");
  await content.member(owner, doc.id, pending.id, {
    role: "reader",
    revision: await revision(),
    message: "Preserve the original",
  });
  const existingBefore = await db
    .selectFrom("grants")
    .selectAll()
    .where("user_id", "=", existing.id)
    .execute();
  const pendingBefore = await db
    .selectFrom("access_invitations")
    .selectAll()
    .where("user_id", "=", pending.id)
    .execute();
  const url = `/api/v1/resources/${doc.id}/member-invitations`;
  const headers = await login("doc-owner");
  const initialRevision = await revision();
  const response = await app.inject({
    method: "POST",
    url,
    headers,
    payload: {
      revision: initialRevision,
      message: "A new batch",
      members: [
        { userId: first.id, role: "commenter", includeDescendants: false },
        { userId: second.id, role: "editor", includeDescendants: true },
        { userId: existing.id, role: "reader" },
        { userId: pending.id, role: "manager" },
      ],
    },
  });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.json()).toEqual({
    revision: initialRevision + 1,
    items: [
      { userId: first.id, status: "invited" },
      { userId: second.id, status: "invited" },
      { userId: existing.id, status: "existing" },
      { userId: pending.id, status: "pending" },
    ],
  });
  expect(
    await db
      .selectFrom("grants")
      .selectAll()
      .where("user_id", "=", existing.id)
      .execute(),
  ).toEqual(existingBefore);
  expect(
    await db
      .selectFrom("access_invitations")
      .selectAll()
      .where("user_id", "=", pending.id)
      .execute(),
  ).toEqual(pendingBefore);
  await expect(authorize(db, first, doc.id)).rejects.toMatchObject({
    status: 404,
  });
  const invitation = await db
    .selectFrom("access_invitations")
    .selectAll()
    .where("user_id", "=", first.id)
    .executeTakeFirstOrThrow();
  expect(invitation).toMatchObject({
    role: "commenter",
    include_descendants: 0,
    state: "pending",
  });
  expect(
    await db
      .selectFrom("access_invitations")
      .selectAll()
      .where("user_id", "=", second.id)
      .executeTakeFirst(),
  ).toMatchObject({
    role: "editor",
    include_descendants: 1,
    state: "pending",
  });
  const notifications = await db
    .selectFrom("notifications")
    .select("user_id")
    .where("resource_id", "=", doc.id)
    .where("type", "=", "resource.invited")
    .execute();
  expect(
    notifications.filter((notice) => notice.user_id === first.id),
  ).toHaveLength(1);
  expect(
    notifications.filter((notice) => notice.user_id === second.id),
  ).toHaveLength(1);
  expect(invitation.version).toEqual(expect.any(Number));
  await respondInvitation(db, first, doc.id, true, invitation.version!);
  expect((await authorize(db, first, doc.id)).rank).toBe(2);
});

it("rejects stale writes and protects manager grants, restricted accounts and duplicate selections", async () => {
  await config("direct");
  await content.member(owner, doc.id, existing.id, {
    role: "manager",
    revision: await revision(),
  });
  await db
    .updateTable("users")
    .set({ status: "disabled" })
    .where("id", "=", second.id)
    .execute();
  const url = `/api/v1/resources/${doc.id}/member-invitations`;
  const headers = await login("grant-existing");
  const adminHeaders = await login("site-admin");
  const start = await revision();
  const draft = { userId: first.id, role: "reader" };
  const submit = (
    members: { userId: string; role: string }[],
    revision: number,
    by = headers,
  ) =>
    app.inject({
      method: "POST",
      url,
      headers: by,
      payload: { revision, members },
    });
  expect((await submit([draft], start, adminHeaders)).statusCode).toBe(404);
  expect((await submit([draft], start - 1)).statusCode).toBe(409);
  expect((await submit([draft, draft], start)).statusCode).toBe(400);
  expect(await revision()).toBe(start);
  const targets = [
    draft,
    { userId: pending.id, role: "manager" },
    { userId: second.id, role: "reader" },
  ];
  const competing = await Promise.all([
    submit(targets, start),
    submit(targets, start),
  ]);
  expect(competing.map((response) => response.statusCode).sort()).toEqual([
    200, 409,
  ]);
  expect(
    competing.find((response) => response.statusCode === 200)!.json().items,
  ).toEqual([
    { userId: first.id, status: "granted" },
    { userId: pending.id, status: "unavailable" },
    { userId: second.id, status: "unavailable" },
  ]);
  expect((await authorize(db, first, doc.id)).rank).toBe(1);
  await expect(authorize(db, pending, doc.id)).rejects.toMatchObject({
    status: 404,
  });
  expect(await revision()).toBe(start + 1);
  const repeated = await submit([draft], start + 1);
  expect(repeated.json()).toEqual({
    revision: start + 1,
    items: [{ userId: first.id, status: "existing" }],
  });
});
