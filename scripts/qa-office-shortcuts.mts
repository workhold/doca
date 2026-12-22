// Run against a built Web bundle with synthetic documents and in-memory SQLite.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";

const output = resolve("artifacts/verification/office-shortcuts");
await mkdir(output, { recursive: true });
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root: resolve(output, "storage") } },
});
const { createApp } = await import("../apps/server/src/app/create-app.js");
const { storageRuntime } = await import("../apps/server/src/adapters/storage.js");
const port = Number(process.env.DOCA_QA_PORT ?? 39687);
const origin = `http://127.0.0.1:${port}`;
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const app = await createApp(db, {
  origin,
  staticDirectory: resolve(process.argv[2] ?? "apps/web/dist"),
  storage: storageRuntime(),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
const password = "isolated-office-qa-2026";
const errors: string[] = [];
try {
  await app.listen({ host: "127.0.0.1", port });
  const owner = { ...await createUser(db, {
    login: "office-owner", displayName: "Owner", password,
  }, { bootstrap: true }), admin: 1 };
  const content = createContent(db);
  const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
  const login = await context.request.post(origin + "/api/v1/auth/login", {
    headers: { origin }, data: { login: "office-owner", password },
  });
  assert.equal(login.status(), 200, await login.text());
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", error => errors.push(error.message));
  const key = (name: string) => page.keyboard.press(name);
  const synced = () => page.getByText(/已保存到云端/).last().waitFor({ state: "attached" });
  const open = async (format: "rich_text" | "presentation") => {
    const item = await content.create(owner, { kind: "document", format, title: "测试" });
    await page.goto(origin + "/#/r/" + item.id);
    await page.reload();
    await synced();
  };
  const help = async (label: string) => {
    await key("Control+/");
    const panel = page.locator(".office-shortcuts");
    await panel.getByText(label, { exact: true }).waitFor();
    await key("Escape");
    await panel.waitFor({ state: "hidden" });
  };

  await open("rich_text");
  const cdp = await context.newCDPSession(page);
  const compose = async (pinyin: string, text: string) => {
    for (let n = 1; n <= pinyin.length; n++)
      await cdp.send("Input.imeSetComposition", {
        text: pinyin.slice(0, n), selectionStart: n, selectionEnd: n,
      });
    await cdp.send("Input.insertText", { text });
  };
  const editor = page.locator(".sk-editable[data-slate-editor]").first();
  const body = editor.locator(":scope > .sk-block-paragraph").nth(1);
  const expectText = async (value: string) => {
    await page.waitForFunction(({ block, value }) =>
      block.textContent?.replaceAll("\uFEFF", "") === value,
      { block: await body.elementHandle(), value });
  };
  await body.click({ position: { x: 40, y: 12 } });
  await compose("shuru", "输入");
  await expectText("输入");
  await key("Control+z");
  await expectText("");
  await key("Control+y");
  await expectText("输入");
  await key("End");
  await compose("wenzi", "文字");
  await expectText("输入文字");
  await key("Control+s");
  await synced();
  await key("Control+z");
  await expectText("输入");
  await key("Control+Shift+z");
  await expectText("输入文字");
  await key("Control+z");
  await expectText("输入");
  await synced();
  await page.reload();
  await synced();
  await expectText("输入");
  await body.click({ position: { x: 40, y: 12 } });
  await key("Control+z");
  await expectText("输入");
  await key("Control+f");
  await page.locator(".document-find-panel input:focus").waitFor();
  assert.equal(await page.locator(".document-replace-row").count(), 0);
  await key("Control+h");
  await page.locator(".document-replace-row input").waitFor();
  await key("Escape");
  await key("Control+k");
  await page.locator(".toolbar-link-form input:focus").waitFor();
  await key("Escape");
  await page.locator(".sk-editable[data-slate-editor]:focus").waitFor();
  for (const [shortcut, align] of [["r", "right"], ["e", "center"], ["l", "left"]]) {
    await key("Control+" + shortcut);
    await page.waitForFunction(align => {
      const block = document.querySelectorAll(".sk-editable[data-slate-editor] > .sk-block-paragraph")[1];
      return block && getComputedStyle(block).textAlign === align;
    }, align);
  }
  await help("右对齐");
  console.log("Rich text IME, undo order, save, reload, replacement, links, alignment and help passed");

  await open("presentation");
  const stage = page.locator(".eppt-slide").first();
  const focus = () => stage.click({ position: { x: 40, y: 50 } });
  await focus();
  await key("Control+a");
  await key("Control+k");
  await page.locator(".eppt-link-popover input:focus").waitFor();
  await key("Escape");
  await focus();
  const slides = (count: number) =>
    page.waitForFunction(n => document.querySelectorAll(".eppt-thumb").length === n, count);
  await key("Control+m");
  await slides(2);
  await page.locator(".eppt-thumb").first().click();
  await key("Control+d");
  await slides(3);
  await key("Control+z");
  await slides(2);
  await key("Control+y");
  await slides(3);
  await key("Control+m");
  await slides(4);
  await help("新建幻灯片");
  console.log("Slides link, insert, duplicate, thumbnail history and help passed");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await app.close();
  await db.destroy();
}
