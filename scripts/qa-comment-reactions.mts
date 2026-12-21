import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { createEditor } from "slate";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";
import { restoreDocument } from "../packages/core/src/modules/collaboration/documents.js";
import { captureRichSelection } from "../apps/web/src/features/comments/rich-selection-anchor.js";

const output = resolve("artifacts/verification/comment-reactions");

await mkdir(output, { recursive: true });
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root: resolve(output, "storage") } },
});
const { createApp } = await import("../apps/server/src/app/create-app.js");
const { storageRuntime } =
  await import("../apps/server/src/adapters/storage.js");
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const owner = {
  ...(await createUser(
    db,
    {
      login: "lin",
      displayName: "林晓",
      password: "isolated-comment-check",
    },
    { bootstrap: true },
  )),
  admin: 1,
};
const content = createContent(db);
const origin = "http://127.0.0.1:39879";
const app = await createApp(db, {
  origin,
  storage: storageRuntime(),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
await app.listen({ host: "127.0.0.1", port: 0 });
const address = app.server.address();
assert(address && typeof address !== "string");
const web = await createServer({
  configFile: resolve("apps/web/vite.config.ts"),
  cacheDir: resolve(output, "vite-cache"),
  server: {
    host: "127.0.0.1",
    port: 39879,
    strictPort: true,
    hmr: false,
    proxy: { "/api": { target: `http://127.0.0.1:${address.port}`, ws: true } },
  },
});
await web.listen();
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({
  viewport: { width: 1600, height: 1000 },
});
const errors: string[] = [];

const page = await context.newPage();
page.setDefaultTimeout(25000);
page.on("pageerror", (error) => errors.push(error.message));
const writes: any[] = [];
page.on("websocket", (socket) =>
  socket.on("framesent", ({ payload }) => {
    try {
      const value = JSON.parse(String(payload));
      if (value.type === "update") writes.push(value);
    } catch {}
  }),
);
const body = (text: string) => ({
  version: 1 as const,
  blocks: [
    { type: "paragraph" as const, children: [{ type: "text" as const, text }] },
  ],
});
const state = (id: string) =>
  db
    .selectFrom("document_states")
    .select(["seq", "checkpoint"])
    .where("resource_id", "=", id)
    .executeTakeFirstOrThrow();
try {
  const other = await createUser(
    db,
    { login: "chen", displayName: "陈雨", password: "isolated-peer-password" },
    { actor: owner },
  );
  const peer = await browser.newPage({
    viewport: { width: 1420, height: 900 },
  });
  peer.on("pageerror", (e) => errors.push(e.message));
  const doc = await content.create(owner, {
    kind: "document",
    format: "rich_text",
    title: "产品周报",
    initialContent: {
      schemaVersion: 2,
      children: [
        {
          id: "p-1",
          type: "paragraph",
          children: [{ text: "新版搜索将在本周五上线。" }],
        },
      ],
    },
  });
  await content.permissions(owner, doc.id, {
    version: (await content.detail(owner, doc.id)).resource.version,
    visibility: "invited",
    accessMode: "custom",
    grants: [{ userId: other.id, role: "commenter" }],
  });
  const loaded = await restoreDocument(db, doc.id);
  const editor = createEditor();
  editor.children = loaded.runtime.getValue();
  const anchor = captureRichSelection(editor, loaded.runtime, {
    anchor: { path: [0, 0], offset: 0 },
    focus: { path: [0, 0], offset: 11 },
  });
  loaded.destroy();
  const root = await content.comment(
    owner,
    doc.id,
    body("上线时间确认了吗？"),
    null,
    JSON.stringify(anchor),
  );
  const before = await state(doc.id);
  for (const [p, login, password] of [
    [page, "lin", "isolated-comment-check"],
    [peer, "chen", "isolated-peer-password"],
  ] as const) {
    const res = await p.request.post(origin + "/api/v1/auth/login", {
      headers: { origin },
      data: { login, password },
    });
    assert.equal(res.status(), 200, await res.text());
    await p.goto(origin + "/#/r/" + doc.id);
    await p.locator(".sk-editable").waitFor();
    const toggle = p.getByRole("button", { name: "展开内容评论", exact: true });
    if (await toggle.isVisible()) await toggle.click();
    await p
      .locator("aside.content-comments [data-comment-id]")
      .first()
      .waitFor();
  }
  const thread = page.locator(`[data-thread-id="${root.id}"]`);
  const first = thread.locator(".comment-message").first();
  const choose = async (
    message: import("playwright-core").Locator,
    emoji: string,
    more = false,
  ) => {
    await message.hover();
    await message.getByRole("button", { name: "添加表情回应" }).click();
    const grid = page.locator(".comment-emoji-grid:visible");
    if (more) await grid.getByRole("button", { name: "更多表情" }).click();
    await grid.getByRole("button", { name: emoji, exact: true }).click();
    await message
      .locator('.comment-reactions button[aria-pressed="true"]')
      .filter({ hasText: emoji })
      .waitFor();
  };
  await page.route(
    `**/comments/${root.id}/reaction`,
    (route) =>
      route.fulfill({ status: 403, json: { message: "QA reaction denied" } }),
    { times: 1 },
  );
  await first.hover();
  await first.getByRole("button", { name: "添加表情回应" }).click();
  await page
    .locator(".comment-emoji-grid:visible")
    .getByRole("button", { name: "👍" })
    .click();
  await first.getByRole("alert").waitFor();
  assert.equal(await first.locator(".comment-reactions").count(), 0);
  await choose(first, "👍");
  assert.equal(await first.getByRole("alert").count(), 0);
  const peerPill = peer.locator(
    `[data-comment-id="${root.id}"] .comment-reactions button`,
  );
  await peerPill.waitFor();
  assert.equal(await peerPill.getAttribute("aria-pressed"), "false");
  await peerPill.click();
  const joined = first
    .locator(".comment-reactions button")
    .filter({ hasText: "陈雨" });
  await joined.waitFor();
  assert.match(await joined.innerText(), /2/);
  await joined.click();
  await first
    .locator('.comment-reactions button[aria-pressed="false"]')
    .waitFor();
  await first.hover();
  await first.getByRole("button", { name: "回复", exact: true }).click();
  const reply = thread.locator("textarea");
  await reply.fill("已确认");
  await reply.press("Shift+Enter");
  await reply.pressSequentially("16:00");
  assert.equal(await reply.inputValue(), "已确认\n16:00");
  await reply.press("Enter");
  const second = thread.locator(".comment-message").nth(1);
  await second.waitFor();
  await choose(second, "🎉", true);
  await second.hover();
  await second.getByRole("button", { name: "添加表情回应" }).click();
  await page.locator(".comment-emoji-grid:visible").waitFor();
  await delay(350);
  const quick = page.locator(".comment-emoji-grid:visible");
  const quickBounds = await quick.boundingBox();
  assert(quickBounds && quickBounds.width <= 210 && quickBounds.height <= 42);
  await page.screenshot({ path: resolve(output, "picker.png") });
  await page.keyboard.press("Escape");
  await page
    .locator(".comment-emoji-grid:visible")
    .waitFor({ state: "hidden" });
  const whole = page.locator(".discussion > .rich-comment-composer textarea");
  const insertEmoji = page.locator(
    ".discussion > .rich-comment-composer .emoji-picker",
  );
  await insertEmoji.locator("button").click();
  const insertPalette = insertEmoji.locator(".emoji-palette");
  const insertBounds = await insertPalette.boundingBox();
  assert(
    insertBounds && insertBounds.width <= 210 && insertBounds.height <= 235,
  );
  await insertPalette.getByRole("button", { name: "👍", exact: true }).click();
  assert.equal(await whole.inputValue(), "👍");
  await whole.fill("@chen");
  await page.getByRole("option", { name: /陈雨/ }).first().waitFor();
  await whole.press("Enter");
  assert.equal(await whole.inputValue(), "@chen ");
  await whole.fill("本周上线");
  await whole.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await whole.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
  await whole.dispatchEvent("keydown", { key: "Enter", repeat: true });
  await delay(300);
  assert.equal(await whole.inputValue(), "本周上线");
  assert.equal(await page.locator(".whole-comment").count(), 0);
  const path = `**/api/v1/resources/${doc.id}/comments`;
  await page.route(
    path,
    (route) => route.fulfill({ status: 409, json: { message: "QA failure" } }),
    { times: 1 },
  );
  await whole.press("Enter");
  await page.getByText("QA failure").first().waitFor();
  assert.equal(await whole.inputValue(), "本周上线");
  await whole.press("Enter");
  const posted = page.locator(".whole-comment").first();
  await posted.waitFor();
  await choose(posted, "✅");
  await posted.hover();
  await posted.getByRole("button", { name: "编辑评论" }).click();
  await posted.locator("textarea").fill("周五上线");
  await posted.locator("textarea").press("Enter");
  await posted.getByText("周五上线", { exact: true }).waitFor();
  await posted.hover();
  await posted.getByRole("button", { name: "回复", exact: true }).click();
  await posted.locator("textarea").fill("收到");
  await posted.locator("textarea").press("Enter");
  await choose(page.locator(".whole-comment.reply"), "👌");
  await page.reload();
  await page
    .locator(".whole-comment.reply .comment-reactions button")
    .waitFor();
  assert.equal(await page.locator(".whole-comment").count(), 2);
  await page.setViewportSize({ width: 390, height: 844 });
  // The narrow drawer overlays the lower part of the page until explicitly closed.
  const drawer = page.locator(".document-comments-drawer");
  await drawer.waitFor();
  await second.hover();
  await second.getByRole("button", { name: "添加表情回应" }).click();
  await page.locator(".comment-emoji-grid:visible").waitFor();
  await delay(350);
  await page.screenshot({ path: resolve(output, "narrow-thread.png") });
  await page.keyboard.press("Escape");
  await drawer.getByRole("button", { name: "收起内容评论" }).click();
  const narrow = page.locator(".whole-comment.reply");
  await narrow.hover();
  await narrow.getByRole("button", { name: "添加表情回应" }).click();
  const palette = page.locator(".comment-emoji-grid:visible");
  await palette.getByRole("button", { name: "更多表情" }).click();
  await delay(350);
  const bounds = await palette.boundingBox();
  assert.equal(await palette.getByRole("button").count(), 30);
  assert(bounds && bounds.width <= 230 && bounds.height <= 135);
  console.log({ quickBounds, expandedBounds: bounds, insertBounds });
  assert(
    bounds &&
      bounds.x >= 0 &&
      bounds.x + bounds.width <= 390 &&
      bounds.y >= 0 &&
      bounds.y + bounds.height <= 844,
  );
  await page.screenshot({ path: resolve(output, "narrow.png") });
  await palette.getByRole("button", { name: "👌", exact: true }).click();
  await narrow.locator(".comment-reactions").waitFor({ state: "detached" });
  await choose(narrow, "👌");
  await whole.fill("检查发送按钮");
  const send = page.locator(
    ".discussion > .rich-comment-composer .send-comment",
  );
  await page.locator(".main-scroll").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await delay(350);
  const sendBox = await send.boundingBox();
  const assistant = await page.locator(".ai-document-trigger").boundingBox();
  assert(sendBox && assistant && sendBox.y + sendBox.height < assistant.y);
  await send.click({ trial: true, timeout: 3000 });
  await page.screenshot({ path: resolve(output, "narrow-send.png") });
  const stored = (await content.detail(owner, doc.id)).comments;
  assert.equal(stored.length, 4);
  assert(stored.every((c) => c.reactions.length === 1));
  assert.equal(
    stored.find((c) => c.parent_id === root.id)?.body,
    "已确认\n16:00",
  );
  assert.deepEqual(await state(doc.id), before);
  assert.equal(writes.length, 0);
  assert.deepEqual(errors, []);
  console.log(
    "PASS keyboard, reactions, peer updates, independent replies and reload",
  );
} catch (e) {
  await page.screenshot({ path: resolve(output, "failure.png") });
  await writeFile(resolve(output, "errors.json"), JSON.stringify(errors));
  throw e;
} finally {
  await browser.close();
  await web.close();
  await app.close();
  await db.destroy();
}
