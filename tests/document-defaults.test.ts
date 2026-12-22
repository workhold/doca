import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTestDatabase } from "./database.js";
import { createApp } from "@server/app/create-app.js";
import { createUser } from "@core/modules/identity/passwords.js";
import { installTemplate } from "./creation-resource-fixtures.js";

const origin = "http://localhost";
const password = "isolated-template-test";
const settings = "/admin/document-defaults";
const defaults = "/document-defaults";
const query = { format: "rich_text", revision: 1 };
let db: Awaited<ReturnType<typeof openTestDatabase>>;
let app: Awaited<ReturnType<typeof createApp>>;
let root: string, admin: string, member: string;

function request(cookie: string, url: string, payload?: object) {
  return app.inject({
    url: "/api/v1" + url,
    method: payload ? (url === settings ? "PUT" : "POST") : "GET",
    headers: { host: "localhost", origin, cookie },
    payload,
  });
}

async function login(name: string) {
  const response = await request("", "/auth/login", { login: name, password });
  expect(response.statusCode, response.body).toBe(200);
  return String(response.headers["set-cookie"]).split(";")[0]!;
}

beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  root = await mkdtemp(join(tmpdir(), "doca-defaults-"));
  const account = await createUser(
    db,
    {
      login: "template-admin",
      displayName: "Admin",
      password,
    },
    { bootstrap: true },
  );
  await createUser(
    db,
    {
      login: "template-member",
      displayName: "Member",
      password,
    },
    { actor: { ...account, admin: 1 } },
  );
  app = await createApp(db, {
    origin,
    pluginDirectory: root,
    webhookDispatch: false,
  });
  admin = await login("template-admin");
  member = await login("template-member");
});

afterEach(async () => {
  await app?.close();
  await db?.destroy();
  if (root) await rm(root, { recursive: true, force: true });
});

it("pins a template per format and preserves explicit choices and documents on reset", async () => {
  expect((await request("", defaults)).statusCode).toBe(401);
  expect((await request(member, settings)).statusCode).toBe(403);
  expect((await request(member, defaults)).json()).toEqual({
    revision: 0,
    formats: [],
  });
  const row = () =>
    db
      .selectFrom("account_settings")
      .selectAll()
      .where("id", "=", "document-template-defaults")
      .executeTakeFirst();
  expect(await row()).toBeUndefined();

  const rich = installTemplate(db, "rich_text", [
    { type: "paragraph", children: [{ text: "Letterhead" }] },
  ]);
  const data = { ...query, ref: rich.card.ref, revision: 0 };
  expect((await request(member, settings, data)).statusCode).toBe(403);
  expect(
    (await request(admin, settings, { ...data, format: "presentation" }))
      .statusCode,
  ).toBe(400);
  expect(
    (await request(admin, settings, { ...data, format: "markdown" }))
      .statusCode,
  ).toBe(400);
  const writes = await Promise.all([
    request(admin, settings, data),
    request(admin, settings, data),
  ]);
  expect(writes.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  expect(JSON.parse((await row())!.config)).toEqual({
    rich_text: rich.card.ref,
    spreadsheet: null,
    presentation: null,
  });
  expect((await request(admin, settings)).json()).toEqual({
    revision: 1,
    titles: { rich_text: "Template" },
  });
  const resolved = await request(member, defaults + "/resolve", query);
  expect(resolved.json()).toEqual({
    template: rich.selection,
    title: rich.card.title,
  });
  const input = { kind: "document", format: "rich_text", title: "Letter" };
  const created = await request(member, "/resources", {
    ...input,
    template: resolved.json().template,
  });
  expect(created.statusCode, created.body).toBe(200);
  expect((await request(member, "/resources", input)).statusCode).toBe(200);
  for (const [i, format] of ["spreadsheet", "presentation"].entries()) {
    const other = installTemplate(
      db,
      format,
      {},
      "example.templates." + format,
    );
    const saved = await request(admin, settings, {
      format,
      ref: other.card.ref,
      revision: i + 1,
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(
      (
        await request(member, defaults + "/resolve", {
          format,
          revision: i + 2,
        })
      ).json().template,
    ).toEqual(other.selection);
  }
  expect((await request(member, defaults + "/resolve", query)).statusCode).toBe(
    409,
  );
  expect(
    (await request(admin, settings, { ...query, revision: 3, ref: null }))
      .statusCode,
  ).toBe(200);
  expect((await request(member, defaults)).json()).toEqual({
    revision: 4,
    formats: ["spreadsheet", "presentation"],
  });
  expect(
    (await request(member, "/resources/" + created.json().id)).statusCode,
  ).toBe(200);
  const audit = await db
    .selectFrom("security_audit")
    .select("details")
    .where("action", "=", "site.document_default_updated")
    .execute();
  expect(audit).toHaveLength(4);
});

it("keeps denied metadata private, rejects stale revisions and lets admins clear missing providers", async () => {
  const template = installTemplate(db, "rich_text", []);
  const { card, provider } = template;
  const save = () =>
    request(admin, settings, { ...query, revision: 0, ref: card.ref });
  provider.describe = async () => ({
    ...card,
    parameters: {
      type: "object",
      properties: { company: { type: "string" } },
      required: ["company"],
    },
  });
  expect((await save()).statusCode).toBe(400);
  provider.describe = async (ctx) => (ctx.principal.admin ? card : null);
  expect((await save()).statusCode).toBe(200);
  expect((await request(member, defaults)).json()).toEqual({
    revision: 1,
    formats: ["rich_text"],
  });
  const denied = await request(member, defaults + "/resolve", query);
  expect(denied.statusCode).toBe(404);
  expect(denied.body).not.toContain(card.title);
  expect(denied.body).not.toContain(card.ref.providerId);
  provider.describe = async () => ({
    ...card,
    ref: { ...card.ref, revision: "2" },
  });
  expect((await request(admin, defaults + "/resolve", query)).statusCode).toBe(
    404,
  );
  template.dispose();
  expect((await request(admin, settings)).json()).toEqual({
    revision: 1,
    titles: { rich_text: null },
  });
  expect(
    (await request(admin, settings, { ...query, ref: null })).statusCode,
  ).toBe(200);
  expect((await request(member, defaults)).json().formats).toEqual([]);
});

it("replaces a pinned revision explicitly and refuses to overwrite invalid stored settings", async () => {
  const { card, provider } = installTemplate(db, "rich_text", []);
  const first = { format: query.format, revision: 0, ref: card.ref };
  expect((await request(admin, settings, first)).statusCode).toBe(200);
  const ref = { ...card.ref, revision: "next" };
  provider.describe = async () => ({ ...card, ref });
  expect((await request(member, defaults + "/resolve", query)).statusCode).toBe(
    404,
  );
  expect((await request(admin, settings, { ...query, ref })).statusCode).toBe(
    200,
  );
  expect(
    (
      await request(member, defaults + "/resolve", { ...query, revision: 2 })
    ).json().template.ref,
  ).toEqual(ref);
  const invalid = JSON.stringify({ rich_text: ref });
  const id = "document-template-defaults";
  await db
    .updateTable("account_settings")
    .set({ config: invalid })
    .where("id", "=", id)
    .execute();
  expect((await request(member, defaults)).statusCode).toBe(500);
  const reset = await request(admin, settings, {
    ...query,
    revision: 2,
    ref: null,
  });
  expect(reset.statusCode).toBe(500);
  expect(
    await db
      .selectFrom("account_settings")
      .select(["revision", "config"])
      .where("id", "=", id)
      .executeTakeFirst(),
  ).toEqual({ revision: 2, config: invalid });
});
