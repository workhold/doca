import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";
import { restoreDocument } from "../packages/core/src/modules/collaboration/documents.js";
import { resolveRichAnchor } from "../packages/core/src/modules/documents/codecs/rich-anchor.js";

const output = resolve("artifacts/verification/rich-text-folding-code-comments");
const port = Number(process.env.DOCA_RICH_TEXT_QA_PORT || "39841");
const origin = `http://127.0.0.1:${port}`;
const password = "isolated-rich-text-qa-password";
const code = "const sample = 3;\n    const 名 = '🙂';\n    console.log(名);\nexport {};";
const quote = "const 名 = '🙂';\n    console.log(名)";
const findText = "Find this folded paragraph";
await mkdir(output, { recursive: true });
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1, stores: { local: { provider: "local", root: resolve(output, "storage") } },
});
const { createApp } = await import("../apps/server/src/app/create-app.js");
const { storageRuntime } = await import("../apps/server/src/adapters/storage.js");
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const app = await createApp(db, {
  origin,
  staticDirectory: resolve("apps/web/dist"),
  storage: storageRuntime(),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors: string[] = [];
const results: string[] = [];
const updates = new Map<Page, number>();
const block = (page: Page, id: string) => page.locator(`.sk-editable [data-block-id="${id}"]`);
const toggle = (page: Page, id: string) => block(page, id).locator(".sk-section-toggle");
const codeInput = (page: Page) => block(page, "qa-code").locator(".sk-code-editor");
const commentButton = (page: Page) => page.locator(".code-comment-floating").getByRole("button");
const mark = (page: Page) => page.locator(".comment-range-mark").first();
const paragraph = (id: string, text: string, title?: string) => ({
  id, type: "paragraph", ...(title ? { title } : {}), children: [{ text }],
});
const commentBody = (text: string) => ({
  version: 1, blocks: [{ type: "paragraph", children: [{ type: "text", text }] }],
});
const state = (id: string) => db.selectFrom("document_states")
  .select(["seq", "checkpoint"]).where("resource_id", "=", id).executeTakeFirstOrThrow();

async function until(check: () => Promise<boolean>, label: string) {
  for (let retry = 0; retry < 200; retry++) {
    if (await check()) return;
    await delay(75);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function login(context: BrowserContext, login: string) {
  const response = await context.request.post(origin + "/api/v1/auth/login", {
    headers: { origin },
    data: { login, password },
  });
  assert.equal(response.status(), 200, await response.text());
}

async function open(context: BrowserContext, documentId: string) {
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  updates.set(page, 0);
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  page.on("websocket", (socket) => socket.on("framesent", ({ payload }) => {
    try {
      if (JSON.parse(String(payload)).type === "update") updates.set(page, updates.get(page)! + 1);
    } catch {}
  }));
  await page.goto(origin + "/#/r/" + documentId);
  await toggle(page, "qa-heading").waitFor();
  return page;
}

async function selectCode(page: Page) {
  const input = codeInput(page);
  await input.scrollIntoViewIfNeeded();
  await input.focus();
  await input.evaluate((element: HTMLTextAreaElement, selected) => {
    const start = element.value.indexOf(selected);
    if (start < 0) throw new Error("Code fixture is missing the selected text");
    element.setSelectionRange(start, start + selected.length, "backward");
  }, quote);
}

async function submit(page: Page, message: string) {
  const comments = page.locator("aside.content-comments");
  const composer = comments.getByRole("textbox", { name: "评论内容", exact: true });
  await composer.fill(message);
  await comments.getByRole("button", { name: "发送评论", exact: true }).click();
  await comments.getByText(message, { exact: true }).waitFor();
}

try {
  await app.listen({ host: "127.0.0.1", port });
  const owner = {
    ...await createUser(db, { login: "fold-owner", displayName: "Fold owner", password }, { bootstrap: true }),
    admin: 1,
  };
  const commenter = await createUser(db, { login: "fold-commenter", displayName: "Fold commenter", password }, { actor: owner });
  const reader = await createUser(db, { login: "fold-reader", displayName: "Fold reader", password }, { actor: owner });
  const content = createContent(db);
  const doc = await content.create(owner, {
    kind: "document",
    format: "rich_text",
    title: "Rich text sections QA",
    initialContent: {
      schemaVersion: 2,
      children: [
        paragraph("qa-title", "Rich text sections QA", "h1"),
        paragraph("qa-intro", "Text before the first section"),
        paragraph("qa-heading", "Parent section", "h2"),
        paragraph("qa-body", findText),
        paragraph("qa-nested", "Nested section", "h3"),
        { id: "qa-code", type: "code-block", code, language: "typescript", children: [{ text: "" }] },
        paragraph("qa-sibling", "Sibling section", "h2"),
        paragraph("qa-other-body", "Visible sibling text"),
        paragraph("qa-last", "Last empty section", "h1"),
      ],
    },
  });
  await content.permissions(owner, doc.id, {
    version: doc.version,
    accessMode: "custom",
    visibility: "invited",
    grants: [{ userId: commenter.id, role: "commenter" }, { userId: reader.id, role: "reader" }],
  });

  const desktop = { locale: "zh-CN", viewport: { width: 1600, height: 1000 } };
  const ownerContext = await browser.newContext(desktop);
  const commenterContext = await browser.newContext(desktop);
  const readerContext = await browser.newContext({
    locale: "zh-CN", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  await Promise.all([
    login(ownerContext, "fold-owner"),
    login(commenterContext, "fold-commenter"),
    login(readerContext, "fold-reader"),
  ]);
  const [first, peer, readonly, touch] = await Promise.all([
    open(ownerContext, doc.id), open(ownerContext, doc.id),
    open(commenterContext, doc.id), open(readerContext, doc.id),
  ]);
  const baseline = await state(doc.id);
  const idleSince = Date.now();

  assert.equal(await toggle(first, "qa-title").count(), 0);
  assert.equal(await toggle(first, "qa-last").count(), 0);
  await toggle(first, "qa-nested").focus();
  await first.keyboard.press("Enter");
  await codeInput(first).waitFor({ state: "hidden" });
  await toggle(first, "qa-heading").click();
  await block(first, "qa-nested").waitFor({ state: "hidden" });
  assert(await block(first, "qa-intro").isVisible());
  assert(await block(first, "qa-sibling").isVisible());
  assert(await codeInput(peer).isVisible());
  await toggle(first, "qa-heading").click();
  await block(first, "qa-nested").waitFor();
  assert.equal(await toggle(first, "qa-nested").getAttribute("aria-expanded"), "false");
  await toggle(first, "qa-heading").click();
  await first.locator(".document-outline-links").getByRole("button", { name: "Nested section", exact: true }).click();
  await block(first, "qa-nested").waitFor();
  assert.equal(await toggle(first, "qa-nested").getAttribute("aria-expanded"), "false");
  await toggle(first, "qa-nested").click();
  await codeInput(first).waitFor();

  await toggle(first, "qa-heading").click();
  await first.keyboard.press("ControlOrMeta+f");
  const find = first.locator(".document-find-panel input");
  await find.fill(findText);
  await block(first, "qa-body").waitFor();
  await find.press("Escape");
  results.push("Nested fold ranges, keyboard toggle, local state, outline and find reveal");

  await toggle(touch, "qa-heading").tap();
  await codeInput(touch).waitFor({ state: "hidden" });
  await touch.reload();
  await codeInput(touch).waitFor();
  assert.equal(await toggle(touch, "qa-heading").getAttribute("aria-expanded"), "true");
  results.push("390px touch toggle and expanded state after reopening");

  await toggle(first, "qa-heading").click();
  await first.locator('summary[aria-label="文档信息与更多操作"]').click();
  await first.locator("#document-export-slot").getByText("下载", { exact: true }).hover();
  const download = first.waitForEvent("download");
  await first.getByRole("button", { name: "Markdown (.md)", exact: true }).click();
  const exported = await readFile((await (await download).path())!, "utf8");
  assert(exported.includes(findText));
  assert(exported.includes(quote));
  await first.keyboard.press("Escape");
  await toggle(first, "qa-heading").click();
  await codeInput(first).waitFor();
  results.push("Markdown download includes folded paragraphs and code");

  await selectCode(first);
  await commentButton(first).waitFor();
  assert(await commentButton(first).isEnabled());
  await commentButton(first).click();
  assert((await first.locator("aside.content-comments blockquote").last().innerText()).includes("console.log(名)"));
  await submit(first, "Editor code comment");
  const firstThread = await db.selectFrom("comments").select(["id", "anchor"])
    .where("body", "=", "Editor code comment").executeTakeFirstOrThrow();
  assert.equal(JSON.parse(firstThread.anchor!).quote, quote);
  await mark(first).waitFor();
  await first.screenshot({ path: resolve(output, "code-comment.png") });

  assert(await codeInput(readonly).evaluate((input: HTMLTextAreaElement) => input.readOnly));
  await selectCode(readonly);
  await commentButton(readonly).waitFor();
  assert(await commentButton(readonly).isEnabled());
  await readonly.keyboard.press("ControlOrMeta+Alt+m");
  await submit(readonly, "Readonly commenter code comment");
  await selectCode(touch);
  await commentButton(touch).waitFor();
  assert(await commentButton(touch).isDisabled());
  const rejected = await readerContext.request.post(origin + "/api/v1/resources/" + doc.id + "/comments", {
    headers: { origin }, data: { richBody: commentBody("Reader may not write"), parentId: null, anchor: firstThread.anchor },
  });
  assert.equal(rejected.status(), 403);
  results.push("Editor selection button, readonly commenter shortcut and reader permission");

  await toggle(first, "qa-heading").click();
  await codeInput(first).waitFor({ state: "hidden" });
  const thread = first.locator(`[data-thread-id="${firstThread.id}"]`);
  await thread.locator(".comment-quote").click();
  await codeInput(first).waitFor();
  await mark(first).waitFor();
  await thread.getByText("Editor code comment", { exact: true }).click();
  await first.locator(".comment-range-mark.active").first().waitFor();
  await first.setViewportSize({ width: 1160, height: 820 });
  await mark(first).waitFor();
  await first.setViewportSize(desktop.viewport);
  await first.reload();
  await mark(first).waitFor();
  results.push("Code quote, selection mark and comment navigation reveal");

  await delay(Math.max(0, 60_000 - (Date.now() - idleSince)));
  assert.deepEqual(await state(doc.id), baseline);
  assert([...updates.values()].every((count) => count === 0));
  results.push("60 seconds without content updates from fold, selection, scroll, resize or comments");

  await codeInput(peer).fill("// prefix from another tab\n" + code);
  await until(async () => (await codeInput(first).inputValue()).startsWith("// prefix"), "the peer edit");
  const loaded = await restoreDocument(db, doc.id);
  try {
    const anchor = JSON.parse(firstThread.anchor!);
    const range = resolveRichAnchor(loaded.runtime, anchor)[0]!;
    assert.equal(range.start, code.indexOf(quote) + "// prefix from another tab\n".length);
  } finally {
    loaded.destroy();
  }
  await mark(first).waitFor();
  await codeInput(peer).fill("// prefix from another tab\n" + code.replace(quote, ""));
  await thread.waitFor({ state: "hidden" });
  await mark(first).waitFor({ state: "hidden" });
  assert.equal(updates.get(first), 0, "remote changes do not echo a write");
  assert.equal(updates.get(readonly), 0);
  assert.equal(errors.length, 0, errors.join("\n"));
  results.push("Peer edits move the anchor and a deleted range hides the code threads");
} catch (error) {
  for (const [index, page] of [...updates.keys()].entries())
    await page.screenshot({ path: resolve(output, `failure-page-${index}.png`) }).catch(() => {});
  throw error;
} finally {
  await writeFile(resolve(output, "browser.json"), JSON.stringify({ results, errors }, null, 2));
  process.stdout.write(results.join("\n") + "\n");
  await browser.close();
  await app.close();
  await db.destroy();
}
