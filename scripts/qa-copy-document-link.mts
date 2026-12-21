// Run against a built Web bundle with synthetic documents and an isolated clipboard.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, type Locator, type Page } from "playwright-core";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";

const output = resolve("artifacts/verification/copy-document-link");
await mkdir(output, { recursive: true });
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root: resolve(output, "storage") } },
});
const { createApp } = await import("../apps/server/src/app/create-app.js");
const { storageRuntime } = await import("../apps/server/src/adapters/storage.js");
const port = 39478;
const origin = `http://127.0.0.1:${port}`;
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const app = await createApp(db, {
  origin,
  staticDirectory: resolve(process.argv[2] ?? "apps/web/dist"),
  storage: storageRuntime(),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
const password = "isolated-link-qa-2026";
const errors: string[] = [];
const writes: string[] = [];
const checks: string[] = [];
let page: Page | undefined;
try {
  await app.listen({ host: "127.0.0.1", port });
  const owner = { ...await createUser(db, {
    login: "link-owner", displayName: "Owner", password,
  }, { bootstrap: true }), admin: 1 };
  const reader = await createUser(db, {
    login: "link-reader", displayName: "Reader", password,
  }, { actor: owner });
  const content = createContent(db);
  const library = await content.create(owner, { kind: "library", format: "rich_text", title: "测试知识库" });
  const document = (title: string) => content.create(owner, {
    kind: "document", format: "rich_text", title, libraryId: library.id,
  });
  const destination = await content.create(owner, {
    kind: "library", format: "rich_text", title: "目标知识库",
  });
  const source = await document("待迁移的文档");
  const child = await content.create(owner, {
    kind: "document", format: "rich_text", title: "一起迁移的子文档",
    libraryId: library.id, parentId: source.id,
  });
  const current = await document("正在阅读");
  for (let n = 0; n < 9; n++) await document("目录文档 " + n);
  const other = await document("另一篇文档");
  await content.permissions(owner, other.id, {
    version: other.version, accessMode: "custom", visibility: "invited",
    grants: [{ userId: reader.id, role: "reader" }],
  });
  const open = async (login: string, hash: string) => {
    const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 1400, height: 640 } });
    const response = await context.request.post(origin + "/api/v1/auth/login", {
      headers: { origin }, data: { login, password },
    });
    assert.equal(response.status(), 200, await response.text());
    const p = await context.newPage();
    page = p;
    p.setDefaultTimeout(10000);
    p.on("pageerror", (error) => errors.push(error.message));
    p.on("request", (request) => {
      if (/\/(copy|permissions|share-links)(\/|$)/.test(request.url()) && request.method() !== "GET")
        errors.push(request.url());
    });
    await p.exposeFunction("recordCopy", (text: string) => writes.push(text));
    await p.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: Reflect.get(window, "recordCopy") },
      });
    });
    await p.goto(origin + "/" + hash);
    return p;
  };
  const copy = async (menu: Locator, id: string, name: string) => {
    const p = menu.page();
    const before = p.url();
    const count = writes.length;
    const button = menu.getByText("复制链接", { exact: true });
    await button.waitFor();
    await p.screenshot({ path: resolve(output, name + ".png") });
    await button.click();
    await menu.waitFor({ state: "hidden" });
    const notice = p.locator(".feedback-success").filter({ hasText: "已复制" });
    await notice.waitFor();
    assert.deepEqual(writes.slice(count), [origin + "/#/r/" + id]);
    assert.equal(p.url(), before);
    await notice.getByRole("button").click();
    checks.push(name);
  };
  const editor = await open("link-owner", "#/r/" + current.id + "?display=normal");
  const row = editor.locator(`.tree-row[data-resource-id="${other.id}"]`);
  await row.hover();
  await row.locator(".tree-more").click();
  const tree = editor.locator(".tree-document-menu");
  await tree.getByText("复制文档", { exact: true }).waitFor();
  const bounds = await tree.boundingBox();
  assert(bounds && bounds.y >= 0 && bounds.y + bounds.height <= 640);
  await copy(tree, other.id, "tree");
  await editor.locator(`.tree-row[data-resource-id="${current.id}"] [aria-current=page]`).waitFor();
  const header = editor.locator(".resource-actions details.menu").filter({ has: editor.locator(".document-more-menu") });
  await header.locator(":scope > summary").click();
  await copy(header.locator(".document-more-menu"), current.id, "header");

  await editor.goto(origin + "/#/documents");
  const ownerRow = editor.locator(".document-table-row").filter({ hasText: "正在阅读" });
  await ownerRow.locator(".table-row-actions summary").click();
  await ownerRow.getByText("删除", { exact: true }).waitFor();
  await copy(ownerRow.locator(".menu-items"), current.id, "owner-list");

  const list = await open("link-reader", "#/documents");
  await list.getByRole("tab", { name: "与我协作" }).click();
  const actions = list.locator(".document-table-row").filter({ hasText: "另一篇文档" }).locator(".table-row-actions");
  await actions.locator("summary").click();
  const menu = actions.locator(".menu-items");
  assert.equal(await menu.locator("button").count(), 1);
  await copy(menu, other.id, "reader-list");
  await list.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new DOMException("Denied", "NotAllowedError"); };
  });
  await actions.locator("summary").click();
  await menu.getByText("复制链接", { exact: true }).click();
  await menu.waitFor({ state: "hidden" });
  await list.locator(".feedback-error").getByText("复制失败", { exact: true }).waitFor();
  assert.equal(await list.locator(".feedback-success").count(), 0);
  assert.equal(writes.length, 4);
  checks.push("clipboard-denied");
  await content.permissions(owner, library.id, {
    version: (await content.detail(owner, library.id)).resource.version,
    accessMode: "custom", visibility: "invited",
    grants: [{ userId: reader.id, role: "reader" }],
  });
  const openSourceMenu = async (p: Page) => {
    const sourceRow = p.locator(`.tree-row[data-resource-id="${source.id}"]`);
    await sourceRow.hover();
    await sourceRow.locator(".tree-more").click();
    const menu = p.locator(".tree-document-menu");
    await menu.getByText("复制文档", { exact: true }).waitFor();
    await menu.locator("button:enabled").filter({ hasText: "收藏" }).waitFor();
    assert.equal(await menu.getByText("收入知识库", { exact: true }).count(), 0);
    return menu;
  };
  const readOnly = await open("link-reader", "#/r/" + current.id);
  assert.equal(await (await openSourceMenu(readOnly)).getByText("移动位置").count(), 0);
  await readOnly.close();
  checks.push("reader-no-move");

  await editor.goto(origin + "/#/r/" + current.id);
  const original = editor.url();
  const moves: string[] = [];
  editor.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/move"))
      moves.push(request.url());
  });
  await header.locator(":scope > summary").click();
  await header.getByText("移动位置", { exact: true }).click();
  const dialog = editor.locator(".document-move-dialog");
  await dialog.waitFor();
  const modes = await dialog.locator(".document-move-choice").allInnerTexts();
  await dialog.getByText("取消", { exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(moves, []);
  const ownerMenu = await openSourceMenu(editor);
  await ownerMenu.getByText("移动位置", { exact: true }).waitFor();
  await ownerMenu.screenshot({ path: resolve(output, "tree-move.png") });
  await ownerMenu.getByText("移动位置", { exact: true }).click();
  await dialog.waitFor();
  assert.deepEqual(await dialog.locator(".document-move-choice").allInnerTexts(), modes);
  await dialog.getByText(destination.title, { exact: true }).click();
  await dialog.getByText("确认迁移", { exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await editor.locator(`.tree-row[data-resource-id="${source.id}"]`).waitFor({ state: "detached" });
  assert.equal(editor.url(), original);
  assert.deepEqual(moves, [origin + "/api/v1/resources/" + source.id + "/move"]);
  assert.equal((await content.detail(owner, current.id)).resource.library_id, library.id);
  assert.equal((await content.detail(owner, source.id)).resource.library_id, destination.id);
  const moved = (await content.detail(owner, child.id)).resource;
  assert.equal(moved.parent_id, source.id);
  assert.equal(moved.library_id, destination.id);
  checks.push("shared-move-dialog", "move-selected-subtree");
  assert.deepEqual(errors, []);
  await writeFile(resolve(output, "result.json"), JSON.stringify({ checks, writes, errors }, null, 2));
  console.log("PASS", checks);
} catch (error) {
  await page?.screenshot({ path: resolve(output, "failure.png") });
  console.error({ checks, errors, writes, url: page?.url() });
  throw error;
} finally {
  await browser.close();
  await app.close();
  await db.destroy();
}
