import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import type { EditorValue } from "@smartdoca/slate";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";
import { restoreDocument } from "../packages/core/src/modules/collaboration/documents.js";

const output = resolve("artifacts/verification/shared-heading-folds");
await mkdir(output, { recursive: true });
const baselineWeb = resolve(output, "baseline-web");
const baselineYjsPath = (
  await readFile(resolve(output, "baseline-yjs-path.txt"), "utf8")
).trim();
const baselineSlate: typeof import("@smartdoca/slate/yjs") = await import(
  pathToFileURL(baselineYjsPath).href
);
const port = Number(process.env.DOCA_HEADING_FOLDS_QA_PORT || "39844");
const origin = "http://127.0.0.1:" + port;
const password = "isolated-shared-heading-folds-password";
const ownerLogin = "shared-fold-owner";
const readerLogin = "shared-fold-reader";
const bodyText = "Find the body of the folded section";
const codeText = "const foldedCode = 1;";
const value: EditorValue = [
  {
    id: "title",
    type: "paragraph",
    title: "h1",
    children: [{ text: "Shared folds QA" }],
  },
  {
    id: "intro",
    type: "paragraph",
    children: [{ text: "Text before the first heading" }],
  },
  {
    id: "heading",
    type: "paragraph",
    title: "h2",
    children: [{ text: "Parent section" }],
  },
  { id: "body", type: "paragraph", children: [{ text: bodyText }] },
  {
    id: "nested",
    type: "paragraph",
    title: "h3",
    children: [{ text: "Nested section" }],
  },
  {
    id: "code",
    type: "code-block",
    language: "typescript",
    code: codeText,
    children: [{ text: "" }],
  },
  {
    id: "sibling",
    type: "paragraph",
    title: "h2",
    children: [{ text: "Sibling section" }],
  },
  {
    id: "sibling-body",
    type: "paragraph",
    children: [{ text: "Visible sibling text" }],
  },
  {
    id: "last",
    type: "paragraph",
    title: "h1",
    children: [{ text: "Empty last section" }],
  },
];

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
const candidateWeb = resolve("apps/web/dist");
let app: Awaited<ReturnType<typeof createApp>> | undefined;
async function serveWeb(staticDirectory: string) {
  await app?.close();
  app = await createApp(db, {
    origin,
    staticDirectory,
    storage: storageRuntime(),
    ai: { memory: { driver: "sqlite", url: ":memory:" } },
  });
  await app.listen({ host: "127.0.0.1", port });
}
const browser = await chromium.launch({ channel: "chrome", headless: true });
const updates = new Map<Page, number>();
const errors: string[] = [];
const results: string[] = [];
const desktop = { locale: "zh-CN", viewport: { width: 1600, height: 1000 } };
const block = (page: Page, id: string) =>
  page.locator('.sk-editable > [data-block-id="' + id + '"]');
const toggle = (page: Page, id = "heading") =>
  block(page, id).locator(".sk-section-toggle");
const code = (page: Page) => block(page, "code").locator(".sk-code-editor");
const label = (page: Page, id: string) =>
  block(page, id).locator("[data-slate-string]").first();

function foldState(value: EditorValue, id: string) {
  const node = value.find((item) => item.id === id);
  return node?.type === "paragraph" && "foldState" in node
    ? node.foldState
    : undefined;
}

async function until(check: () => Promise<boolean>, message: string) {
  for (let retry = 0; retry < 160; retry++) {
    if (await check()) return;
    await delay(75);
  }
  throw new Error(message);
}

async function login(context: BrowserContext, login: string) {
  const response = await context.request.post(origin + "/api/v1/auth/login", {
    headers: { origin },
    data: { login, password },
  });
  assert.equal(response.status(), 200, await response.text());
}

async function open(
  context: BrowserContext,
  resourceId: string,
  mobile = false,
) {
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  updates.set(page, 0);
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  page.on("websocket", (socket) =>
    socket.on("framesent", ({ payload }) => {
      try {
        if (JSON.parse(String(payload)).type === "update")
          updates.set(page, updates.get(page)! + 1);
      } catch {}
    }),
  );
  await page.goto(origin + (mobile ? "/#/m/r/" : "/#/r/") + resourceId);
  await toggle(page).waitFor({ state: "attached" });
  return page;
}

async function clickToggle(page: Page, id = "heading") {
  await label(page, id).hover();
  await toggle(page, id).click();
}

async function verifyGutter(page: Page, screenshot?: string) {
  await page.mouse.move(2, 2);
  const heading = label(page, "heading");
  const left = (await heading.boundingBox())!.x;
  assert.equal(left, (await label(page, "intro").boundingBox())!.x);
  assert.equal(
    await toggle(page).evaluate((element) => getComputedStyle(element).opacity),
    "0",
  );
  await heading.hover();
  const grip = block(page, "heading").locator(".sk-block-gutter button");
  await until(
    () =>
      grip.evaluate(
        (element) => getComputedStyle(element.parentElement!).opacity === "1",
      ),
    "Block grip stayed hidden after heading hover",
  );
  assert.equal(
    await toggle(page).evaluate((element) => getComputedStyle(element).opacity),
    "1",
  );
  const buttonBox = (await toggle(page).boundingBox())!;
  const gripBox = (await grip.boundingBox())!;
  assert(
    buttonBox.x + buttonBox.width <= left + 0.5,
    "Toggle overlaps the heading text",
  );
  assert(
    gripBox.x + gripBox.width <= buttonBox.x + 0.5,
    "Grip overlaps the toggle",
  );
  await page.mouse.move(
    gripBox.x + gripBox.width / 2,
    buttonBox.y + buttonBox.height / 2,
    { steps: 12 },
  );
  assert(
    await grip.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(
        rect.x + rect.width / 2,
        rect.y + rect.height / 2,
      );
      return element.contains(hit);
    }),
    "Grip hit target is clipped or covered",
  );
  assert.equal((await heading.boundingBox())!.x, left);
  if (screenshot) {
    await page.screenshot({
      path: screenshot,
      clip: {
        x: Math.max(0, Math.floor(gripBox.x) - 8),
        y: Math.max(0, Math.floor(buttonBox.y) - 47),
        width: 425,
        height: 132,
      },
    });
  }
  await page.mouse.move(2, 2);
  assert.equal(
    await toggle(page).evaluate((element) => getComputedStyle(element).opacity),
    "0",
  );
}

try {
  await serveWeb(baselineWeb);
  const owner = {
    ...(await createUser(
      db,
      {
        login: ownerLogin,
        displayName: "Fold owner",
        password,
      },
      { bootstrap: true },
    )),
    admin: 1,
  };
  const reader = await createUser(
    db,
    {
      login: readerLogin,
      displayName: "Fold reader",
      password,
    },
    { actor: owner },
  );
  const content = createContent(db);
  const resource = await content.create(owner, {
    kind: "document",
    format: "rich_text",
    title: "Shared folds QA",
    initialContent: { schemaVersion: 2, children: value },
  });
  await content.permissions(owner, resource.id, {
    version: resource.version,
    accessMode: "custom",
    visibility: "invited",
    grants: [{ userId: reader.id, role: "reader" }],
  });
  const previousDoc = new baselineSlate.Doc();
  const previousRuntime = new baselineSlate.YjsDocument(previousDoc);
  previousRuntime.initialize(value);
  // Use an original schema-3 checkpoint produced by the published 0.4.37 runtime.
  await db
    .updateTable("document_states")
    .set({
      checkpoint: Buffer.from(
        baselineSlate.encodeStateAsUpdate(previousDoc),
      ).toString("base64"),
    })
    .where("resource_id", "=", resource.id)
    .executeTakeFirstOrThrow();
  previousRuntime.destroy();
  previousDoc.destroy();

  const state = () =>
    db
      .selectFrom("document_states")
      .selectAll()
      .where("resource_id", "=", resource.id)
      .executeTakeFirstOrThrow();
  const before = await state();
  const beforeUpgrade = await browser.newContext(desktop);
  await login(beforeUpgrade, ownerLogin);
  const original = await open(beforeUpgrade, resource.id);
  assert.equal(
    await toggle(original).evaluate(
      (element) => getComputedStyle(element).opacity,
    ),
    "1",
  );
  await beforeUpgrade.close();
  await serveWeb(candidateWeb);
  const editorContext = await browser.newContext(desktop);
  const peerContext = await browser.newContext(desktop);
  const touchContext = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await Promise.all([
    login(editorContext, ownerLogin),
    login(peerContext, ownerLogin),
    login(touchContext, readerLogin),
  ]);
  const [editor, peer, touch] = await Promise.all([
    open(editorContext, resource.id),
    open(peerContext, resource.id),
    open(touchContext, resource.id, true),
  ]);
  await verifyGutter(editor, resolve(output, "heading-gutter.png"));
  assert.equal(await toggle(editor, "title").count(), 0);
  assert.equal(await toggle(editor, "last").count(), 0);
  assert.equal(await toggle(editor).getAttribute("aria-expanded"), "true");
  assert.deepEqual(await state(), before);
  assert([...updates.values()].every((count) => count === 0));
  results.push(
    "AC-001 AC-004: mouse gutter geometry, excluded headings and zero writes when opening a 0.4.37 checkpoint",
  );

  await toggle(editor, "nested").focus();
  await editor.keyboard.press("Enter");
  await code(peer).waitFor({ state: "hidden" });
  await clickToggle(editor);
  await block(peer, "nested").waitFor({ state: "hidden" });
  assert(await block(editor, "sibling").isVisible());
  assert.equal(updates.get(editor), 2);
  assert.equal(updates.get(peer), 0);
  await peer.reload();
  await toggle(peer).waitFor({ state: "attached" });
  assert.equal(await toggle(peer).getAttribute("aria-expanded"), "false");
  await block(peer, "nested").waitFor({ state: "hidden" });
  const saved = await state();
  assert.equal(saved.seq, before.seq + 2);
  const idleSince = Date.now();

  assert.equal(await toggle(touch).getAttribute("aria-expanded"), "false");
  const touchBox = (await toggle(touch).boundingBox())!;
  assert(touchBox.x >= 0, "The touch button extends off the viewport");
  await toggle(touch).tap();
  await toggle(touch, "nested").tap();
  await code(touch).waitFor();
  await touch.reload();
  await toggle(touch).waitFor({ state: "attached" });
  assert.equal(await toggle(touch).getAttribute("aria-expanded"), "false");

  await peer
    .locator(".document-outline-links")
    .getByRole("button", { name: "Nested section", exact: true })
    .click();
  await block(peer, "nested").waitFor();
  await code(peer).waitFor({ state: "hidden" });
  await peer.keyboard.press("ControlOrMeta+f");
  const find = peer.locator(".document-find-panel input");
  await find.fill(codeText);
  await code(peer).waitFor();
  await find.press("Escape");

  await editor.locator('summary[aria-label="文档信息与更多操作"]').click();
  await editor
    .locator("#document-export-slot")
    .getByText("下载", { exact: true })
    .hover();
  const download = editor.waitForEvent("download");
  await editor
    .getByRole("button", { name: "Markdown (.md)", exact: true })
    .click();
  const exported = await readFile((await (await download).path())!, "utf8");
  assert(exported.includes(bodyText) && exported.includes(codeText));

  await editor.locator('summary[aria-label="文档信息与更多操作"]').click();
  await editor
    .locator("#document-export-slot")
    .getByText("下载", { exact: true })
    .hover();
  const pdfDownload = editor.waitForEvent("download");
  await editor.getByRole("button", { name: "PDF (.pdf)", exact: true }).click();
  const pdfPath = resolve(output, "folded-document.pdf");
  await (await pdfDownload).saveAs(pdfPath);
  const pdf = await getDocument({
    data: new Uint8Array(await readFile(pdfPath)),
  }).promise;
  try {
    let pdfText = "";
    for (let n = 1; n <= pdf.numPages; n++) {
      const { items } = await (await pdf.getPage(n)).getTextContent();
      pdfText += items.map((item) => ("str" in item ? item.str : "")).join(" ");
    }
    assert(pdfText.includes(bodyText) && pdfText.includes("foldedCode"));
  } finally {
    await pdf.destroy();
  }

  await code(peer).focus();
  await code(peer).evaluate((input: HTMLTextAreaElement) =>
    input.setSelectionRange(0, input.value.length),
  );
  await peer.locator(".code-comment-floating button").click();
  const comments = peer.locator("aside.content-comments");
  await comments
    .getByRole("textbox", { name: "评论内容", exact: true })
    .fill("Folded code comment");
  await comments.getByRole("button", { name: "发送评论", exact: true }).click();
  const thread = comments
    .locator("[data-thread-id]")
    .filter({ hasText: "Folded code comment" });
  await thread.waitFor();
  await clickToggle(peer);
  await code(peer).waitFor({ state: "hidden" });
  await thread.locator(".comment-quote").click();
  await code(peer).waitFor();
  await peer.setViewportSize({ width: 1160, height: 820 });
  await verifyGutter(peer);
  await peer.setViewportSize(desktop.viewport);
  await delay(Math.max(0, 60_000 - (Date.now() - idleSince)));
  assert.deepEqual(await state(), saved);
  assert.equal(updates.get(peer), 0);
  assert.equal(updates.get(touch), 0);
  results.push(
    "AC-001 AC-003: mobile toggle, outline, find, comment reveal, resize and full Markdown/PDF exports without writes for 60 seconds",
  );

  await peer.reload();
  await toggle(peer).waitFor({ state: "attached" });
  await clickToggle(peer);
  await block(editor, "nested").waitFor();
  assert.equal(
    await toggle(editor, "nested").getAttribute("aria-expanded"),
    "false",
  );
  await clickToggle(peer, "nested");
  await code(editor).waitFor();
  await code(peer).focus();
  await clickToggle(editor);
  await code(editor).waitFor({ state: "hidden" });
  assert(
    await code(peer).isVisible(),
    "A remote fold hid the peer's focused code input",
  );
  await until(
    async () => (await state()).seq === before.seq + 5,
    "Shared toggles did not persist exactly once",
  );
  assert.equal(updates.get(editor), 3);
  assert.equal(updates.get(peer), 2);
  assert.equal(updates.get(touch), 0);
  await peer.reload();
  await toggle(peer).waitFor({ state: "attached" });
  await block(peer, "nested").waitFor({ state: "hidden" });
  results.push(
    "AC-002: two editors exchanged both values without echoes and retained nested state and the focused code input",
  );

  await Promise.all([
    editorContext.close(),
    peerContext.close(),
    touchContext.close(),
  ]);
  await serveWeb(baselineWeb);
  const rollback = await browser.newContext(desktop);
  await login(rollback, ownerLogin);
  const oldPage = await open(rollback, resource.id);
  assert.equal(
    await toggle(oldPage).evaluate(
      (element) => getComputedStyle(element).opacity,
    ),
    "1",
  );
  assert.equal(await toggle(oldPage).getAttribute("aria-expanded"), "true");
  await toggle(oldPage).click();
  await code(oldPage).waitFor({ state: "hidden" });
  await toggle(oldPage).click();
  await code(oldPage).waitFor();
  assert.equal(updates.get(oldPage), 0);
  await label(oldPage, "heading").click();
  await oldPage.keyboard.insertText(" [0.4.37 edit]");
  await until(
    async () => (await state()).seq === before.seq + 6,
    "The old editor's text edit did not persist",
  );
  assert.equal(updates.get(oldPage), 1);
  await rollback.close();
  await serveWeb(candidateWeb);
  const upgrade = await browser.newContext(desktop);
  await login(upgrade, ownerLogin);
  const reopened = await open(upgrade, resource.id);
  assert.equal(await toggle(reopened).getAttribute("aria-expanded"), "false");
  assert(
    (await label(reopened, "heading").innerText()).includes("[0.4.37 edit]"),
  );
  assert.equal(updates.get(reopened), 0);

  const latest = await state();
  const increments = await db
    .selectFrom("document_updates")
    .select("data")
    .where("resource_id", "=", resource.id)
    .where("seq", ">", latest.checkpoint_seq)
    .orderBy("seq")
    .execute();
  const oldDoc = new baselineSlate.Doc();
  const oldRuntime = new baselineSlate.YjsDocument(oldDoc);
  const restored = await restoreDocument(db, resource.id);
  try {
    const replayed = oldRuntime.restore(
      Buffer.from(latest.checkpoint, "base64"),
      increments.map(({ data }) => Buffer.from(data, "base64")),
    );
    assert.deepEqual(replayed, restored.runtime.getValue());
    assert.equal(foldState(replayed, "heading"), "collapsed");
    assert.equal(foldState(replayed, "nested"), "expanded");
    assert.equal(replayed.length, value.length);
  } finally {
    oldRuntime.destroy();
    oldDoc.destroy();
    restored.destroy();
  }
  assert.equal(errors.length, 0, errors.join("\n"));
  results.push(
    "AC-004 AC-005: packed candidate and published 0.4.37 Web round trip preserved both fold values and later text edits",
  );
} catch (error) {
  for (const [index, page] of [...updates.keys()].entries()) {
    await page
      .screenshot({ path: resolve(output, "failure-page-" + index + ".png") })
      .catch(() => {});
  }
  throw error;
} finally {
  await writeFile(
    resolve(output, "browser.json"),
    JSON.stringify({ results, errors }, null, 2),
  );
  process.stdout.write(results.join("\n") + "\n");
  await browser.close();
  await app?.close();
  await db.destroy();
}
