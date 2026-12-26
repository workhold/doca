// After pnpm build, run pnpm exec tsx scripts/qa-mcp-review.mts.
// The test starts its own temporary Doca site and uses only generated accounts.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { chromium, webkit } from "playwright-core";
import { mobileEditorScript, phoneBetasScript } from "../apps/mobile/src/mobile-editor-css.js";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";
import { reviewToolIds } from "../packages/core/src/shared/mcp-review.js";

const apple = process.env.DOCA_PHONE_BROWSER === "webkit";
const out = resolve("artifacts/verification/mcp-review", apple ? "webkit" : "chrome");
await mkdir(out, { recursive: true });
const root = await mkdtemp(join(out, "store-"));
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root } },
});
const { createApp } = await import("../apps/server/src/app/create-app.js");
const { storageRuntime } = await import("../apps/server/src/adapters/storage.js");
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const port = apple ? 39483 : 39482,
  origin = "http://127.0.0.1:" + port;
const app = await createApp(db, {
  origin,
  staticDirectory: resolve("apps/web/dist"),
  storage: storageRuntime(),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const browser = apple ? await webkit.launch() : await chromium.launch({ channel: "chrome" });
const client = new Client({ name: "review-acceptance", version: "1.0" });
try {
  await app.listen({ host: "127.0.0.1", port });
  const account = { login: "reviewqa", password: randomBytes(12).toString("hex") };
  const owner = {
    ...(await createUser(db, { ...account, displayName: "方宁" }, { bootstrap: true })),
    admin: 1,
  };
  const peer = {
    ...(await createUser(
      db,
      { login: "colleague", displayName: "林晓", password: randomUUID() },
      { actor: owner },
    )),
    admin: 0,
  };
  const content = createContent(db);
  const title = "移动端发布评审";
  const { id: resourceId } = await content.create(owner, {
    kind: "document",
    format: "rich_text",
    title,
    initialContent: {
      schemaVersion: 2,
      children: [
        { id: "heading", type: "paragraph", title: "h1", children: [{ text: title }] },
        {
          id: "paragraph",
          type: "paragraph",
          children: [{ text: "本次发布包含文档评审和评论通知。请核对各端验收结果。" }],
        },
      ],
    },
  });
  await content.permissions(owner, resourceId, {
    version: (await content.detail(owner, resourceId)).resource.version,
    visibility: "invited",
    accessMode: "custom",
    grants: [{ userId: peer.id, role: "commenter" }],
  });
  const question = "手机端可以查看讨论吗？";
  const topic = await content.comment(
    peer,
    resourceId,
    {
      version: 1,
      blocks: [{ type: "paragraph", children: [{ type: "text", text: question }] }],
    },
    null,
  );
  const desktop = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1380, height: 900 },
  });
  const api = async (method: string, path: string, data: object) => {
    const r = await desktop.request.fetch(origin + "/api/v1" + path, {
      method,
      headers: { origin },
      data,
    });
    assert.equal(r.status(), 200, "HTTP " + method + " " + path);
    return r.json();
  };
  await api("POST", "/auth/login", account);
  await api("PUT", "/me/mcp", { enabled: true, revision: 0 });
  const { token } = await api("POST", "/me/mcp-services", {
    name: "Review test",
    enabled: true,
    grantMode: "selected",
    toolIds: [...reviewToolIds, "document_read"],
    skillIds: [],
    expiresAt: null,
  });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(origin + "/api/v1/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    assert(!result.isError, JSON.stringify(result.content));
    return result.structuredContent!.result as any;
  };
  assert.equal((await client.listTools()).tools.length, 6);
  const { contextId, tools } = await rpc("doca_tools", {
    purpose: "Review the mobile release discussion",
  });
  assert.equal(tools.length, 11);
  const call = (tool: string, input: Record<string, unknown>) =>
    rpc("doca_call", { contextId, tool, input, requestId: randomUUID() });
  const notices = await call("notification_list", { unreadOnly: true });
  const notification = notices.items.find((n: any) => n.commentId === topic.id);
  assert(notification && !notification.read);
  const target = { resourceId, commentId: topic.id };
  const thread = await call("comment_thread", target);
  assert.equal(thread.root.text, question);
  const doc = await call("document_read", { resourceId, view: "content" });
  assert(JSON.stringify(doc).includes("请核对各端验收结果"));
  const errors: string[] = [];
  const open = async (kind: "desktop" | "phone" | "embedded") => {
    const mobile = kind !== "desktop";
    const ctx = mobile
      ? await browser.newContext({
          locale: "zh-CN",
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
          storageState: await desktop.storageState(),
          serviceWorkers: "block",
        })
      : desktop;
    const page = await ctx.newPage();
    page.setDefaultTimeout(14000);
    page.on("pageerror", (e) => errors.push(e.message));
    if (kind === "embedded") {
      await page.addInitScript({
        content: mobileEditorScript + phoneBetasScript({ editor: true, ai: false }),
      });
      await page.goto(origin + "/#/m/r/" + resourceId);
    } else {
      await page.goto(origin + "/" + notification.href);
    }
    await page.locator(".sk-editable").first().waitFor();
    const panel = page.locator(".discussion");
    await panel.getByText(question, { exact: true }).first().waitFor();
    console.log(kind, "opened the original discussion");
    return { page, panel, kind };
  };
  const views = [];
  for (const kind of ["desktop", "phone", "embedded"] as const) views.push(await open(kind));
  const replyText = "可以，手机端和桌面端能看到同一条回复。";
  const rootId = topic.id;
  const reply = await call("comment_reply", {
    resourceId,
    rootId,
    threadStamp: thread.threadStamp,
    text: replyText,
  });
  const changed = await call("comment_thread", { resourceId, commentId: reply.commentId });
  assert.equal(changed.replies.length, 1);
  assert.equal(changed.target.text, replyText);
  for (const { page, panel, kind } of views) {
    await panel.getByText(replyText, { exact: true }).first().waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.screenshot({ path: join(out, kind + ".png") });
    console.log(kind, "received MCP reply without reload");
  }
  const transition = (t: any) => ({
    resourceId,
    rootId,
    version: t.root.version,
    threadStamp: t.threadStamp,
  });
  await call("comment_resolve", transition(changed));
  const closed = await call("comment_thread", target);
  assert(closed.root.resolved);
  for (const { page } of views)
    await page
      .locator("#comment-" + rootId + " button[aria-label=回复]")
      .waitFor({ state: "detached" });
  await call("comment_reopen", transition(closed));
  for (const { page } of views)
    await page
      .locator("#comment-" + rootId + " button[aria-label=回复]")
      .waitFor({ state: "attached" });
  const read = { notificationId: notification.notificationId };
  await call("notification_mark_read", read);
  assert.equal((await call("notification_list", read)).items[0].read, true);
  assert.equal((await content.commentPage(owner, resourceId)).items.length, 2);
  assert.deepEqual(errors, []);
  console.log(
    "Real SDK and open views verified, including resolve, reopen and readback",
    browser.version(),
  );
  await rpc("doca_context_close", { contextId });
} finally {
  await client.close();
  await browser.close();
  await app.close();
  await db.destroy();
  await rm(root, { recursive: true, force: true });
}
