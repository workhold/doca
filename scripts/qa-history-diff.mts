// Run after a Web build. Only synthetic resources and a private SQLite database.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { Doc, YjsDocument, applyUpdate } from "@smartdoca/slate/yjs";
import * as Y from "yjs";
import { CanvasModel } from "@smartdoca/canvas/model";
import {
  restoreExlsxDocument,
  createExlsxCollaborationSession,
} from "@smartdoca/sheet/yjs";
import {
  EditorController,
  createTextElement,
  readDocument,
} from "@smartdoca/slides/core";
import { createEditorDocument, createTable } from "@smartdoca/slate/headless";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";
import { adminHistoryPolicy } from "../packages/core/src/modules/history/policy.js";
import { retainDocumentHistory } from "../packages/core/src/modules/history/archive.js";
import { createHistory } from "../packages/core/src/modules/history/service.js";
import { createDocuments, b64, unb64 } from "../tests/editor-client.js";

const output = resolve("artifacts/verification/history-diff");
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
const port = Number(process.env.DOCA_QA_PORT ?? 39689);
const origin = `http://127.0.0.1:${port}`;
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const app = await createApp(db, {
  origin,
  staticDirectory: resolve(process.argv[2] ?? "apps/web/dist"),
  storage: storageRuntime(),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({
  locale: "zh-CN",
  viewport: { width: 1440, height: 900 },
});
const page = await context.newPage();
const errors: string[] = [];
page.on("pageerror", (error) => errors.push(error.message));
const updates: string[] = [];
page.on("websocket", (socket) =>
  socket.on("framesent", ({ payload }) => {
    if (String(payload).includes('"type":"update"')) updates.push(socket.url());
  }),
);
page.setDefaultTimeout(15000);
try {
  await app.listen({ host: "127.0.0.1", port });
  const login = "history-diff",
    password = "isolated-history-diff-2026";
  const owner = {
    ...(await createUser(
      db,
      { login, displayName: "测试作者", password },
      { bootstrap: true },
    )),
    admin: 1,
  };
  const auth = await context.request.post(origin + "/api/v1/auth/login", {
    headers: { origin },
    data: { login, password },
  });
  assert.equal(auth.status(), 200, await auth.text());
  await adminHistoryPolicy(db, owner, { enabled: true, revision: 0 });
  const history = createHistory(db);
  const records = page.locator(".document-records");
  const compare = records.getByRole("button", { name: /对比版本/ });
  const check = records.getByRole("checkbox");
  const dialog = page.locator(".history-comparison");
  const close = async () => {
    await dialog.locator(":scope > header button").click();
    await dialog.waitFor({ state: "detached" });
  };
  for (const format of [
    "rich_text",
    "markdown",
    "canvas",
    "spreadsheet",
    "presentation",
  ] as const) {
    const original = "计划周一发布。";
    const blockId = randomUUID();
    const table = createTable(3, 4, randomUUID);
    const { id } = await createContent(db).create(owner, {
      kind: "document",
      format,
      title: "版本发布计划",
      ...(format === "markdown"
        ? { markdown: "# 发布计划\n\n" + original + "\n\n请提前准备。" }
        : format === "rich_text"
          ? {
              initialContent: createEditorDocument([
                {
                  id: blockId,
                  type: "paragraph",
                  children: [{ text: original }],
                },
                table,
              ]),
            }
          : {}),
    });
    const docs = createDocuments(db);
    const initial = await docs.exchange(
      owner,
      id,
      format === "presentation"
        ? { codec: "eppt-yjs-v6", schemaVersion: 2 }
        : {},
    );
    const editSurface = async (second: boolean) => {
      if (format === "rich_text" || format === "markdown") return;
      const protocol =
        format === "presentation"
          ? { codec: "eppt-yjs-v6", schemaVersion: 2 }
          : {};
      const sync = await docs.exchange(owner, id, protocol);
      let bytes: Uint8Array;
      if (format === "canvas") {
        const model = CanvasModel.restore({
          codec: "aidcanvas-yjs",
          schemaVersion: 1,
          epochId: sync.epochId!,
          update: unb64(sync.update),
        });
        const vector = model.stateVector();
        if (second) {
          model.patch("card", { x: 250, fill: "#77bc98" });
          model.remove(["old"]);
          model.add({
            id: "new",
            tag: "Text",
            x: 275,
            y: 125,
            text: "已完成",
            fontSize: 22,
          });
        } else {
          model.add({
            id: "card",
            tag: "Rect",
            x: 60,
            y: 80,
            width: 160,
            height: 100,
            fill: "#ffc87d",
          });
          model.add({
            id: "old",
            tag: "Text",
            x: 80,
            y: 125,
            text: "待确认",
            fontSize: 22,
          });
        }
        bytes = model.diff(vector).update;
        model.dispose();
      } else if (format === "presentation") {
        const model = new Y.Doc();
        Y.applyUpdate(model, unb64(sync.update));
        const vector = Y.encodeStateVector(model);
        const controller = new EditorController(model);
        const slide = readDocument(model).slideOrder[0]!;
        if (second) {
          const next = controller.addSlide(slide);
          controller.insert(next, createTextElement("上线检查"));
        } else controller.insert(slide, createTextElement("版本评审"));
        bytes = Y.encodeStateAsUpdate(model, vector);
        controller.dispose();
        model.destroy();
      } else {
        const baseline = sync.baseline!;
        const doc = await restoreExlsxDocument({
          baseline,
          update: unb64(sync.update),
          checkpointSeq: 0,
        });
        const session = await createExlsxCollaborationSession({
          doc,
          baseline,
          sessionId: randomUUID(),
        });
        let edit!: (change: unknown) => void;
        await session.connect({
          workbookId: id,
          initialSnapshot: baseline.snapshot,
          getSnapshot: () => baseline.snapshot,
          onLocalMutation(listener: typeof edit) {
            edit = listener;
            return () => {};
          },
          applyRemoteMutation: async () => {},
        } as any);
        const vector = Y.encodeStateVector(doc);
        edit({
          id: "sheet.mutation.set-range-values",
          params: {
            unitId: id,
            subUnitId: baseline.snapshot.sheetOrder[0],
            cellValue: second
              ? { 1: { 1: { v: 56 } }, 40: { 2: { v: "已复核" } } }
              : { 1: { 1: { v: 32 } } },
          },
        });
        bytes = Y.encodeStateAsUpdate(doc, vector);
        session.dispose();
        doc.destroy();
      }
      await docs.exchange(owner, id, { ...protocol, update: b64(bytes) });
    };
    await editSurface(false);
    // After sampling 810 older snapshots, the tenth one remains on page two.
    if (format === "markdown") {
      for (let i = 0; i < 9; i++) await history.snapshot(owner, id);
      await delay(5);
    }
    const older = await history.snapshot(owner, id);
    await delay(5);
    if (format === "rich_text" || format === "markdown") {
      const doc = new Doc();
      applyUpdate(doc, unb64(initial.update));
      if (format === "rich_text") {
        const runtime = new YjsDocument(doc);
        await docs.exchange(owner, id, {
          update: b64(runtime.editText(blockId, 3, 1, "三")),
        });
        await docs.exchange(owner, id, {
          update: b64(
            runtime.execute({
              type: "resizeColumn",
              tableId: table.id,
              id: table.columns[0]!.id,
              size: 320,
            }),
          ),
        });
        runtime.destroy();
      } else {
        const text = doc.getText("markdown");
        const updates: Uint8Array[] = [];
        doc.on("update", (bytes) => updates.push(bytes));
        doc.transact(() => {
          const at = text.toString().indexOf("一");
          text.delete(at, 1);
          text.insert(at, "三");
          text.insert(text.length, "\n新增检查项。");
        });
        await docs.exchange(owner, id, { update: b64(updates[0]!) });
        for (let i = 0; i < 819; i++) await history.snapshot(owner, id);
      }
      doc.destroy();
    }
    await editSurface(true);
    if (format === "rich_text") {
      // Only one retained version, with new commits after that snapshot.
      await page.goto(origin + "/#/r/" + id);
      await page
        .getByRole("button", { name: "查看历史记录", exact: true })
        .click();
      await check.first().waitFor();
      assert.equal(await check.count(), 1);
      await check.first().check();
      await records.getByText("与当前文档对比").click();
      await dialog.getByText("当前文档（已同步）").waitFor();
      assert.equal(
        await dialog.locator(".comparison-line ins").innerText(),
        "三",
      );
      await page.screenshot({ path: resolve(output, "only-version.png") });
      await close();
      assert.equal((await history.versions(owner, id)).items.length, 1);
      await page
        .locator(".modal:has(.document-records) > header button")
        .click();
    }
    await history.snapshot(owner, id);
    const state = async () => ({
      sequence: await db
        .selectFrom("document_states")
        .select("seq")
        .where("resource_id", "=", id)
        .executeTakeFirstOrThrow(),
      count: (
        await db
          .selectFrom("document_versions")
          .select("id")
          .where("resource_id", "=", id)
          .execute()
      ).length,
      archived: (
        await db
          .selectFrom("document_version_archives")
          .select("id")
          .where("resource_id", "=", id)
          .execute()
      ).length,
      comments: (await db.selectFrom("comments").select("id").execute()).length,
      writes: updates.length,
    });
    if (format === "markdown") {
      // A concurrent worker may commit a batch before the manual pump.
      // Wait for the actual retained set before selecting across pages.
      for (let n = 0; n < 100 && (await state()).archived < 81; n++) {
        await retainDocumentHistory(db, id);
        await delay(25);
      }
      assert.equal((await state()).archived, 81);
      const first = await history.versions(owner, id);
      assert.deepEqual(
        (await history.versions(owner, id, first.nextCursor!)).items.map(
          (row) => row.id,
        ),
        [older.id],
      );
    }
    await page.goto(origin + "/#/r/" + id);
    await page
      .getByRole("button", { name: "查看历史记录", exact: true })
      .click();
    await check.first().waitFor();
    const before = await state();
    await check.first().check();
    assert(await compare.isDisabled());
    if (format === "markdown") {
      await records.getByText("加载更多", { exact: true }).click();
      await check.nth(100).waitFor();
    }
    await check.last().check();
    if (format === "markdown") assert(await check.nth(1).isDisabled());

    if (format === "rich_text")
      await page.screenshot({ path: resolve(output, "history.png") });
    await compare.click();
    await dialog.locator(".comparison-headings").waitFor();
    assert.equal(await dialog.locator(":scope > footer").count(), 0);
    if (format === "rich_text" || format === "markdown") {
      assert.equal(
        await dialog.locator(".comparison-line del").innerText(),
        "一",
      );
      assert.equal(
        await dialog.locator(".comparison-line ins").innerText(),
        "三",
      );
      await page.screenshot({ path: resolve(output, format + ".png") });
      if (format === "markdown") {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => {
          document.documentElement.dataset.theme = "dark";
        });
        await page.screenshot({ path: resolve(output, "narrow-dark.png") });
        assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
        await page.evaluate(() => {
          document.documentElement.dataset.theme = "light";
        });
        await page.setViewportSize({ width: 1440, height: 900 });
      }
      await dialog.getByText("原始快照", { exact: true }).click();
      await dialog
        .locator(".version-preview")
        .first()
        .getByText(/计划周一发布/)
        .first()
        .waitFor();
      await dialog
        .locator(".version-preview")
        .last()
        .getByText(/计划周三发布/)
        .first()
        .waitFor();
    } else {
      assert.equal(await dialog.locator(".comparison-lines").count(), 0);
      await dialog.locator(".surface-editor").nth(1).waitFor();
      await page.waitForFunction(() =>
        [
          ...document.querySelectorAll(".comparison-originals .surface-editor"),
        ].every((el) => el.querySelector("canvas,svg")),
      );
      const changes = dialog.locator(".surface-changes button[aria-pressed]");
      await changes.first().waitFor();
      console.log(format, await changes.allTextContents());
      if (format === "canvas") {
        assert.equal(await changes.count(), 3);
        assert.match(await changes.nth(1).innerText(), /删除/);
      } else if (format === "spreadsheet") {
        assert.equal(await changes.count(), 2);
        assert.match((await changes.first().textContent()) ?? "", /B2.*32.*56/);
        assert.match(await changes.last().innerText(), /C41/);
      } else {
        assert.match(await changes.last().innerText(), /上线检查/);
      }
      await delay(500);
      await page.screenshot({ path: resolve(output, format + "-first.png") });
      await changes.last().click();
      assert.equal(await changes.last().getAttribute("aria-pressed"), "true");
      await delay(500);
    }
    await page.screenshot({ path: resolve(output, format + "-originals.png") });
    await close();
    await check.first().uncheck();
    await records.getByText("与当前文档对比").click();
    await dialog.getByText("当前文档（已同步）").waitFor();
    if (format === "rich_text" || format === "markdown") {
      assert.equal(
        await dialog.locator(".comparison-line ins").innerText(),
        "三",
      );
    } else {
      await dialog
        .locator(".surface-changes button[aria-pressed]")
        .first()
        .waitFor();
    }
    await close();
    await check.first().check();
    if (format === "markdown") {
      const url = "**/versions/" + older.id;
      await page.route(
        url,
        (route) =>
          route.fulfill({ status: 404, json: { message: "快照不可用" } }),
        { times: 1 },
      );
      await compare.click();
      await dialog.getByText("快照不可用").waitFor();
      assert.equal(await dialog.locator(".comparison-headings").count(), 0);
      await dialog.getByText("重试").click();
      await dialog.locator(".comparison-lines").waitFor();
      await close();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(
        url,
        async (route) => {
          const response = await route.fetch();
          await gate;
          await route.fulfill({ response }).catch(() => {});
        },
        { times: 1 },
      );
      const pending = page.waitForRequest(url);
      await compare.click();
      await pending;
      await close();
      await check.last().uncheck();
      await check.nth(1).check();
      await compare.click();
      await dialog.getByText("正文文字没有变化。").waitFor();
      release();
      await delay(300);
      assert.equal(await dialog.locator(".comparison-lines").count(), 0);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      await records.getByText("清空", { exact: true }).click();
      assert.equal(await records.locator("input:checked").count(), 0);
      await records
        .getByRole("button", { name: "查看", exact: true })
        .first()
        .click();
      await page
        .locator(".version-preview-dialog")
        .getByText(/计划周三发布/)
        .first()
        .waitFor();
      await page
        .locator(".version-preview-dialog")
        .getByText("回滚到此版本")
        .waitFor();
      await page.locator(".version-preview-dialog > header button").click();
    }
    assert.deepEqual(await state(), before);
    if (format === "markdown") {
      const saved = page.waitForResponse(
        (res) =>
          res.url().endsWith("/versions") && res.request().method() === "POST",
      );
      await records.getByText("保存当前快照").click();
      assert.equal((await saved).status(), 200);
      await check.first().waitFor();
    }
    if (format === "rich_text") {
      const peer = await context.newPage();
      peer.setDefaultTimeout(15000);
      peer.on("pageerror", (error) => errors.push(error.message));
      peer.on("websocket", (socket) =>
        socket.on("framesent", ({ payload }) => {
          if (String(payload).includes('"type":"update"'))
            updates.push(socket.url());
        }),
      );
      await peer.goto(origin + "/#/r/" + id);
      await peer
        .locator(".sk-editable")
        .getByText(/计划周三发布/)
        .first()
        .waitFor();
      const preview = page.locator(".version-preview-dialog");
      const restore = preview.locator("footer > button.primary");
      const bubble = page.locator(".ant-popconfirm:visible");
      const confirm = bubble.getByRole("button", { name: "回滚到此版本" });
      const url = "**/versions/" + older.id + "/restore";
      let posts = 0;
      page.on("request", (request) => {
        if (request.url().endsWith("/restore")) posts++;
      });
      await records
        .getByRole("button", { name: "查看", exact: true })
        .last()
        .click();
      await restore.click();
      await confirm.waitFor();
      await delay(300);
      await page.screenshot({ path: resolve(output, "restore.png") });
      await bubble.getByRole("button", { name: /取.*消/ }).click();
      await bubble.waitFor({ state: "hidden" });
      assert.equal(posts, 0);
      assert.deepEqual(await state(), before);
      await page.route(
        url,
        (route) =>
          route.fulfill({
            status: 409,
            json: { message: "预览后已变化" },
          }),
        { times: 1 },
      );
      await restore.click();
      await confirm.click();
      await page.locator(".feedback-error").first().waitFor();
      assert.equal(await page.locator(".feedback-error").count(), 1);
      assert.equal(posts, 1);
      await bubble.waitFor({ state: "hidden" });
      await restore.click();
      const restored = page.waitForResponse(url);
      await confirm.click();
      assert.equal((await restored).status(), 200);
      await records.waitFor({ state: "detached" });
      for (const replica of [page, peer]) {
        await replica
          .locator(".sk-editable")
          .getByText(/计划周一发布/)
          .first()
          .waitFor();
      }
      if (process.env.DOCA_QA_IDLE === "1") {
        const restoredState = await state();
        await peer.setViewportSize({ width: 1100, height: 700 });
        await peer.locator(".sk-editable td").first().click();
        await peer.mouse.wheel(0, 300);
        await delay(60000);
        assert.deepEqual(await state(), restoredState);
        console.log("PASS idle after restore", restoredState);
      }
      await peer.close();
      assert.equal(posts, 2);
      assert.equal((await state()).sequence.seq, before.sequence.seq + 1);
      assert.equal((await state()).writes, before.writes);
    } else {
      await page
        .locator(".modal:has(.document-records) > header button")
        .click();
    }
    console.log("PASS", format, before);
    assert.deepEqual(errors, []);
  }
} catch (error) {
  await page
    .screenshot({ path: resolve(output, "failure.png") })
    .catch(() => {});
  console.error(errors);
  throw error;
} finally {
  await browser.close();
  await app.close();
  await db.destroy();
}
