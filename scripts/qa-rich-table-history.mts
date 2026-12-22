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
import { restoreDocument } from "../packages/core/src/modules/collaboration/documents.js";

const output = resolve("artifacts/verification/issue-285");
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
const browser = await chromium.launch();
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
  let hold = false;
  let holdAck = false;
  const receipts: Array<() => void> = [];
  const held: Array<() => void> = [];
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
          if (hold) {
            held.push(() => server.send(message));
            return;
          }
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
  await empty(first).click({ position: { x: 25, y: 16 } });
  await first.mouse.wheel(0, 100);
  await first.setViewportSize({ width: 1500, height: 950 });
  await delay(Number(process.env.QA_IDLE ?? 60000));
  assert.deepEqual([...writes.values()], [0, 0]);
  const cdp = await first.context().newCDPSession(first);
  await cdp.send("Input.imeSetComposition", {
    text: "zhou",
    selectionStart: 4,
    selectionEnd: 4,
  });
  await delay(100);
  assert.equal(writes.get(first), 0);
  await cdp.send("Input.insertText", { text: "本周" });
  await until(
    async () => (await empty(peer).innerText()).includes("本周"),
    "first IME commit",
  );
  await cloud(first);
  await first.keyboard.press(key + "+z");
  await until(
    async () => !(await empty(peer).innerText()).includes("本周"),
    "first undo",
  );
  await cloud(first);
  assert.equal(writes.get(first), 2);
  assert(!(await empty(first).innerText()).includes("本周"));
  await first.keyboard.press(key + "+Shift+z");
  await until(
    async () => (await empty(peer).innerText()).includes("本周"),
    "first redo",
  );
  await cloud(first);
  assert.equal(writes.get(first), 3);
  console.log(
    "First IME commit, undo and redo synced without leaving the cell",
  );
  const inList = async (page: Page, text: string) =>
    (await cells(page).first().innerText()).includes(text);

  for (const [index, text] of ["计划甲", "计划乙"].entries()) {
    await cells(first)
      .first()
      .locator("[data-slate-string]")
      .nth(index)
      .click();
    // No pause after clicking. The browser can deliver the first keystroke
    // before Slate's deferred selectionchange notification.
    if (index === 0) {
      await first.keyboard.type("Q7Z");
      await until(() => inList(peer, "Q7Z"), "rapid input in the new cell");
      assert.equal((await empty(first).innerText()).trim(), "本周");
    }
    await first.keyboard.insertText(text);
    await until(() => inList(peer, text), text);
    await cloud(first);
  }
  // Cross two automatic checkpoint boundaries without leaving the list.
  const { seq: beforeRun } = await db
    .selectFrom("document_states")
    .select("seq")
    .where("resource_id", "=", doc.id)
    .executeTakeFirstOrThrow();
  const run = "abcdefghij".repeat(10);
  await first.keyboard.type(run);
  await until(
    () => inList(peer, run),
    "hundred consecutive keystrokes in one list item",
  );
  await cloud(first);
  const history = await db
    .selectFrom("document_versions")
    .select(["id", "seq"])
    .where("resource_id", "=", doc.id)
    .orderBy("seq")
    .execute();
  for (const seq of [50, 100]) {
    const snapshot = history.find((row) => row.seq === seq);
    assert(snapshot);
    const result = await first.request.get(
      origin + "/api/v1/resources/" + doc.id + "/versions/" + snapshot.id,
    );
    const text = Node.string(
      tableCellAt((await result.json()).value[1], 0, 0)!,
    );
    const count = seq - beforeRun;
    assert.equal(text.match(/[a-j]+/)?.[0], run.slice(0, count));
    console.log("auto snapshot at", seq, "contains its complete text");
  }
  await delay(450);
  await first.keyboard.press("Enter");
  await first.keyboard.insertText("新增条目");
  await until(() => inList(peer, "新增条目"), "new list item");
  await cloud(first);
  await first.keyboard.press(key + "+z");
  await until(async () => !(await inList(peer, "新增条目")), "undo list item");
  await cloud(first);
  await first.keyboard.press(key + "+Shift+z");
  await until(() => inList(peer, "新增条目"), "redo list item");
  await cloud(first);
  assert.equal(writes.get(peer), 0);
  assert.deepEqual(errors, []);
  console.log("Rapid cell switching, automatic history and peer convergence passed");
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
