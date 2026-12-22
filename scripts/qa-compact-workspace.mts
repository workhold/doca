// Run with pnpm exec tsx scripts/qa-compact-workspace.mts [built Web directory].
// An isolated profile, in-memory SQLite and synthetic documents only.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { openDatabase } from "../packages/db/src/index.js";

const output = resolve("artifacts/verification/compact-workspace");
await mkdir(output, { recursive: true });
const root = await mkdtemp(join(output, "storage-"));
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root } },
});
const { createApp } = await import("../apps/server/src/app/create-app.js");
const { storageRuntime } = await import("../apps/server/src/adapters/storage.js");
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const credentials = { login: "compactqa", password: randomUUID() };
await createUser(db, { ...credentials, displayName: "QA Admin" }, { bootstrap: true });
const server = createServer();
await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
const address = server.address();
assert(address && typeof address !== "string");
await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
const origin = `http://127.0.0.1:${address.port}`;
const app = await createApp(db, {
  origin,
  staticDirectory: resolve(process.argv[2] ?? "apps/web/dist"),
  storage: { ...storageRuntime(), root },
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await app.listen({ host: "127.0.0.1", port: address.port });
  const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 390, height: 780 } });
  const login = await context.request.post(`${origin}/api/v1/auth/login`, { headers: { origin }, data: credentials });
  assert.equal(login.status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  async function create(title: string, fields: Record<string, string>) {
    const result = await context.request.post(origin + "/api/v1/resources", {
      headers: { origin },
      data: { kind: "document", title, ...fields },
    });
    assert.equal(result.status(), 200);
    return (await result.json()).id as string;
  }
  const library = await create("用户研究与体验设计", { kind: "library", format: "rich_text" });
  const doc = await create("用户调研记录与建议汇总 / 2026 年 12 月", { format: "markdown", libraryId: library });
  const sheet = await create("反馈汇总", { format: "spreadsheet" });
  const rich = await create("产品评审", { format: "rich_text" });
  const visit = async (route: string, layout = "compact") => {
    await page.goto(origin + "/#/" + route + "?from=dsh&layout=" + layout);
    await page.locator(layout === "compact" ? '.app-shell[data-workspace-layout="compact"]' : '.app-shell:not([data-workspace-layout])').first().waitFor();
  };
  const shot = async (name: string) => page.screenshot({ path: join(output, name + ".png"), animations: "disabled" });
  const comments = page.locator("button.region-comment-toggle");
  const assertComments = async () => {
    await comments.waitFor();
    await page.waitForFunction(() => document.querySelector(".region-comment-toggle")?.clientWidth);
    const target = await comments.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("button") === el;
    });
    assert(target, "A floating control covers the comment toggle");
    await comments.click();
    await page.locator(".region-comments-drawer").waitFor();
    await page.locator(".region-comments-drawer .comment-control").last().click();
    await page.locator(".region-comments-drawer").waitFor({ state: "detached" });
  };
  await page.setViewportSize({ width: 844, height: 390 });
  await visit("r/" + doc);
  await page.locator(".cm-content").waitFor();
  assert(await page.locator(".markdown-toolbar").evaluate(el => el.clientHeight <= 50));
  await shot("markdown-short");
  await assertComments();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.locator(".document-mode-switch .select-trigger").click();
  await page.getByRole("option", { name: "阅读", exact: true }).click();
  await page.locator("#editor-toolbar-slot[hidden]").waitFor({ state: "attached" });
  assert(await page.locator(".topbar").evaluate(el => el.clientHeight < 100));
  await assertComments();
  await shot("reading");
  await page.locator(".compact-reading-toggle").click();
  await page.locator(".compact-workspace-nav button").click();
  const name = page.locator(".compact-sidebar-overlay .brand span").last();
  await name.waitFor();
  assert((await name.innerText()).includes("用户研究"));
  await shot("library-drawer");
  await page.keyboard.press("Escape");
  await visit("r/" + sheet);
  await page.locator(".sheet-document").waitFor();
  await page.locator(".topbar .region-comment-toggle").waitFor();
  await assertComments();
  await visit("r/" + rich);
  await page.locator(".sk-editable").waitFor();
  await visit("documents");
  const rows = page.locator(".document-table-row");
  await rows.first().waitFor();
  for (const width of [320, 390, 616]) {
    await page.setViewportSize({ width, height: 720 });
    const tabs = page.locator(".home-tabs");
    assert(await tabs.evaluate(e => e.scrollWidth <= e.clientWidth + 1));
    assert((await rows.first().boundingBox())!.y < 205);
    await shot("documents-" + width);
  }
  const filters = page.locator(".compact-filter-toggle");
  await filters.click();
  await page.locator(".dashboard-toolbar .select-trigger").first().click();
  await page.getByRole("option", { name: "个人文档", exact: true }).click();
  await filters.click();
  assert.match(await filters.innerText(), /1/);
  await rows.first().waitFor();
  const menu = rows.first().locator("details.menu");
  await menu.locator("summary").click();
  await menu.getByRole("button", { name: "置顶", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.table-row-actions button[aria-pressed="true"]'));
  if (!(await menu.evaluate(e => e.hasAttribute("open")))) await menu.locator("summary").click();
  assert(await menu.getByRole("button", { name: "收藏", exact: true }).isVisible());
  assert(await menu.locator('a[target="_blank"]').isVisible());
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 320, height: 640 });
  await page.locator(".compact-search-button").click();
  await page.locator(".search-result small").first().waitFor();
  assert(await page.locator(".search-results").evaluate(e => e.scrollWidth <= e.clientWidth + 1));
  await shot("search");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 780 });
  await visit("documents", "normal");
  await page.locator(".dashboard-home .dashboard-toolbar .select-trigger").first().waitFor();
  assert.equal(await filters.count(), 0);
  await shot("regular");
  console.log("Compact workspace and regular layout checks passed");
} finally {
  await browser.close();
  await app.close();
  await db.destroy();
  await rm(root, { recursive: true, force: true });
}
