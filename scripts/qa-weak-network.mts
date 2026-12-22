// pnpm exec tsx scripts/qa-weak-network.mts <built Web directory> [--baseline]
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";

const baseline = process.argv.includes("--baseline");
const output = resolve("artifacts/verification/weak-network", baseline ? "baseline" : "checks");
await mkdir(output, { recursive: true });
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1, stores: { local: { provider: "local", root: resolve(output, "storage") } },
});
const { createApp } = await import("../apps/server/src/app/create-app.js");
const { storageRuntime } = await import("../apps/server/src/adapters/storage.js");
const port = Number(process.env.DOCA_QA_PORT ?? 39587);
const origin = "http://127.0.0.1:" + port;
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const app = await createApp(db, {
  origin, staticDirectory: resolve(process.argv[2] ?? "apps/web/dist"),
  storage: storageRuntime(), ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ locale: "zh-CN", serviceWorkers: "block" });
const page = await context.newPage();
const errors: string[] = [];
page.on("pageerror", e => errors.push(e.message));
page.setDefaultTimeout(8000);
const results: Record<string, boolean | number> = {};
try {
  await app.listen({ host: "127.0.0.1", port });
  const login = "network-qa", password = randomBytes(20).toString("hex");
  const owner = await createUser(db, { login, displayName: "QA", password }, { bootstrap: true });
  const doc = await createContent(db).create(owner, { kind: "document", format: "rich_text", title: "Atlas 计划" });
  const response = await context.request.post(origin + "/api/v1/auth/login", {
    headers: { origin }, data: { login, password },
  });
  assert.equal(response.status(), 200);
  const rows = page.locator(".dashboard-results");
  let fail = true, failPage = true;
  let stallOwned = true;
  await page.route("**/api/v1/resources?*", async route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("kind") !== "document") return route.continue();
    if (params.get("scope") === "owned" && stallOwned) return;
    const more = params.has("cursor");
    if (fail || (more && failPage)) return route.abort("connectionreset");
    return route.fulfill({ json: {
      items: [more ? { ...doc, id: "second", title: "Next page" } : doc],
      total: 2, nextCursor: more ? null : "page2",
    } });
  });
  await page.goto(origin + "/#/documents");
  await page.getByRole("alert").first().waitFor();
  await page.screenshot({ path: resolve(output, "list.png") });
  results.listRetry = await rows.getByRole("button", { name: "重试" }).isVisible();
  results.stillLoading = (await rows.innerText()).includes("正在加载");
  fail = false;
  if (!baseline) {
    assert(results.listRetry && !results.stillLoading);
    await rows.getByRole("button", { name: "重试" }).click();
    await rows.getByText(doc.title, { exact: true }).waitFor();
    await rows.locator(".load-more").click();
    await rows.getByRole("alert").waitFor();
    assert.equal(await rows.locator(".document-table-row").count(), 1);
    failPage = false;
    await rows.locator(".load-more").click();
    await rows.getByText("Next page", { exact: true }).waitFor();
    assert.equal(await rows.getByRole("alert").count(), 0);
    results.paginationRetry = true;
    // Hold a real browser fetch open until the client deadline fires.
    const owned = page.getByRole("tab", { name: "归我所有" });
    await owned.click();
    await rows.getByRole("status").waitFor();
    assert.equal(await rows.locator(".document-table-row").count(), 0);
    await rows.getByRole("alert").waitFor({ timeout: 20000 });
    assert.equal(await rows.getByRole("status").count(), 0);
    stallOwned = false;
    await rows.getByRole("button", { name: "重试" }).click();
    await rows.getByText(doc.title, { exact: true }).waitFor();
    assert.equal(await owned.getAttribute("aria-selected"), "true");
    results.timeoutAndFilterRecovery = true;
  }

  let release!: () => void;
  const held = new Promise<void>(done => { release = done; });
  await page.route("**/api/v1/files/search?*", async route => {
    await held;
    await route.fulfill({ status: 503, json: { message: "File lookup unavailable" } });
  });
  await page.route("**/api/v1/search/documents?*", route => route.fulfill({
    json: { items: route.request().url().includes("q=Atlas") ? [doc] : [], total: 1 },
  }));
  await page.keyboard.press("Control+k");
  const search = page.locator(".search-results");
  const hit = search.locator(".search-hit");
  const docs = page.waitForResponse(r => r.url().includes("/search/documents?q=Atlas"));
  await page.locator(".search-input input").fill("Atlas");
  await docs;
  results.shownWhilePending = await hit.waitFor({ timeout: 1500 }).then(() => true, () => false);
  assert.equal(await search.getAttribute("aria-busy"), "true");
  release();
  await search.getByRole("alert").waitFor();
  await page.screenshot({ path: resolve(output, "search.png") });
  results.shownAfterFailure = await hit.isVisible();
  if (!baseline) assert(results.shownWhilePending && results.shownAfterFailure);

  let reads = 0, inFlight = 0, peak = 0;
  let foreground = false;
  await page.route("**/api/v1/files?*", async route => {
    const first = ++reads === 1;
    peak = Math.max(peak, ++inFlight);
    const pending = first || (foreground && reads === 3);
    if (!pending) await delay(2600);
    inFlight--;
    if (page.isClosed()) return;
    await route.fulfill({ json: {
      parent: { type: "system", id: "root" }, folders: [],
      files: [{
        id: "test", name: "Atlas.txt", mime: "text/plain", size: 12, version: 1,
        updated_at: new Date().toISOString(), extract_status: pending ? "pending" : "ready",
        ai_description: pending ? null : "Atlas", locked: false,
      }],
    } });
  });
  await page.goto(origin + "/#/files");
  await page.locator(".file-ai-badge.parsing").first().waitFor();
  await delay(7000);
  results.pollRequestsIncludingInitial = reads;
  results.peakFolderReads = peak;
  results.ready = await page.locator(".file-ai-badge:not(.parsing)").first().isVisible();
  await page.screenshot({ path: resolve(output, "files.png") });
  if (!baseline) {
    assert(reads === 2 && peak === 1 && results.ready);
    foreground = true;
    const refresh = page.locator(".files-refresh");
    await refresh.click();
    await page.locator(".file-ai-badge.parsing").first().waitFor();
    await refresh.click();
    await page.locator(".file-ai-badge:not(.parsing)").first().waitFor();
    assert.equal(reads, 4);
    assert.equal(peak, 1);
    results.foregroundRefresh = true;
    const failed = page.waitForEvent("requestfailed", request => request.url().includes("/api/v1/files?"));
    const started = page.waitForRequest(request => request.url().includes("/api/v1/files?"));
    await refresh.click();
    await started;
    await page.evaluate(() => { location.hash = "/documents"; });
    await failed;
    await rows.getByText(doc.title, { exact: true }).waitFor();
    assert.equal(await page.getByRole("alert").count(), 0);
    results.cancelOnLeave = true;

    // Stall the folder and both keyword branches concurrently, then recover
    // through the UI without reloading the page or changing the query.
    let stall = true;
    await page.route("**/api/v1/files?*", route => {
      if (!stall) return route.continue();
    });
    await page.route("**/api/v1/files/search?*", route => {
      if (!stall) return route.fulfill({ json: { items: [] } });
    });
    await page.route("**/api/v1/search/documents?*", route => {
      if (!stall || !route.request().url().includes("q=Atlas")) return route.fallback();
    });
    await page.goto(origin + "/#/files");
    await page.locator(".files-loading").first().waitFor();
    await page.keyboard.press("Control+k");
    await page.locator(".search-input input").fill("Atlas");
    await search.getByRole("alert").nth(1).waitFor({ timeout: 20000 });
    await page.locator(".files-error").waitFor();
    stall = false;
    await page.locator(".search-input button[type=submit]").click();
    await hit.waitFor();
    assert.equal(await search.getByRole("alert").count(), 0);
    assert(await page.locator(".search-input input").evaluate(input => document.activeElement === input));
    await page.keyboard.press("Escape");
    await search.waitFor({ state: "hidden" });
    await page.locator(".files-refresh").click();
    await page.locator(".files-item-count").waitFor();
    assert.equal(await page.locator(".files-error").count(), 0);
    results.searchAndFolderRecovery = true;
  }
  assert.deepEqual(errors, []);
  console.log({ results, chrome: browser.version() });
} catch (error) {
  await page.screenshot({ path: resolve(output, "failure.png") });
  console.error({ results, errors, url: page.url(), body: (await page.locator("body").innerText()).slice(0, 400) });
  throw error;
} finally {
  await writeFile(resolve(output, "result.json"), JSON.stringify({ results, errors, chrome: browser.version() }, null, 2));
  await browser.close();
  await app.close();
  await db.destroy();
}
