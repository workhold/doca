// Run after pnpm build. Chromium and the API only see a disposable SQLite site.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import {
  TEMPLATE_FORMATS,
  blankTemplateContent,
} from "../packages/core/src/modules/templates/content.js";

const dir = resolve("artifacts/verification/template-authoring");
await mkdir(dir, { recursive: true });
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root: resolve(dir, "files") } },
});
const { createApp } = await import("../apps/server/src/app/create-app.js");
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const credentials = {
  login: "authorqa",
  password: randomBytes(24).toString("hex"),
};
await createUser(
  db,
  { ...credentials, displayName: "Author QA" },
  { bootstrap: true },
);
const port = Number(process.env.DOCA_QA_PORT ?? 39843);
const origin = "http://127.0.0.1:" + port;
const app = await createApp(db, {
  origin,
  pluginDirectory: resolve(dir, "plugins"),
  webhookDispatch: false,
  staticDirectory: resolve("apps/web/dist"),
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await app.listen({ host: "127.0.0.1", port });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  async function post(path: string, data: unknown) {
    const response = await context.request.post(origin + "/api/v1/" + path, {
      headers: { origin },
      data,
    });
    assert.equal(response.status(), 200);
    return response.json();
  }
  await post("auth/login", credentials);
  for (const format of TEMPLATE_FORMATS) {
    await post("template-library/save", {
      scope: "system",
      template: {
        format,
        title: format,
        category: "",
        summary: "",
        content: blankTemplateContent(format),
      },
    });
  }
  const note = {
    format: "markdown",
    title: "成员提交的项目复盘",
    category: "项目",
    summary: "",
    content: "# 复盘",
  };
  const submission = await post("template-library/save", {
    scope: "personal",
    template: note,
  });
  await post("template-library/action", {
    ref: { id: submission.id, revision: 1 },
    action: "submit",
  });
  // A full page of imports must not hide older site drafts.
  await post("template-library/import?locale=zh", {
    version: 2,
    templates: Array.from({ length: 13 }, (_, i) => ({
      ...note,
      title: "导入模板 " + i,
      id: randomUUID(),
      edition: 1,
    })),
  });
  await page.goto(origin + "/#/admin?tab=templates");
  const rows = page.locator(".tl-rows article");
  const tabs = page.locator(".tl-switch");
  const tab = (name: string) => tabs.getByText(name, { exact: true }).click();
  await rows.first().waitFor();
  assert.equal(await rows.count(), TEMPLATE_FORMATS.length);
  await tab("模板审核");
  await rows.getByText("待审核").waitFor();
  await rows.locator(".tl-open").click();
  await page.locator(".tl-dialog footer").getByText("通过并发布").click();
  await rows.getByText("已通过").waitFor();
  await tab("站点模板");
  await rows.filter({ hasText: note.title }).getByText("已发布").waitFor();
  await tab("模板库");
  await rows.first().waitFor();
  assert.equal(await rows.count(), 12);
  const controls = await page
    .locator(".tl-update-actions > button, .tl-language select")
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const { y, height } = node.getBoundingClientRect();
        return [y, height];
      }),
    );
  assert.ok(controls.length >= 3);
  for (const rect of controls) assert.deepEqual(rect, controls[0]);
  await page.locator(".tl-pager button").last().click();
  await page.locator(".tl-pager button").last().waitFor({ state: "visible" });
  await page.waitForFunction(
    () => document.querySelectorAll(".tl-rows article").length === 1,
  );
  const copied = await rows.locator("strong").innerText();
  await rows.getByRole("button", { name: "复制", exact: true }).click();
  await tabs
    .locator("[aria-pressed=true]")
    .filter({ hasText: "站点模板" })
    .waitFor();
  await rows.filter({ hasText: copied }).getByText("草稿").waitFor();
  console.log(
    "Verified approval, site drafts, aligned library controls, pagination and copy",
  );
  const dialog = page.locator(".tl-author");
  const edit = (name: string) =>
    page
      .locator(".tl-rows article")
      .filter({ has: page.getByText(name, { exact: true }) })
      .getByText("编辑", { exact: true })
      .click();
  const cancel = () =>
    dialog.locator("footer").getByText("取消", { exact: true }).click();
  async function save() {
    const saved = page.waitForResponse((r) =>
      r.url().endsWith("/template-library/save"),
    );
    await dialog.locator("footer").getByText("保存", { exact: true }).click();
    const response = await saved;
    assert.equal(response.status(), 200, await response.text());
    await dialog.waitFor({ state: "detached" });
    return response.request().postDataJSON().template.content;
  }
  const toolbar = {
    markdown: "H1",
    rich_text: "默认字体",
    spreadsheet: "格式刷",
    canvas: "更多模板",
    presentation: "新建幻灯片",
  };
  for (const format of TEMPLATE_FORMATS) {
    await edit(format);
    const control = dialog
      .locator(".tl-surface")
      .getByText(toolbar[format], { exact: false })
      .first();
    await control.waitFor();
    await page.screenshot({ path: resolve(dir, format + ".png") });
    await save();
    await edit(format);
    await control.waitFor();
    await cancel();
    console.log("Reopened", format);
  }
  for (const name of ["文档", "Markdown"]) {
    await page
      .locator(".tl-bar")
      .getByText("新建模板", { exact: true })
      .click();
    await page.locator(".tl-choices").getByText(name, { exact: true }).click();
    const title = "QA " + name;
    await dialog.locator(".tl-meta input").first().fill(title);
    const input = dialog.locator('[contenteditable="true"]').first();
    await input.click();
    const sample = "EditorTest";
    await page.keyboard.type(sample);
    await input.getByText(sample, { exact: false }).first().waitFor();
    await page.waitForTimeout(250);
    for (const _ of sample) await page.keyboard.press("Shift+ArrowLeft");
    await page.waitForFunction(
      (text) => window.getSelection()?.toString() === text,
      sample,
      { timeout: 3000 },
    );
    // The native selectionchange notification precedes the editor's selected-range update.
    await page.waitForTimeout(350);
    if (name === "文档")
      await dialog
        .getByRole("toolbar")
        .getByRole("button", { name: /加粗/ })
        .first()
        .click({ delay: 100 });
    else
      await dialog
        .locator(".markdown-toolbar")
        .getByText("B", { exact: true })
        .click();
    const content = await save();

    if (name === "文档") assert.equal(content[0].children[0].bold, true);
    else assert.equal(content, "**EditorTest**");
    await edit(title);
    await input.getByText(sample, { exact: false }).first().waitFor();
    await cancel();
    await page.getByText("全部类型", { exact: true }).first().click();
    console.log("Saved bold text", name);
  }
  await page.setViewportSize({ width: 720, height: 820 });
  await edit("markdown");
  await dialog.locator(".markdown-toolbar").waitFor();
  await page.screenshot({ path: resolve(dir, "narrow.png") });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await app.close();
  await db.destroy();
}
