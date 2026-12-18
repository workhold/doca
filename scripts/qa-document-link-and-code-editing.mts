import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  chromium,
  webkit,
  type Browser,
  type Locator,
  type Page,
} from "playwright-core";
import { createShareLinks } from "../packages/core/src/modules/access/links.js";
import {
  createUser,
  type Actor,
} from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";
import { openDatabase } from "../packages/db/src/index.js";

const output = resolve("artifacts/verification/issues-255-261-262-263");
const port = Number(process.env.DOCA_LINK_CODE_QA_PORT || "39862");
const origin = `http://127.0.0.1:${port}`;
const password = "isolated-link-code-qa-password";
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
const app = await createApp(db, {
  origin,
  staticDirectory: resolve(
    process.env.DOCA_LINK_CODE_QA_WEB_DIR || "apps/web/dist",
  ),
  storage: storageRuntime(),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const content = createContent(db);
const links = createShareLinks(db);
const errors: string[] = [];
const paragraph = (id: string, text: string) => ({
  id,
  type: "paragraph",
  children: [{ text }],
});
const documentUrl = (id: string) => origin + "/#/r/" + id;
const shareUrl = (token: string) => origin + "/#/s/" + token;
const editorSelector = '.sk-editable[contenteditable="true"]';

async function waitFor(check: () => Promise<boolean>, description: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await check()) return;
    await delay(75);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function openSession(browser: Browser, login: string) {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1360, height: 850 },
  });
  const response = await context.request.post(origin + "/api/v1/auth/login", {
    headers: { origin },
    data: { login, password },
  });
  assert.equal(response.status(), 200, await response.text());
  context.on("page", (page) =>
    page.on("pageerror", (error) => errors.push(error.message)),
  );
  return context;
}

async function verifySharing(browser: Browser, owner: Actor) {
  const existingMember = await createUser(
    db,
    { login: "existing", displayName: "Existing", password },
    { actor: owner },
  );
  await createUser(
    db,
    { login: "invitee", displayName: "Invitee", password },
    { actor: owner },
  );
  const library = await content.create(owner, {
    kind: "library",
    format: "rich_text",
    title: "Link QA library",
  });
  const doc = await content.create(owner, {
    kind: "document",
    format: "rich_text",
    title: "Link settings QA",
    libraryId: library.id,
  });
  const distribution = await db
    .selectFrom("distribution_settings")
    .selectAll()
    .where("id", "=", "system")
    .executeTakeFirstOrThrow();
  await db
    .updateTable("distribution_settings")
    .where("id", "=", "system")
    .set({
      config: JSON.stringify({
        ...JSON.parse(distribution.config),
        resourcePolicies: { document: { grantMode: "invite" } },
      }),
      revision: distribution.revision + 1,
    })
    .execute();

  const context = await openSession(browser, "owner");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await context.newPage();
  let puts = 0;
  page.on("request", (request) => {
    if (
      request.method() === "PUT" &&
      new URL(request.url()).pathname.endsWith("/share-link")
    )
      puts++;
  });
  await page.goto(documentUrl(doc.id));
  const share = page.locator("[data-permissions-trigger]");
  const panel = page.locator(".permissions-panel");
  const limit = page.getByRole("button", { name: "分享链接人数限制" });
  const readyLimit = page.locator(".permissions-link-limit:not(:disabled)");
  const limitMenu = page.getByRole("dialog", { name: "设置分享人数" });
  await share.click();
  const enabled = panel.getByRole("switch", { name: "链接分享" });
  if (!(await enabled.isChecked())) await enabled.click();

  async function choosePreset(count: number) {
    await limit.click();
    await limitMenu
      .getByRole("button", { name: new RegExp(`^${count}\\s*人$`) })
      .click();
    await readyLimit.waitFor();
  }

  await choosePreset(5);
  const first = (await links.share(owner, doc.id)).items[0]!;
  assert.equal(first.maxMembers, 5);
  assert(first.token);
  await links.redeem(existingMember, first.token);

  await limit.click();
  await limitMenu.getByRole("spinbutton", { name: "自定义分享人数" }).fill("7");
  await limitMenu.getByRole("button", { name: "确定", exact: true }).click();
  await readyLimit.waitFor();
  const [updated] = (await links.share(owner, doc.id)).items;
  assert.equal(updated?.maxMembers, 7);
  assert.equal(updated?.id, first.id);
  assert.equal(updated?.token, first.token);
  assert.equal(updated?.memberCount, 1);
  assert.notEqual(updated?.version, first.version);

  await page.reload();
  await share.click();
  await readyLimit.waitFor();
  assert.match(await limit.innerText(), /^7\s*人$/);
  const beforeCopy = puts;
  await panel.getByRole("button", { name: "复制链接", exact: true }).click();
  await panel.getByRole("button", { name: "已复制", exact: true }).waitFor();
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    shareUrl(first.token),
  );
  assert.equal(puts, beforeCopy);
  assert.equal((await links.share(owner, doc.id)).items.length, 1);

  await panel.getByRole("combobox", { name: "链接访问权限" }).click();
  await page.getByRole("option", { name: "可编辑", exact: true }).click();
  await readyLimit.waitFor();
  await panel
    .getByRole("checkbox", { name: "包含子文档", exact: true })
    .click();
  await readyLimit.waitFor();
  await panel.getByRole("button", { name: "链接设置", exact: true }).click();
  const expiryField = panel.getByLabel("链接有效期", { exact: true });
  await expiryField.fill("2099-01-01T12:00");
  await panel.getByRole("button", { name: "确定", exact: true }).click();
  await readyLimit.waitFor();

  await limit.click();
  await limitMenu.getByRole("button", { name: "不限人数" }).click();
  await readyLimit.waitFor();
  const [configured] = (await links.share(owner, doc.id)).items;
  assert.equal(configured?.token, first.token);
  assert.equal(configured?.role, "editor");
  assert.equal(configured?.includeDescendants, false);
  assert(configured?.expiresAt?.startsWith("2099-01-0"));
  assert.equal(configured?.maxMembers, null);
  assert.equal(configured?.memberCount, 1);

  // Change the revision independently and let the panel reconcile a stale write.
  await links.setShare(owner, doc.id, {
    version: configured.version,
    enabled: true,
    role: "editor",
    maxMembers: 11,
  });
  const conflict = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      response.url().endsWith("/share-link"),
  );
  await choosePreset(10);
  assert.equal((await conflict).status(), 409);
  assert.match(await limit.innerText(), /^11\s*人$/);
  assert.equal((await links.share(owner, doc.id)).items.length, 1);

  await panel
    .getByRole("button", { name: "创建并复制新链接", exact: true })
    .click();
  await readyLimit.waitFor();
  const records = (await links.share(owner, doc.id)).items;
  assert.equal(records.length, 2);
  const other = records.find((link) => link.id !== first.id)!;
  assert(other.token && other.token !== first.token);
  assert.equal(records.find((link) => link.id === first.id)?.memberCount, 1);

  let dialogs = 0;
  page.on("dialog", (dialog) => {
    dialogs++;
    void dialog.dismiss();
  });
  await page.goto(shareUrl(first.token));
  await page.waitForURL(documentUrl(doc.id));
  assert.equal(dialogs, 0);
  assert.equal(
    (await links.share(owner, doc.id)).items.find(
      (link) => link.id === first.id,
    )?.memberCount,
    1,
  );

  const guestContext = await openSession(browser, "invitee");
  const guest = await guestContext.newPage();
  await guest.goto(shareUrl(other.token));
  await guest.getByRole("button", { name: "接受并打开" }).click();
  await guest.waitForURL(documentUrl(doc.id));
  assert.equal(
    (await links.share(owner, doc.id)).items.find(
      (link) => link.id === other.id,
    )?.memberCount,
    1,
  );
  console.log(
    "Sharing settings survive reload, keep the token and members, recover conflicts, and use the existing invitation policy.",
  );
}

function linkText(page: Page) {
  return page.locator(
    '.sk-editable [data-block-id="link"] .sk-property-paragraph',
  );
}

async function codePoint(input: Locator, offset: number, center: boolean) {
  return input.evaluate(
    (textarea, { offset, center }) => {
      const mirror = textarea.parentElement!.querySelector(
        ".sk-code-highlight code",
      )!;
      const text = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = text.nextNode(); node; node = text.nextNode()) {
        const length = node.textContent!.length;
        if (offset < length) {
          range.setStart(node, offset);
          range.setEnd(node, offset + 1);
          const scroll = textarea.closest(".main-scroll")!;
          if (center)
            scroll.scrollTop += range.getBoundingClientRect().top - 470;
          const box = range.getBoundingClientRect();
          return { x: box.x + box.width * 0.2, y: box.y + box.height / 2 };
        }
        offset -= length;
      }
      throw new Error("No highlighted character at requested offset");
    },
    { offset, center },
  );
}

async function verifyEditor(browser: Browser, owner: Actor, chrome: boolean) {
  const engine = chrome ? "chrome" : "webkit";
  const rows = Array.from(
    { length: 120 },
    (_, line) => `\techo "$dir/bin/java" # line ${line + 1}`,
  );
  rows[115] += "x".repeat(220);
  const code = rows.join("\n");
  const doc = await content.create(owner, {
    kind: "document",
    format: "rich_text",
    title: "Editor QA",
    initialContent: {
      schemaVersion: 2,
      children: [
        { ...paragraph("title", "Editor QA"), title: "h1" },
        paragraph("link", "before "),
        {
          id: "code",
          type: "code-block",
          language: "bash",
          code,
          children: [{ text: "" }],
        },
        paragraph("tail", "Document end"),
      ],
    },
  });
  const context = await openSession(browser, "owner");
  const page = await context.newPage();
  const peer = await context.newPage();
  let peerWrites = 0;
  peer.on("websocket", (socket) =>
    socket.on("framesent", ({ payload }) => {
      if (JSON.parse(String(payload)).type === "update") peerWrites++;
    }),
  );
  await Promise.all([page, peer].map((tab) => tab.goto(documentUrl(doc.id))));
  await Promise.all(
    [page, peer].map((tab) => tab.locator(editorSelector).waitFor()),
  );
  await page.bringToFront();
  const link = linkText(page);
  await link.click({ position: { x: 90, y: 10 } });
  await page.locator('summary[aria-label="设置超链接"]').click();
  await page
    .getByRole("textbox", { name: "超链接地址" })
    .fill("https://example.com/");
  await page.getByRole("button", { name: "应用", exact: true }).click();
  await page.waitForFunction(
    (selector) => document.activeElement?.matches(selector),
    editorSelector,
  );

  const initial = "before https://example.com/";
  const text = (target: Page) =>
    linkText(target)
      .innerText()
      .then((value) => value.replace(/\uFEFF/g, ""));
  async function expectText(expected: string) {
    await waitFor(
      async () =>
        (await text(page)) === expected && (await text(peer)) === expected,
      `${engine} text and peer state after ${expected.slice(initial.length) || "the link"}`,
    );
    assert.equal(
      await link.locator("a.sk-link").innerText(),
      "https://example.com/",
    );
    assert.equal(
      await link.locator("a.sk-link").getAttribute("href"),
      "https://example.com/",
    );
  }

  await expectText(initial);
  await delay(450);
  await page.keyboard.type(" after");
  await expectText(initial + " after");
  await page.keyboard.press("ControlOrMeta+z");
  await expectText(initial);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expectText(initial + " after");

  if (chrome) {
    // A DOM caret at the anchor's last text offset represents clicking its trailing edge.
    await link.locator(".sk-link [data-slate-string]").evaluate((span) => {
      const leaf = span.firstChild!;
      document.getSelection()!.collapse(leaf, leaf.textContent!.length);
    });
    await delay(450);
    const session = await context.newCDPSession(page);
    await session.send("Input.imeSetComposition", {
      text: "shuru",
      selectionStart: 5,
      selectionEnd: 5,
    });
    await session.send("Input.insertText", { text: "输入" });
    await expectText(initial + "输入 after");
    await page.keyboard.press("ControlOrMeta+z");
    await expectText(initial + " after");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expectText(initial + "输入 after");
  }
  await page.reload();
  await expectText(initial + (chrome ? "输入" : "") + " after");
  assert.equal(peerWrites, 0, "peer must not echo document edits");

  const input = page.locator(".sk-editable .sk-code-editor");
  const lineStart = (line: number) =>
    rows.slice(0, line).reduce((sum, row) => sum + row.length + 1, 0);
  for (const line of [0, 80, 117]) {
    const offset = lineStart(line) + 9;
    const point = await codePoint(input, offset, true);
    await page.mouse.click(point.x, point.y);
    assert.equal(
      await input.evaluate(
        (textarea: HTMLTextAreaElement) => textarea.selectionStart,
      ),
      offset,
    );
  }
  const start = lineStart(117) + 9;
  const end = lineStart(118) + 12;
  const from = await codePoint(input, start, true);
  const to = await codePoint(input, end, false);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  assert.deepEqual(
    await input.evaluate((textarea: HTMLTextAreaElement) => [
      textarea.selectionStart,
      textarea.selectionEnd,
    ]),
    [start, end],
  );
  await page.screenshot({
    path: resolve(output, `${engine}-code-selection.png`),
  });

  await page.mouse.click(from.x, from.y);
  const scroll = page.locator(".main-scroll");
  const before = await scroll.evaluate((element) => element.scrollTop);
  await page.keyboard.type("X");
  await page.keyboard.press("Tab");
  const edited = `${code.slice(0, start)}X  ${code.slice(start)}`;
  await waitFor(
    async () => (await input.inputValue()) === edited,
    `${engine} code edit and indent`,
  );
  assert(
    Math.abs((await scroll.evaluate((element) => element.scrollTop)) - before) <
      3,
    "typing jumped the document",
  );
  const height = await input.evaluate((element) => element.clientHeight);
  await input.evaluate((textarea: HTMLTextAreaElement) =>
    textarea.setSelectionRange(textarea.value.length, textarea.value.length),
  );
  await page.keyboard.press("Enter");
  await waitFor(
    async () => (await input.inputValue()) === edited + "\n",
    `${engine} terminal newline`,
  );
  assert.equal(
    (await input.evaluate((element) => element.clientHeight)) - height,
    21,
  );
  await page.keyboard.press("Backspace");
  await waitFor(
    async () => (await input.inputValue()) === edited,
    `${engine} newline removal`,
  );
  assert.equal(await input.evaluate((element) => element.clientHeight), height);
  await input.evaluate((element) => {
    element.scrollLeft = 180;
  });
  await waitFor(
    () =>
      input.evaluate((element) => {
        const highlight =
          element.parentElement?.querySelector(".sk-code-highlight");
        if (!highlight || element.scrollLeft !== 180) return false;
        const transform = new DOMMatrixReadOnly(
          getComputedStyle(highlight).transform,
        );
        return (
          Math.abs(transform.m41 + element.scrollLeft) < 1 &&
          Math.abs(transform.m42 + element.scrollTop) < 1
        );
      }),
    `${engine} horizontal highlight alignment`,
  );
  console.log(
    `${engine} ${browser.version()}: link, two-replica history, long code scrolling and range geometry passed.`,
  );
}

try {
  await app.listen({ host: "127.0.0.1", port });
  const owner = {
    ...(await createUser(
      db,
      { login: "owner", displayName: "Owner", password },
      { bootstrap: true },
    )),
    admin: 1,
  };
  const chrome = await chromium.launch({ channel: "chrome" });
  try {
    await verifySharing(chrome, owner);
    if (process.env.DOCA_LINK_CODE_QA_CASE !== "sharing")
      await verifyEditor(chrome, owner, true);
  } finally {
    await chrome.close();
  }
  if (process.env.DOCA_LINK_CODE_QA_CASE !== "sharing") {
    const safari = await webkit.launch();
    try {
      await verifyEditor(safari, owner, false);
    } finally {
      await safari.close();
    }
  }
  assert.deepEqual(errors, [], "browser page errors");
} finally {
  await app.close();
  await db.destroy();
}
