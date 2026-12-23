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
  deviceScaleFactor: 2,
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
  const readers = await Promise.all(
    ["周宁", "何希"].map((displayName, i) =>
      createUser(
        db,
        {
          login: `reader${i}`,
          displayName,
          password: "isolated-reader-password",
        },
        { actor: owner },
      ),
    ),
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
    grants: [other, ...readers].map(({ id }) => ({
      userId: id,
      role: "commenter" as const,
    })),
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
  const reference = await content.create(owner, {
    kind: "document",
    format: "rich_text",
    title: "搜索上线验收清单",
  });
  const longReference = await content.create(owner, {
    kind: "document",
    format: "rich_text",
    title: "新版搜索项目上线前准备工作、灰度发布计划与上线后注意事项汇总",
  });
  const url = `${origin}/#/r/${reference.id}?mode=read`;
  const referencePath = `/api/v1/resources/${reference.id}`;
  const visits: string[] = [];
  const lookups: string[] = [];
  for (const client of [page, peer]) {
    client.on("request", (request) => {
      if (new URL(request.url()).pathname === referencePath + "/visit")
        visits.push(request.url());
      if (client === page && new URL(request.url()).pathname === referencePath)
        lookups.push(request.url());
    });
  }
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
  assert.equal(
    await first.getByRole("button", { name: "解决评论" }).count(),
    0,
  );
  assert.equal(
    await thread.locator(".comment-thread-heading .comment-resolve").count(),
    1,
  );
  assert.equal(
    await peer.locator(".comment-thread-heading .comment-resolve").count(),
    0,
  );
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
  assert.equal(await first.locator(".comment-reactions button").count(), 1);
  assert.equal(await joined.locator(".reaction-emoji").innerText(), "👍");
  assert.equal(
    await joined.locator(".reaction-names").innerText(),
    "林晓、陈雨",
  );
  assert.match((await joined.getAttribute("aria-label"))!, /2/);
  await thread.screenshot({ path: resolve(output, "joined.png") });
  await joined.click();
  await first
    .locator('.comment-reactions button[aria-pressed="false"]')
    .waitFor();
  await first.hover();
  await first.getByRole("button", { name: "回复", exact: true }).click();
  const reply = thread.locator("textarea");
  await reply.fill("@chen");
  await page.getByRole("option", { name: /陈雨/ }).first().waitFor();
  await reply.press("Enter");
  await page.keyboard.insertText("已确认");
  await reply.press("Shift+Enter");
  await page.keyboard.insertText(`16:00，请看${url}。`);
  const draft = `@chen 已确认\n16:00，请看${url}。`;
  assert.equal(await reply.inputValue(), draft);
  await reply.press("Enter");
  const second = thread.locator(".comment-message").nth(1);
  await second.waitFor();
  const link = second.locator(".document-inline-reference a");
  await link.getByText(reference.title).waitFor();
  assert.equal(
    await link.getAttribute("href"),
    `#/r/${reference.id}?mode=read`,
  );
  assert.equal(await link.getAttribute("target"), "_blank");
  assert.equal(await link.locator("svg").count(), 1);
  assert.equal(await second.locator(".comment-mention").count(), 1);
  assert.equal(lookups.length, 1);
  const peerLink = peer.locator(
    `[data-thread-id="${root.id}"] .document-inline-reference a`,
  );
  await peerLink.getByText("文档", { exact: true }).waitFor();
  assert.equal((await peer.request.get(origin + referencePath)).status(), 404);
  await second.hover();
  await second.getByRole("button", { name: "编辑评论" }).click();
  assert.equal(await thread.locator("textarea").first().inputValue(), draft);
  await thread.locator("textarea").first().press("Enter");
  await link.getByText(reference.title).waitFor();
  await choose(second, "🎉", true);
  await first.locator(".comment-reactions button").click();
  await joined.locator(".reaction-names").filter({ hasText: "林晓" }).waitFor();
  await page.mouse.move(10, 10);
  await page
    .locator(".comment-emoji-grid:visible")
    .waitFor({ state: "hidden" });
  await delay(250);
  await thread.screenshot({ path: resolve(output, "references.png") });
  const opened = context.waitForEvent("page");
  await link.click();
  const target = await opened;
  await target.waitForURL(url);
  await target.locator(".sk-editable").waitFor();
  await target.close();
  assert.equal(await peerLink.innerText(), "文档");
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
  const longUrl = `${origin}/#/r/${longReference.id}`;
  await posted.locator("textarea").fill(`收到（${longUrl}），${longUrl}。`);
  await posted.locator("textarea").press("Enter");
  await choose(page.locator(".whole-comment.reply"), "👌");
  const wholeLinks = page.locator(
    ".whole-comment.reply .document-inline-reference a",
  );
  await wholeLinks.nth(1).scrollIntoViewIfNeeded();
  await wholeLinks.nth(1).getByText(longReference.title).waitFor();
  assert.equal(await wholeLinks.count(), 2);
  for (const reader of readers)
    await content.commentReaction(reader, doc.id, root.id, "👍", true);
  // Seed a tied timestamp and repeated names across page boundaries.
  const stamp = new Date(Date.now() + 1000).toISOString();
  const crowd = Array.from({ length: 38 }, (_, i) => ({
    id: `20000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    login: "crowd-" + i,
    public_id: "crowd-" + i,
    display_name:
      i === 0
        ? "周宁"
        : i === 37
          ? "搜索与推荐业务团队用户体验设计组"
          : "测试成员 " + i,
    admin: 0,
    status: "active",
    password_hash: "",
    created_at: stamp,
  }));
  await db.insertInto("users").values(crowd).execute();
  await db
    .insertInto("comment_reactions")
    .values(
      crowd.map((member) => ({
        comment_id: root.id,
        user_id: member.id,
        emoji: "👍",
        created_at: stamp,
      })),
    )
    .execute();
  for (const emoji of ["👌", "🎉", "❤️", "👀"])
    await content.commentReaction(other, doc.id, root.id, emoji, true);
  await db
    .insertInto("comment_reactions")
    .values(
      crowd
        .slice(-3)
        .reverse()
        .map((member, i) => ({
          comment_id: root.id,
          user_id: member.id,
          emoji: "👀",
          created_at: new Date(Date.now() + 2000 + i).toISOString(),
        })),
    )
    .execute();
  const peopleRequests: string[] = [];
  const reactionWrites: string[] = [];
  const crowdProfiles: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes(`/comments/${root.id}/reaction-participants?`))
      peopleRequests.push(request.url());
    if (request.url().endsWith(`/comments/${root.id}/reaction`))
      reactionWrites.push(request.url());
    if (
      request.url().includes("/users/20000000-") &&
      request.url().endsWith("/profile")
    )
      crowdProfiles.push(request.url());
  });
  await page.reload();
  await page
    .locator(".whole-comment.reply .comment-reactions button")
    .waitFor();
  assert.equal(await page.locator(".whole-comment").count(), 2);
  await page.setViewportSize({ width: 390, height: 844 });
  // The narrow drawer overlays the lower part of the page until explicitly closed.
  const drawer = page.locator(".document-comments-drawer");
  await drawer.waitFor();
  await link.getByText(reference.title).waitFor();
  assert(
    await link.evaluate(
      (a) =>
        a.getBoundingClientRect().right <=
        a.closest(".rich-comment-body")!.getBoundingClientRect().right + 1,
    ),
  );
  const buttons = first.locator(".comment-reactions button");
  assert.equal(await buttons.count(), 5);
  const likes = buttons.filter({ hasText: "👍" });
  assert.equal(await likes.locator(".reaction-more").innerText(), "+39");
  assert.match((await likes.getAttribute("aria-label"))!, /42/);
  const longGroup = buttons.filter({ hasText: "👀" });
  assert.equal(await longGroup.locator(".reaction-more").innerText(), "+1");
  assert(
    await longGroup.evaluate((button) => {
      const names = button.querySelector(".reaction-names")!;
      const more = button.querySelector(".reaction-more")!;
      return (
        names.scrollWidth > names.clientWidth &&
        more.getBoundingClientRect().right <=
          button.getBoundingClientRect().right
      );
    }),
  );
  const rows = await buttons.evaluateAll((items) =>
    items.map((button) => {
      const rect = button.getBoundingClientRect();
      return {
        y: rect.y,
        right: rect.right,
        limit: button.closest(".comment-reactions")!.getBoundingClientRect()
          .right,
      };
    }),
  );
  assert(new Set(rows.map((item) => item.y)).size > 1);
  assert(rows.every((item) => item.right <= item.limit + 1));
  await thread.screenshot({ path: resolve(output, "narrow-references.png") });
  assert.equal(peopleRequests.length, 0);
  await likes.locator(".reaction-names").hover();
  const list = page.locator(".reaction-people:visible ul");
  await list
    .locator("li")
    .nth(19)
    .waitFor({ state: "attached", timeout: 4500 });
  assert.equal(await list.locator("li").count(), 20);
  assert.equal(
    await page.locator(".reaction-people:visible strong").innerText(),
    "👍 共 42 人回应",
  );
  await list.hover();
  await delay(300);
  await page.screenshot({ path: resolve(output, "reaction-people.png") });
  for (const size of [40, 42]) {
    await list.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await list
      .locator("li")
      .nth(size - 1)
      .waitFor({ state: "attached" });
    assert.equal(await list.locator("li").count(), size);
  }
  const people = await list.locator("li").allTextContents();
  assert.deepEqual(
    people.slice(4),
    crowd.map((member) => member.display_name),
  );
  assert.equal(peopleRequests.length, 3);
  assert(await list.evaluate((el) => el.scrollWidth <= el.clientWidth));
  assert.equal(crowdProfiles.length, 0);
  const sameName = list.getByRole("button", { name: "周宁", exact: true });
  assert.equal(await sameName.count(), 2);
  const card = page.locator(".user-profile-card:visible");
  await list.evaluate((element) => {
    element.scrollTop = 0;
  });
  await sameName.first().click();
  await card.getByText("@reader0", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await card.waitFor({ state: "hidden" });
  await sameName.last().click();
  await card.getByText("@crowd-0", { exact: true }).waitFor();
  await card.hover();
  await delay(350);
  assert.equal(await card.locator("strong").innerText(), "周宁");
  assert.equal(crowdProfiles.length, 1);
  await page.screenshot({ path: resolve(output, "reaction-user-card.png") });
  await card.locator(".user-card-close").click();
  await card.waitFor({ state: "hidden" });
  assert.deepEqual(reactionWrites, []);
  await page.mouse.move(2, 2);
  await list.waitFor({ state: "hidden" });
  await second.hover();
  await second.getByRole("button", { name: "添加表情回应" }).click();
  await page.locator(".comment-emoji-grid:visible").waitFor();
  await delay(350);
  await page.screenshot({ path: resolve(output, "narrow-thread.png") });
  await page.keyboard.press("Escape");
  await drawer.getByRole("button", { name: "收起内容评论" }).click();
  const narrow = page.locator(".whole-comment.reply");
  await wholeLinks.first().scrollIntoViewIfNeeded();
  await wholeLinks.first().getByText(longReference.title).waitFor();
  assert(
    await wholeLinks.first().evaluate((a) => {
      const label = a.querySelector("span")!;
      return (
        label.scrollWidth > label.clientWidth &&
        a.getBoundingClientRect().right <=
          a.closest(".rich-comment-body")!.getBoundingClientRect().right + 1
      );
    }),
  );
  await narrow.screenshot({ path: resolve(output, "long-titles.png") });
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
  assert(
    stored.every((c) => c.reactions.length === (c.id === root.id ? 5 : 1)),
  );
  assert.equal(
    stored.find((c) => c.parent_id === root.id)?.body,
    draft.replace("@chen", "@陈雨"),
  );
  await content.permissions(owner, doc.id, {
    version: (await content.detail(owner, doc.id)).resource.version,
    visibility: "invited",
    accessMode: "custom",
    grants: [{ userId: other.id, role: "reader" }],
  });
  await peer.reload();
  const readOnly = peerPill.filter({ hasText: "👍" });
  await readOnly.waitFor();
  assert.equal(await readOnly.getAttribute("aria-disabled"), "true");
  // Simulate a server without the new route. Only the participant list may fail.
  await peer.route(
    `**/comments/${root.id}/reaction-participants?*`,
    (route) => route.fulfill({ status: 404, json: { message: "Not Found" } }),
    { times: 1 },
  );
  await readOnly.focus();
  const retry = peer
    .locator(".reaction-people:visible")
    .getByRole("button", { name: "重试" });
  await retry.waitFor();
  assert(
    await peer
      .getByText("上线时间确认了吗？", { exact: true })
      .first()
      .isVisible(),
  );
  assert(await peer.locator(".sk-editable").isVisible());
  assert(await readOnly.isVisible());
  await retry.click();
  const readList = peer.locator(".reaction-people:visible ul");
  await readList.locator("li").nth(19).waitFor({ state: "attached" });
  await readOnly.focus();
  await readOnly.press("ArrowDown");
  await delay(300);
  assert(await readList.isVisible());
  assert((await readList.evaluate((el) => el.scrollTop)) > 0);
  assert.equal(await readOnly.getAttribute("aria-expanded"), "true");
  await readOnly.press("Tab");
  assert.equal(
    await readList.locator("button:focus").innerText({ timeout: 1200 }),
    "陈雨",
  );
  await peer.keyboard.press("Enter");
  const readCard = peer.locator(".user-profile-card:visible");
  await readCard.getByText("@chen", { exact: true }).waitFor({ timeout: 4500 });
  await peer.keyboard.press("Escape");
  await readCard.waitFor({ state: "hidden" });
  await peer.keyboard.press("Escape");
  await readList.waitFor({ state: "hidden" });
  assert.deepEqual(visits, []);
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
