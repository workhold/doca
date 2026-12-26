import { it, expect } from "vitest";
import { openTestDatabase } from "./database.js";
import { createApp } from "@server/app/create-app.js";
import { createUser } from "@core/modules/identity/passwords.js";
import {
  TEMPLATE_FORMATS,
  blankTemplateContent,
} from "@core/modules/templates/content.js";

it("isolates personal templates and freezes each reviewed revision before publication", async () => {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  const password = "isolated-template-test";
  const owner = await createUser(
    db,
    { login: "admin1", password, displayName: "admin1" },
    { bootstrap: true },
  );
  for (const login of ["member1", "member2"])
    await createUser(
      db,
      { login, password, displayName: login },
      { actor: { ...owner, admin: 1 } },
    );
  const app = await createApp(db, {
    origin: "http://localhost",
    pluginDirectory: "artifacts/verification/template-library/plugins",
    webhookDispatch: false,
  });
  try {
    const post = async (
      path: string,
      payload: object,
      cookie = "",
      expected = 200,
    ) => {
      const r = await app.inject({
        method: "POST",
        url: "/api/v1/" + path,
        headers: { host: "localhost", origin: "http://localhost", cookie },
        payload,
      });
      expect(r.statusCode, r.body.slice(0, 400)).toBe(expected);
      return path === "auth/login"
        ? r.headers["set-cookie"]!.toString().split(";")[0]
        : r.json();
    };
    const login = (name: string) =>
      post("auth/login", { login: name, password });
    const admin = await login("admin1"),
      member = await login("member1"),
      other = await login("member2");
    const cmd = (op: string, payload: object, cookie = member, status = 200) =>
      post("template-library/" + op, payload, cookie, status);
    const search = (cookie: string, format = "markdown") =>
      post(
        "creation-resources/templates/search",
        { contract: { id: "doca.document." + format, version: 1 } },
        cookie,
      );
    const def = {
      format: "markdown",
      title: "Team note",
      category: "Work",
      summary: "",
      content: "# Private",
    };
    const { id } = await cmd("save", { scope: "personal", template: def });
    const ref = { id, revision: 1 };
    await cmd("list", { scope: "system" }, member, 403);
    await cmd("read", ref, other, 404);
    expect((await search(other)).items).toHaveLength(0);
    const mine = (await search(member)).items[0];
    expect(mine.title).toBe(def.title);
    expect(
      (
        await post(
          "creation-resources/templates/search",
          { tags: ["example.external.tag"] },
          member,
        )
      ).items,
    ).toHaveLength(0);
    expect(
      (
        await post(
          "creation-resources/templates/search",
          { tags: mine.tags },
          member,
        )
      ).items,
    ).toHaveLength(1);
    expect(
      (
        await post(
          "creation-resources/templates/search",
          {
            contract: mine.contract,
            contentType: { id: "doca.native.presentation", version: 2 },
          },
          member,
        )
      ).items,
    ).toHaveLength(0);
    expect((await search(member, "rich_text")).items).toHaveLength(0);
    await cmd("action", { ref, action: "submit" });
    await cmd("action", { ref, action: "submit" }, member, 409);
    await cmd("save", {
      scope: "personal",
      template: { ...def, content: "# Next" },
      ref: { id, revision: 2 },
    });
    const review = (await cmd("list", { scope: "reviews" }, admin)).items[0];
    const frozen = { id: review.id, revision: 1 };
    await cmd("action", { ref: frozen, action: "approve" }, member, 403);
    expect((await cmd("read", frozen, admin)).content).toBe(def.content);
    await cmd("action", { ref: frozen, action: "approve" }, admin);
    await cmd("action", { ref: frozen, action: "approve" }, admin, 409);
    const published = (await search(other)).items[0];
    expect(published.ref.providerId).toBe("doca.templates.system");
    const created = await post(
      "resources",
      {
        kind: "document",
        format: "markdown",
        title: def.title,
        template: { ref: published.ref, parameters: {} },
      },
      other,
    );
    const snapshot = await cmd("snapshot", { id: created.id }, other);
    expect(snapshot.content).toBe(def.content);
    await cmd("snapshot", { id: created.id }, member, 404);
    await cmd(
      "action",
      { ref: { id: published.ref.id, revision: 1 }, action: "archive" },
      admin,
    );
    expect((await search(other)).items).toHaveLength(0);
    await cmd("action", { ref: { id, revision: 3 }, action: "submit" });
    const next = (await cmd("list", { scope: "reviews" }, admin)).items[0];
    await cmd(
      "action",
      { ref: { id: next.id, revision: 1 }, action: "reject", reason: "revise" },
      admin,
    );
    expect(
      (await cmd("list", { scope: "personal" })).items[0].review.reason,
    ).toBe("revise");
    const templates = TEMPLATE_FORMATS.map((format) => ({
      ...def,
      id: crypto.randomUUID(),
      edition: 1,
      format,
      content: blankTemplateContent(format),
    }));
    await cmd("import?locale=zh", { version: 1, templates }, member, 403);
    await cmd(
      "import?locale=zh",
      {
        version: 2,
        templates: [
          { ...def, id: crypto.randomUUID(), edition: 1 },
          {
            ...def,
            id: crypto.randomUUID(),
            edition: 1,
            content: "![bad](00000000-0000-0000-0000-000000000000)",
          },
        ],
      },
      admin,
      400,
    );
    expect((await cmd("list", { scope: "system" }, admin)).items).toHaveLength(
      1,
    );
    await cmd("import?locale=zh", { version: 1, templates }, admin, 400);
    await cmd("import?locale=zh", { version: 2, templates }, admin);
    for (const format of TEMPLATE_FORMATS) {
      const items = (await cmd("list", { scope: "system", format }, admin))
        .items;
      const draft = items.find((r: { state: string }) => r.state === "draft");
      expect(draft.format).toBe(format);
      await cmd(
        "action",
        { action: "publish", ref: { id: draft.id, revision: 1 } },
        admin,
      );
      const available = (await search(other, format)).items;
      expect(available).toHaveLength(1);
      const result = await post(
        "resources",
        {
          kind: "document",
          title: format,
          format,
          template: { ref: available[0].ref, parameters: {} },
        },
        other,
      );
      expect(result.format).toEqual(format);
      const read = await cmd("snapshot", { id: result.id }, other);
      expect(read.format).toBe(format);
      await cmd("save", { scope: "personal", template: read }, other);
    }
  } finally {
    await app.close();
    await db.destroy();
  }
}, 45000);
