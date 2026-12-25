// Run after pnpm build. Use a temporary site and a synthetic template.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import { openTestDatabase } from "../tests/database.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { installTemplate } from "../tests/creation-resource-fixtures.js";

const output = resolve("artifacts/verification/document-defaults");
await mkdir(output, { recursive: true });
const root = await mkdtemp(join(tmpdir(), "doca-defaults-ui-"));
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root } },
});
const { createApp } = await import("../apps/server/src/app/create-app.js");
const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
const origin = "http://127.0.0.1:39837";
const password = randomBytes(20).toString("hex");
const admin = await createUser(
  db,
  { login: "defaults-admin", displayName: "Admin", password },
  { bootstrap: true },
);
await createUser(
  db,
  { login: "defaults-member", displayName: "Member", password },
  { actor: { ...admin, admin: 1 } },
);
const app = await createApp(db, {
  origin,
  pluginDirectory: join(root, "plugins"),
  staticDirectory: resolve("apps/web/dist"),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const fixture = installTemplate(db, "rich_text", [
  { type: "paragraph", children: [{ text: "Example letterhead" }] },
]);
await app.listen({ host: "127.0.0.1", port: 39837 });
const browser = await chromium.launch({ channel: "chrome", headless: true });
async function session(login: string, route: string) {
  const context = await browser.newContext({
    viewport: { width: 1400, height: 950 },
  });
  const response = await context.request.post(origin + "/api/v1/auth/login", {
    headers: { origin },
    data: { login, password },
  });
  assert.equal(response.status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(origin + "/#/" + route);
  return page;
}
try {
  const settings = await session(
    "defaults-admin",
    "admin?tab=platform&platform=general",
  );
  const row = settings.locator(".document-default-row").first();
  await row.getByText("选择模板").click();
  await settings.locator(".template-card").first().click();
  await settings.getByText("设为默认模板", { exact: true }).click();
  await row.getByText("Template", { exact: true }).waitFor();
  await settings
    .locator(".document-defaults")
    .screenshot({ path: join(output, "settings.png") });

  const page = await session("defaults-member", "home");
  const open = () => page.locator(".sidebar-create-entry").first().click();
  const quick = page.getByText("使用默认模板", { exact: true });
  await open();
  await quick.waitFor();
  await page
    .locator(".create-popover")
    .screenshot({ path: join(output, "menu.png") });
  await page
    .getByRole("button", { name: "新建空白文档或选择其他模板" })
    .click();
  await page.locator(".template-blank").waitFor();
  await page.reload();
  await open();
  const created = page.waitForResponse(
    (r) =>
      r.url() === origin + "/api/v1/resources" &&
      r.request().method() === "POST",
  );
  await quick.click();
  const result = await created;
  assert.equal(result.status(), 200);
  assert.deepEqual(result.request().postDataJSON().template, fixture.selection);
  await page.waitForURL("**/#/r/*");
  await page.getByText("Example letterhead", { exact: true }).first().waitFor();

  fixture.dispose();
  await page.goto(origin + "/#/home");
  await open();
  let writes = 0;
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url() === origin + "/api/v1/resources")
      writes++;
  });
  await quick.click();
  await page.locator(".template-blank").waitFor();
  assert.equal(writes, 0);
  await settings.reload();
  await row.getByText("所选版本不可用").waitFor();
  await row.getByText("清除", { exact: true }).click();
  await row.getByText("未设置", { exact: true }).waitFor();
  console.log(
    "Site defaults: selection, member creation, alternatives, unavailable provider and reset passed.",
  );
} finally {
  await browser.close();
  await app.close();
  await db.destroy();
  await rm(root, { recursive: true, force: true });
}
