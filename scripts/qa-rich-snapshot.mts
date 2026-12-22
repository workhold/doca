import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Node } from "slate";
import { chromium, type Page } from "playwright-core";
import { createTableBlock, tableCellAt } from "@smartdoca/slate";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";

const output = resolve("artifacts/verification/rich-snapshot");
const port = Number(process.env.DOCA_RICH_TEXT_QA_PORT || "39885");
const origin = `http://127.0.0.1:${port}`;
const password = "isolated-rich-text-qa-password";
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
  staticDirectory: resolve("apps/web/dist"),
  storage: storageRuntime(),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors: string[] = [];
const writes = new Map<Page, number>();
const cells = (page: Page) => page.locator(".sk-editable td");
const cloud = (page: Page) =>
  page
    .locator('.document-live-details [role="status"]')
    .filter({ hasText: "已保存到云端" })
    .waitFor({ state: "attached" });
const paragraph = (id: string, text: string, list?: "ol" | "ul") => ({
  id,
  type: "paragraph" as const,
  ...(list ? { list } : {}),
  children: [{ text }],
});
async function until(check: () => Promise<boolean>, label: string) {
  for (let retry = 0; retry < 120; retry++) {
    if (await check()) return;
    await delay(75);
  }
  throw new Error("Timed out waiting for " + label);
}
try {
  await app.listen({ host: "127.0.0.1", port });
  const login = "table-owner";
  const owner = {
    ...(await createUser(
      db,
      { login, displayName: "Table owner", password },
      { bootstrap: true },
    )),
    admin: 1,
  };
  const table = createTableBlock(3, 2);
  tableCellAt(table, 0, 0)!.children = [
    paragraph("ordered", "周一安排", "ol"),
    paragraph("bullets", "待办事项", "ul"),
  ];
  const doc = await createContent(db).create(owner, {
    kind: "document",
    format: "rich_text",
    title: "Weekly plan",
    initialContent: {
      schemaVersion: 2,
      children: [
        { ...paragraph("title", "Weekly plan"), title: "h1" },
        table,
        paragraph("after", "Other tasks"),
      ],
    },
  });

  let holdAck = false;
  const receipts: Array<() => void> = [];

  async function open() {
    const context = await browser.newContext({
      locale: "zh-CN",
      viewport: { width: 1600, height: 1000 },
    });
    const response = await context.request.post(origin + "/api/v1/auth/login", {
      headers: { origin },
      data: { login, password },
    });
    assert.equal(response.status(), 200, await response.text());
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    writes.set(page, 0);
    page.on("pageerror", (error) => {
      errors.push(error.message);
      console.error(error.message);
    });
    await page.routeWebSocket("**/api/v1/ws", (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        if (holdAck && JSON.parse(String(message)).type === "ack") {
          receipts.push(() => socket.send(message));
          return;
        }
        socket.send(message);
      });
      socket.onMessage((message) => {
        if (JSON.parse(String(message)).type === "update") {
          writes.set(page, writes.get(page)! + 1);
        }
        server.send(message);
      });
    });
    await page.goto(origin + "/#/r/" + doc.id);
    await cells(page).first().waitFor();
    await cloud(page);
    return page;
  }
  const [first, peer] = await Promise.all([open(), open()]);
  const empty = (page: Page) => cells(page).nth(2);
  const key = process.platform === "darwin" ? "Meta" : "Control";
  const cdp = await first.context().newCDPSession(first);

  const notice = first.locator("#document-save-status .document-save-notice");
  await empty(first).click({ position: { x: 25, y: 16 } });
  await first.keyboard.insertText("单元格");
  await cloud(first);
  await until(
    async () => (await empty(peer).innerText()).includes("单元格"),
    "peer sync",
  );
  const commits = writes.get(first);
  // A shortcut during typing waits for the same ACK as the panel button.
  const versions = origin + "/api/v1/resources/" + doc.id + "/versions";
  let posts = 0;
  let reject = false;
  await first.route(versions, async (route) => {
    if (route.request().method() === "POST") {
      posts++;
      if (reject)
        return route.fulfill({
          status: 503,
          json: { message: "test failure" },
        });
    }
    await route.continue();
  });
  const savedToast = first.getByText("已保存快照", { exact: true });
  const pressSave = () => first.keyboard.press(key + "+s");
  const nextSnapshot = () =>
    first.waitForResponse(
      (r) => r.url() === versions && r.request().method() === "POST",
    );
  await empty(first).locator("[data-slate-string]").click();
  holdAck = true;
  await first.keyboard.insertText("快捷保存");
  await pressSave();
  await pressSave();
  await until(async () => receipts.length > 0, "shortcut ACK held");
  await first
    .getByText("正在同步修改，完成后将保存快照…", { exact: true })
    .waitFor();
  assert.equal(posts, 0);
  const shortcut = nextSnapshot();
  holdAck = false;
  receipts.splice(0).forEach((send) => send());
  const response = await shortcut;
  assert(response.ok());
  await savedToast.waitFor();
  const responseValue = await first.request.get(
    versions + "/" + (await response.json()).id,
  );
  assert(
    Node.string(
      tableCellAt((await responseValue.json()).value[1], 1, 0)!,
    ).includes("快捷保存"),
  );
  assert.equal(posts, 1);
  await notice.waitFor({ state: "hidden" });
  assert(await first.locator(".last-editor").isVisible());
  assert(
    await first
      .locator(".sk-editable")
      .evaluate((el) => el === document.activeElement),
  );
  const second = nextSnapshot();
  await first.keyboard.press(key === "Meta" ? "Control+s" : "Meta+s");
  assert((await second).ok());
  await savedToast.waitFor();
  assert.equal(posts, 2);

  // Modified combinations and auto-repeat must not create a snapshot.
  for (const extra of [
    { shiftKey: true },
    { altKey: true },
    { repeat: true },
  ]) {
    const consumed = await first.locator(".sk-editable").evaluate(
      (el, modifiers) =>
        !el.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "s",
            ctrlKey: true,
            cancelable: true,
            bubbles: true,
            ...modifiers,
          }),
        ),
      extra,
    );
    assert.equal(consumed, "repeat" in extra);
  }
  await first.context().setOffline(true);
  await first
    .locator(".document-live-details")
    .getByText(/重连|等待/)
    .waitFor({ state: "attached" });
  await pressSave();
  await first.getByText("当前离线，请重新连接后再保存快照。").waitFor();
  await first.context().setOffline(false);
  await cloud(first);
  assert.equal(posts, 2);
  reject = true;
  await pressSave();
  await first.getByText("未能确认快照是否已保存，请查看历史记录。").waitFor();
  assert.equal(posts, 3);
  assert.equal(await savedToast.count(), 0);
  reject = false;
  await pressSave();
  await savedToast.waitFor();
  assert.equal(posts, 4);
  assert.equal(writes.get(first), commits! + 1);
  assert.equal(writes.get(peer), 0);
  assert.deepEqual(errors, []);
  // Capture a shortcut while the IME still owns its preedit string.
  await first.locator(".sk-editable").getByText("Other tasks").first().click();
  await cdp.send("Input.imeSetComposition", {
    text: "wen",
    selectionStart: 3,
    selectionEnd: 3,
  });
  const saveEvent = {
    key: "s",
    ctrlKey: true,
    cancelable: true,
    bubbles: true,
  };
  const dispatchSave = (selector: string) =>
    first
      .locator(selector)
      .first()
      .evaluate(
        (el, init) => !el.dispatchEvent(new KeyboardEvent("keydown", init)),
        saveEvent,
      );
  assert(await dispatchSave(".sk-editable"));
  await first
    .getByText("正在同步修改，完成后将保存快照…", { exact: true })
    .waitFor();
  assert.equal(posts, 4);
  const composed = nextSnapshot();
  await cdp.send("Input.insertText", { text: "正文已确认" });
  const created = await (await composed).json();
  const version = await first.request.get(versions + "/" + created.id);
  assert((await version.json()).text.includes("正文已确认"));
  await savedToast.waitFor();
  assert.equal(posts, 5);
  await first.getByRole("combobox", { name: "文档模式" }).click();
  await first.getByRole("option", { name: "阅读", exact: true }).click();
  await first.locator('.sk-editable[contenteditable="false"]').waitFor();
  assert.equal(await dispatchSave(".sk-editable"), true);
  assert.equal(posts, 5);
  assert.deepEqual(errors, []);
  console.log(
    "Cmd/Ctrl+S, ACK, IME, repeat, offline, rejection, retry, focus and read-only passed",
  );
} catch (e) {
  for (const [i, page] of [...writes.keys()].entries()) {
    console.log((await page.locator("body").innerText()).slice(-450));
    await page
      .screenshot({ path: resolve(output, "failure-" + i + ".png") })
      .catch(() => {});
  }
  throw e;
} finally {
  await browser.close();
  await app.close();
  await db.destroy();
}
