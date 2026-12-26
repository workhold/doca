import { createHash, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { openTestDatabase } from "./database.js";
import { createApp } from "@server/app/create-app.js";
import { createUser } from "@core/modules/identity/passwords.js";
import { createOfficialTemplates } from "@server/services/official-templates.js";

const def = {
  format: "markdown",
  title: "Notes",
  summary: "",
  category: "Team",
  content: "# First",
};
const item = (edition = 1, id: string = randomUUID()) => ({
  ...def,
  id,
  edition,
});
const pack = (...templates: ReturnType<typeof item>[]) => ({
  version: 2,
  templates,
});

it("updates by UUID across both channels with explicit legacy linking, conflict checks and no publication changes", async () => {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  const password = "isolated-update-password";
  const admin = await createUser(
    db,
    { login: "manager", displayName: "Manager", password },
    { bootstrap: true },
  );
  await createUser(
    db,
    { login: "visitor", displayName: "Visitor", password },
    { actor: { ...admin, admin: 1 } },
  );
  const first = item(),
    second = item();
  let release = pack(first, second),
    corrupt = false;
  const requests: string[] = [];
  const app = await createApp(db, {
    origin: "http://localhost",
    pluginDirectory: "artifacts/verification/template-sync/plugins",
    webhookDispatch: false,
    templateCheck: {
      fetch: async (url) => {
        requests.push(String(url));
        const bytes = JSON.stringify(release);
        if (String(url).endsWith("/zh.json"))
          return Response.json({
            version: 2,
            locale: "zh",
            tag: "zh-v2.1.0",
            sha256: createHash("sha256").update(bytes).digest("hex"),
            templates: release.templates.map(
              ({ id, edition, format, title }) => ({
                id,
                edition,
                format,
                title,
              }),
            ),
          });
        return new Response(corrupt ? bytes + "!" : bytes);
      },
    },
  });
  try {
    const headers = { host: "localhost", origin: "http://localhost" };
    async function login(login: string) {
      const r = await app.inject({
        url: "/api/v1/auth/login",
        method: "POST",
        headers,
        payload: { login, password },
      });
      return r.headers["set-cookie"]!.toString().split(";")[0]!;
    }
    const manager = await login("manager"),
      visitor = await login("visitor");
    async function post(
      op: string,
      payload: object = {},
      status = 200,
      cookie = manager,
    ) {
      if (op.startsWith("import")) op += "?locale=zh";
      else if (op === "link" || op.startsWith("official/"))
        payload = { locale: "zh", ...payload };
      const r = await app.inject({
        method: "POST",
        url: "/api/v1/template-library/" + op,
        headers: { ...headers, cookie },
        payload,
      });
      expect(r.statusCode, r.body.slice(0, 180)).toBe(status);
      return r.json();
    }
    const list = () => db.selectFrom("local_templates").selectAll().execute();
    const get = (id: string) =>
      db
        .selectFrom("local_templates")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
    const action = (id: string, revision: number, action: string) =>
      post("action", { ref: { id, revision }, action });
    for (const op of [
      "link",
      "official/status",
      "official/download",
      "import",
      "import/confirm",
    ])
      await post(op, {}, 403, visitor);
    await post("official/status", { force: false });
    await post("official/download", { url: "https://example.org" }, 400);
    await post("import", pack(first, first), 400);
    await post("import", { version: 1, templates: [def] }, 400);
    expect(requests).toHaveLength(0);
    const old = await post("save", { scope: "system", template: def });
    const own = await post("save", { scope: "personal", template: def });
    const ref = { id: old.id, revision: 1 };
    await post("link", { ref: { id: own.id, revision: 1 }, id: first.id }, 400);
    const different = {
      ...item(),
      format: "rich_text",
      content: [
        { id: randomUUID(), type: "paragraph", children: [{ text: "Rich" }] },
      ],
    };
    release = { version: 2, templates: [{ ...different, content: "" }] };
    await post("official/status", { force: true });
    await post("link", { ref, id: different.id }, 400);
    release = pack(first, second);
    await post("link", { ref, id: first.id });
    await post("link", { ref, id: second.id }, 409);
    const before = await list();
    const pending = await post("official/download");
    expect(pending.conflicts).toHaveLength(1);
    expect(await list()).toEqual(before);
    const accepted = await post("import/confirm", {
      pack: release,
      approved: [pending.conflicts[0].token],
    });
    expect(accepted).toMatchObject({ updated: 1, added: 1 });
    expect((await get(old.id)).revision).toBe(2);
    expect((await get(own.id)).revision).toBe(1);
    const another = (await list()).find(
      (r) => r.id !== old.id && r.state === "draft",
    )!;
    expect(another.title).toBe(def.title);
    await action(old.id, 2, "publish");
    await action(another.id, 1, "publish");
    await action(another.id, 2, "archive");
    expect((await post("import", release)).skipped).toBe(2);
    await post(
      "import",
      {
        version: 2,
        templates: [item(), { ...different, id: first.id, edition: 2 }],
      },
      400,
    );
    expect(await list()).toHaveLength(3);
    const prevCount = requests.length;
    expect(
      (await post("official/status", { force: false })).available,
    ).toHaveLength(0);
    expect(requests).toHaveLength(prevCount);
    const initial = release;
    release = pack(
      { ...first, edition: 2, title: "Renamed", content: "# Updated" },
      { ...second, edition: 2 },
    );
    await db
      .updateTable("template_checks")
      .set({ checked_at: "2020-01-01T00:00:00.000Z" })
      .execute();
    expect(
      (await post("official/status", { force: false })).available,
    ).toHaveLength(2);
    expect(requests.length).toBe(prevCount + 1);
    expect((await get(old.id)).title).toBe(def.title);
    corrupt = true;
    await post("official/download", {}, 502);
    expect((await get(old.id)).revision).toBe(3);
    corrupt = false;
    expect((await post("official/download")).updated).toBe(2);
    expect(await get(old.id)).toMatchObject({
      title: "Renamed",
      revision: 4,
      state: "published",
    });
    expect(await get(another.id)).toMatchObject({
      revision: 4,
      state: "archived",
    });
    expect((await post("read", { id: old.id, revision: 4 })).identity).toEqual({
      id: first.id,
      edition: 2,
    });
    await post("read", { id: old.id, revision: 3 }, 409);
    expect((await post("import", initial)).skipped).toBe(2);
    await post("save", {
      ref: { id: old.id, revision: 4 },
      scope: "system",
      template: { ...def, content: "# Customized" },
    });
    const batch = pack(item(), { ...first, edition: 3 });
    const conflict = await post("import", batch);
    expect(conflict.conflicts).toHaveLength(1);
    expect(await list()).toHaveLength(3);
    await action(old.id, 5, "publish");
    await post(
      "import/confirm",
      { pack: batch, approved: [conflict.conflicts[0].token] },
      409,
    );
    expect((await get(old.id)).content).toBe(JSON.stringify("# Customized"));
    const updated = await post("import", batch);
    release = batch;
    expect(
      await post("official/download", {
        approved: [updated.conflicts[0].token],
      }),
    ).toMatchObject({ added: 1, updated: 1 });
    expect(await get(old.id)).toMatchObject({
      state: "published",
      revision: 7,
    });
    await action(old.id, 7, "remove");
    expect((await post("import", pack({ ...first, edition: 4 }))).skipped).toBe(
      1,
    );
    expect((await get(old.id)).state).toBe("removed");
    expect(await list()).toHaveLength(4);
  } finally {
    await app.close();
    await db.destroy();
  }
}, 45000);

it("limits release checks to fixed HTTPS assets, bounded bytes and validated manifests", async () => {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  try {
    for (const response of [
      Response.redirect("http://localhost/private"),
      Response.redirect("https://github.com/elsewhere"),
      new Response("x".repeat(65537)),
      Response.json({ version: 1 }),
    ]) {
      let calls = 0;
      const client = createOfficialTemplates(db, async (url) => {
        expect(String(url)).toBe(
          "https://raw.githubusercontent.com/workhold/doca-templates/main/releases/zh.json",
        );
        calls++;
        return response;
      });
      expect((await client.status("zh", true)).failed).toBe(true);
      expect(calls).toBe(1);
      await client.close();
    }
  } finally {
    await db.destroy();
  }
});

it("keeps libraries independent across the eight locales and rejects foreign releases", async () => {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  const { locales } = await import("@doca/i18n");
  const { applyPack } = await import("@server/services/template-pack.js");
  const { initialLanguages } =
    await import("@server/services/template-origins.js");
  const owner = await createUser(
    db,
    {
      login: "locales",
      displayName: "Test",
      password: "language-test-password",
    },
    { bootstrap: true },
  );
  const actor = { ...owner, admin: 1 };
  const libraries = new Map(
    locales.map((l) => [
      l,
      item(1, [...initialLanguages].find(([, lang]) => lang === l)![0]),
    ]),
  );
  expect(new Set([...libraries.values()].map((t) => t.id)).size).toBe(8);
  const checks: string[] = [];
  let wrong = false;
  const client = createOfficialTemplates(db, async (url) => {
    const u = new URL(String(url));
    const l = locales.find(
      (code) =>
        u.pathname.endsWith("/" + code + ".json") ||
        u.pathname.includes("/" + code + "-v"),
    )!;
    const t = libraries.get(l)!;
    const bytes = JSON.stringify(pack(t));
    if (u.hostname === "github.com") {
      const file =
        l === "zh" ? "doca-templates.json" : "doca-templates." + l + ".json";
      expect(u.pathname).toBe(
        "/workhold/doca-templates/releases/download/" + l + "-v2.1.0/" + file,
      );
      return new Response(bytes);
    }
    checks.push(l);
    if (l === "ko" && u.hostname === "raw.githubusercontent.com")
      return new Response(null, { status: 503 });
    if (l === "ko") expect(u.hostname).toBe("api.github.com");
    return Response.json({
      locale: l,
      tag: (wrong ? "zh" : l) + "-v2.1.0",
      version: 2,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      templates: [
        { id: t.id, edition: t.edition, title: t.title, format: t.format },
      ],
    });
  });
  try {
    await client.monitor();
    expect(checks).toEqual([]);
    for (const lang of locales) {
      const downloaded = await client.download(lang);
      expect(await applyPack(db, actor, downloaded, [], lang)).toMatchObject({
        added: 1,
      });
      expect((await client.status(lang, false)).available).toEqual([]);
    }
    await db
      .updateTable("template_sources")
      .set({ locale: null })
      .where("locale", "=", "zh")
      .execute();
    await db
      .updateTable("template_checks")
      .set({ checked_at: "2026-01-01T00:00:00.000Z" })
      .execute();
    checks.length = 0;
    await client.monitor();
    expect(new Set(checks)).toEqual(new Set(locales));
    expect((await client.status("en", false)).languages).toEqual([...locales]);
    const get = () =>
      db
        .selectFrom("template_sources")
        .innerJoin("local_templates", "template_id", "local_templates.id")
        .selectAll()
        .orderBy("source_id")
        .execute();
    const before = await get();
    libraries.get("en")!.edition++;
    const en = await client.download("en");
    await expect(applyPack(db, actor, en, [], "ja")).rejects.toThrow(
      "template_language_mismatch",
    );
    expect((await applyPack(db, actor, en, [], "en")).updated).toBe(1);
    const after = await get();
    expect(after.filter((t) => t.locale !== "en")).toEqual(
      before.filter((t) => t.locale !== "en"),
    );
    wrong = true;
    await expect(client.download("ja")).rejects.toThrow(
      "template_download_failed",
    );
    expect((await client.status("ja", false)).failed).toBe(true);
    expect((await client.status("en", false)).failed).toBe(false);
  } finally {
    await client.close();
    await db.destroy();
  }
}, 45000);
