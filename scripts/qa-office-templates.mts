import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
// Run from a built checkout with a disposable official 0.1.6 package and three approved samples.
// The optional --defaults mode exercises the site defaults API and Web create menu.
const base = resolve("artifacts/verification/office-web");
mkdirSync(base, { recursive: true });
const fixture = process.env.DOCA_QA_RESOURCES_PLUGIN;
const samples = process.env.DOCA_QA_OFFICE_SAMPLES;
assert(
  fixture && samples,
  "Set DOCA_QA_RESOURCES_PLUGIN to the plugin package directory and DOCA_QA_OFFICE_SAMPLES to a directory with Example.pptx, Report.docx and Budget.xlsx",
);
const work = mkdtempSync(base + "/web-");
const combined = process.argv.includes("--defaults");

const origin = "http://127.0.0.1:39578";
const password = randomBytes(20).toString("hex");
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root: work + "/storage" } },
});
process.env.DOCA_PLUGIN_STORE_URL = "https://127.0.0.1:9";
const { openTestDatabase } = await import("../tests/database.js");
const { createApp } = await import("../apps/server/src/app/create-app.js");
const { createUser } =
  await import("../packages/core/src/modules/identity/passwords.js");
cpSync(fixture, work + "/plugins/doca.resources.manage", { recursive: true });
const db = await openTestDatabase({
  driver: "sqlite",
  path: work + "/site.db",
});
const app = await createApp(db, {
  origin,
  staticDirectory: resolve("apps/web/dist"),
  pluginDirectory: work + "/plugins",
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
  webhookDispatch: false,
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({
  viewport: { width: 1480, height: 1050 },
  locale: "zh-CN",
});
const page = await ctx.newPage();
page.setDefaultTimeout(35000);
const errors = [];
const posted = [];
page.on("pageerror", (e) => {
  errors.push(e.message);
  console.log("pageerror", e.message.slice(0, 130));
});
page.on("response", async (r) => {
  const u = new URL(r.url()).pathname;
  if (u.endsWith("/system/templates") && r.ok())
    posted.push((await r.json()).ref);
});
async function login(context, login) {
  const result = await context.request.post(origin + "/api/v1/auth/login", {
    headers: { origin },
    data: { login, password },
  });
  assert.equal(result.status(), 200);
}
const file = page.locator(".office-import input[type=file]");
const list = async () =>
  (
    await (
      await ctx.request.post(
        origin + "/api/v1/plugins/doca.resources.manage/templates/local/search",
        {
          headers: { origin },
          data: { library: "system", limit: 48, cursor: null },
        },
      )
    ).json()
  ).items;
const getSettings = async () =>
  await (
    await ctx.request.get(origin + "/api/v1/admin/document-defaults")
  ).json();
const open = async (name, src = name) => {
  await file.setInputFiles({
    name,
    mimeType: "application/octet-stream",
    buffer: readFileSync(samples + "/" + src),
  });
  await page
    .locator(".office-document,.office-import [role=alert]")
    .first()
    .waitFor();
  if (!(await page.locator(".office-document").count()))
    throw Error(await page.locator("[role=alert]").first().innerText());
  await page
    .locator(
      ".office-surface .history-editor-preview,.office-surface .template-surface",
    )
    .first()
    .waitFor();
  await page.waitForTimeout(1600);
};
const shot = async (name) =>
  page.screenshot({ path: base + "/" + name + ".png" });
const restart = async () => page.locator(".office-heading button").click();
const publish = async (check = false) => {
  if (check) await page.locator(".office-default input").check();
  await page.locator(".office-checks button.primary").click();
  await page
    .locator(".office-success,.office-import [role=alert]")
    .first()
    .waitFor();
  if (!(await page.locator(".office-success").count()))
    throw Error(await page.locator("[role=alert]").first().innerText());
};
try {
  await app.listen({ host: "127.0.0.1", port: 39578 });
  const owner = await createUser(
    db,
    { login: "site-owner", displayName: "Owner", password },
    { bootstrap: true },
  );
  for (const login of ["member-test", "other-admin"])
    await createUser(
      db,
      { login, displayName: login, password },
      { actor: { ...owner, admin: 1 } },
    );
  await db
    .updateTable("users")
    .set({ admin: 1 })
    .where("login", "=", "other-admin")
    .execute();
  await login(ctx, "site-owner");
  const member = await browser.newContext();
  await login(member, "member-test");
  const binary = {
    headers: {
      origin,
      "content-type": "application/zip",
      "x-doca-filename": "a.docx",
    },
    data: readFileSync(samples + "/Report.docx"),
  };
  assert.equal(
    (
      await member.request.post(
        origin + "/api/v1/admin/office-templates/review",
        binary,
      )
    ).status(),
    403,
  );
  await page.goto(origin + "/#/admin?tab=platform&platform=templates");
  await file.waitFor({ state: "attached" });
  await shot("initial");
  await open("Quarterly Report.pptx", "Example.pptx");
  assert.equal((await list()).length, 0);
  assert.equal(
    await page.locator(".office-default input").count(),
    combined ? 1 : 0,
  );
  await shot(combined ? "slides" : "standalone");
  if (!combined) {
    await restart();
    assert.equal((await list()).length, 0);
    await open("Report.docx");
    await publish();
    assert.equal((await list()).length, 1);
    console.log("standalone and cancel passed");
  } else {
    assert.equal(
      await page.locator(".office-default input").isChecked(),
      false,
    );
    await publish(true);
    await shot("success");
    assert.equal((await getSettings()).titles.presentation, "Quarterly Report");
    await restart();
    await open("Report.docx");
    await shot("word");
    await publish(true);
    assert.equal((await getSettings()).titles.rich_text, "Report");
    await restart();
    await open("Budget.xlsx");
    await shot("sheet");
    await publish(true);
    assert.equal((await getSettings()).titles.spreadsheet, "Budget");
    const home = await member.newPage();
    await home.goto(origin + "/#/home");
    await home.locator(".sidebar-create-entry").first().click();
    const quick = home
      .locator(".create-format button")
      .filter({ has: home.locator("small") });
    await quick.first().waitFor();
    assert.equal(await quick.count(), 3);
    const created = home.waitForResponse(
      (r) =>
        r.url() === origin + "/api/v1/resources" &&
        r.request().method() === "POST",
    );
    await quick.first().click();
    const doc = await created;
    assert.equal(doc.status(), 200);
    assert(
      posted.some(
        (ref) => ref.id === doc.request().postDataJSON().template.ref.id,
      ),
    );
    console.log("Member quick creation used the published default");
    await home.close();
    await restart();
    await open("Replacement.docx", "Report.docx");
    const second = await browser.newContext();
    await login(second, "other-admin");
    const reply = await second.request.put(
      origin + "/api/v1/admin/document-defaults",
      {
        headers: { origin },
        data: { revision: 3, ref: null, format: "rich_text" },
      },
    );
    assert.equal(reply.status(), 200);
    await publish(true);
    assert.equal((await getSettings()).revision, 4);
    assert.equal((await list()).length, 4);
    await page.locator(".office-success .office-warning").waitFor();
    await shot("conflict");
    await restart();
    await open("Report.docx");
    await page.locator(".office-checks button.primary").click();
    await page.locator(".office-import [role=alert]").waitFor();
    assert.equal((await list()).length, 4);
    console.log("combined defaults, conflict, duplicate passed");
  }
  for (const ref of posted) {
    const row = (await list()).find((a) => a.ref.id === ref.id);
    const format = row.contract.id.split(".").pop();
    const r = await member.request.post(origin + "/api/v1/resources", {
      headers: { origin },
      data: {
        kind: "document",
        title: row.title,
        format,
        template: { ref, parameters: {} },
      },
    });
    assert.equal(r.status(), 200);
    console.log("member created", format);
  }
  assert.equal(posted.length, combined ? 4 : 1);
  assert.deepEqual(errors, []);
} catch (e) {
  await shot("failure");
  throw e;
} finally {
  await browser.close();
  await app.close();
  await db.destroy();
}
