// Isolated native UI regression: never uses user documents or a user database.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { createServer } from "vite";
import { chromium, webkit, type Page } from "playwright-core";
import type { SpreadsheetEditorHandle } from "@smartdoca/sheet";
import { openTestDatabase } from "../tests/database.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";

const builtWeb = process.env.DOCA_QA_BUILT_WEB === "1";
const webRoot = resolve(process.env.DOCA_QA_WEB_ROOT ?? "apps/web/dist");
assert(
  !builtWeb || !process.env.DOCA_QA_SHEET_ENTRY,
  "Built Web must use its installed npm package",
);
const installedVersion = JSON.parse(
  await readFile("node_modules/@smartdoca/sheet/package.json", "utf8"),
).version;
const expectedVersion = JSON.parse(await readFile("package.json", "utf8"))
  .dependencies["@smartdoca/sheet"];
assert.equal(installedVersion, expectedVersion);
const output = resolve(
  process.env.DOCA_QA_OUTPUT ?? "artifacts/verification/sheet-edit-freeze",
);
assert(output.startsWith(resolve("artifacts") + sep));
await mkdir(output, { recursive: true });
await rm(join(output, "result.json"), { force: true });
const temporary = await mkdtemp(join(tmpdir(), "doca-edit-freeze-"));
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root: temporary } },
});
const { createApp } = await import("../apps/server/src/app/create-app.js");
const { storageRuntime } =
  await import("../apps/server/src/adapters/storage.js");
const port = Number(process.env.DOCA_QA_PORT ?? 39829),
  origin = `http://127.0.0.1:${port}`;
const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
const password = "isolated-freeze-edit-2026";
const owner = {
  ...(await createUser(
    db,
    { login: "editqa", displayName: "Edit QA", password },
    { bootstrap: true },
  )),
  admin: 1,
};
const content = createContent(db);
const app = await createApp(db, {
  origin,
  ...(builtWeb ? { staticDirectory: webRoot } : {}),
  storage: storageRuntime(),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
await app.listen({ host: "127.0.0.1", port: builtWeb ? port : 0 });
const address = app.server.address();
assert(address && typeof address !== "string");
const web = builtWeb
  ? undefined
  : await createServer({
      configFile: resolve("apps/web/vite.config.ts"),
      cacheDir: join(output, "vite-cache"),
      ...(process.env.DOCA_QA_SHEET_ENTRY
        ? {
            resolve: {
              alias: [
                {
                  find: /^@smartdoca\/sheet$/,
                  replacement: resolve(process.env.DOCA_QA_SHEET_ENTRY),
                },
              ],
            },
          }
        : {}),
      plugins: [
        {
          name: "qa-sheet-handle",
          enforce: "pre",
          transform(source, id) {
            if (
              id
                .split("?")[0]
                ?.endsWith("/features/documents/spreadsheet-editor.tsx")
            )
              return source.replace(
                "onReady={setHandle}",
                "onReady={h => { (window as any).__qaSheet = h; setHandle(h); }}",
              );
          },
        },
      ],
      server: {
        host: "127.0.0.1",
        port,
        strictPort: true,
        hmr: false,
        proxy: {
          "/api": { target: `http://127.0.0.1:${address.port}`, ws: true },
        },
      },
    });
await web?.listen();
const browser =
  process.env.DOCA_QA_BROWSER === "webkit"
    ? await webkit.launch()
    : await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
});
await context.addInitScript("window.__name = value => value");
const page = await context.newPage();
const verifySave = process.env.DOCA_QA_SAVE_SHORTCUT === "1";
let holdAck = false;
const held: (() => void)[] = [];
if (verifySave) {
  await page.routeWebSocket("**/api/v1/ws", (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (holdAck && JSON.parse(message.toString()).type === "ack")
        held.push(() => socket.send(message));
      else socket.send(message);
    });
  });
}
const errors: string[] = [],
  checks: unknown[] = [];
let passed = false;
page.on("pageerror", (error) => errors.push(error.message));

async function waitForSheet(page: Page) {
  await page.locator(".uos-editor__select-all").waitFor();
  if (builtWeb) {
    // Observe the shipped React ref; all operations below use the public handle.
    await page.waitForFunction(() => {
      const root = document.querySelector(".sheet-document .uos-editor");
      if (!root) return false;
      const key = Object.keys(root).find((key) => key.startsWith("__reactFiber$"));
      let fiber = key ? (root as any)[key] : null;
      while (fiber) {
        const handle = (fiber.memoizedProps?.ref ?? fiber.ref)?.current;
        if (handle?.getRuntime) {
          (window as any).__qaSheet = handle;
          return !!handle.getRuntime()?.univerAPI.getActiveWorkbook();
        }
        fiber = fiber.return;
      }
      return false;
    });
  }
  await page.waitForFunction(
    () => !!(window as SheetWindow).__qaSheet?.getRuntime()?.univerAPI.getActiveWorkbook(),
  );
}

type SheetWindow = Window & { __qaSheet: SpreadsheetEditorHandle };

const gridSelector = 'canvas[id^="univer-sheet-main-canvas_"]';

async function verifySaveShortcut(sheetId: string, row: number, target: DOMRect) {
  const x = target.x + target.width / 2, y = target.y + target.height / 2;
  const toast = page.locator("#document-save-status .document-save-notice");
  const cloud = toast.filter({ hasText: "已保存到云端" });
  const draft = (text: string) => page.waitForFunction((value) =>
    (window as SheetWindow).__qaSheet.getNativeText()?.getState()?.text === value, text);
  await page.mouse.click(x, y);
  await page.keyboard.type("shortcut");
  await draft("shortcut");
  holdAck = true;
  await page.keyboard.press("ControlOrMeta+s");
  await toast.filter({ hasText: "正在保存" }).waitFor();
  assert.equal(await cloud.count(), 0);
  holdAck = false;
  for (const release of held.splice(0)) release();
  await cloud.waitFor();

  await page.mouse.click(x + 2 * target.width, y);
  await page.keyboard.type("=1+2");
  await draft("=1+2");
  await page.keyboard.press("ControlOrMeta+s");
  const matches = () => page.waitForFunction(({ sheetId, row }) => {
    const sheet = (window as SheetWindow).__qaSheet.getRuntime()?.univerAPI
      .getActiveWorkbook()?.getWorkbook?.()?.getSheetBySheetId(sheetId);
    return sheet?.getCellRaw(row, 0)?.v === "shortcut" &&
      sheet.getCellRaw(row, 2)?.f === "=1+2";
  }, { sheetId, row });
  await matches();
  await cloud.waitFor();
  await page.reload();
  await waitForSheet(page);
  await matches();
}

async function verifyOfficeShortcuts(sheetId: string, row: number, target: DOMRect) {
  const x = target.x + target.width / 2, y = target.y + target.height / 2;
  const expectValue = (row: number, column: number, value: string) =>
    page.waitForFunction(({ sheetId, row, column, value }) =>
      (window as SheetWindow).__qaSheet.getRuntime()?.univerAPI
        .getActiveWorkbook()?.getWorkbook?.()?.getSheetBySheetId(sheetId)
        ?.getCellRaw(row, column)?.v === value, { sheetId, row, column, value });
  await page.mouse.click(x + target.width, y);
  await page.keyboard.press("ControlOrMeta+r");
  await expectValue(row, 1, "shortcut");
  await page.mouse.click(x, y + target.height);
  await page.keyboard.press("ControlOrMeta+d");
  await expectValue(row + 1, 0, "shortcut");
  await page.keyboard.press("ControlOrMeta+z");
  await expectValue(row + 1, 0, "Row " + (row + 2));
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+z" : "Control+y");
  await expectValue(row + 1, 0, "shortcut");
  await page.mouse.click(x, y);
  await page.keyboard.press("ControlOrMeta+/");
  await page.locator(".office-shortcuts").getByText("向右填充").waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+k");
  await page.locator(".uos-inline-insert-form input:focus").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".uos-inline-insert-form").waitFor({ state: "hidden" });
  // The link dialog starts a native draft. Cancel it and wait for grid mode
  // before invoking the grid's replace command.
  await page.locator('.uos-editor [data-u-comp="editor"]:focus').waitFor({ state: "attached" });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !(window as SheetWindow).__qaSheet.getNativeText()?.getState());
  await page.keyboard.press("ControlOrMeta+h");
  await page.locator('[role="dialog"]').filter({ hasText: "替换" }).locator("input:focus").waitFor();
  await page.keyboard.press("Escape");
}

async function verifyContextMenu(page: Page, sheetId: string, first: DOMRect, target: DOMRect) {
  const grid = await page.locator(gridSelector).boundingBox();
  assert(grid);
  const rowY = target.y + target.height / 2;
  const colX = first.x + first.width / 2;
  for (const [x, y, menu, startRow, endRow, startColumn, endColumn] of [
    [(grid.x + first.x) / 2, rowY, "删除选中行", 1, 1, 0, 29],
    [colX, (grid.y + first.y) / 2, "删除选中列", 0, 119, 0, 0],
    [colX, rowY, "选择性复制", 1, 1, 0, 0],
  ] as const) {
    await page.mouse.click(x, y, { button: "right" });
    const entry = page.getByText(menu, { exact: true });
    await entry.waitFor();
    assert.deepEqual(await page.evaluate((selector) => {
      const canvas = document.querySelector(selector);
      return {
        sheet: (window as SheetWindow).__qaSheet.getSelection(),
        browserSelectedCanvas: canvas && window.getSelection()?.containsNode(canvas, true),
      };
    }, gridSelector), {
      sheet: { sheetId, startRow, endRow, startColumn, endColumn },
      browserSelectedCanvas: false,
    }, menu);
    await page.mouse.click(colX, first.y + first.height / 2);
    await entry.waitFor({ state: "hidden" });
  }
}

async function verifyLineBreak(page: Page, sheetId: string, row: number, target: DOMRect) {
  const x = target.x + target.width / 2, y = target.y + target.height / 2;
  const lineBreak = page.getByRole("button", { name: "换行", exact: true });
  const wrap = page.getByRole("button", { name: "自动换行", exact: true });
  const draftText = (expected: string) => page.waitForFunction((text) =>
    (window as SheetWindow).__qaSheet.getNativeText()?.getState()?.text === text, expected);
  const committed = (expected: string) => page.waitForFunction(({ sheetId, row, text }) =>
    (window as SheetWindow).__qaSheet.getRuntime()?.univerAPI
      .getActiveWorkbook()?.getWorkbook?.()?.getSheetBySheetId(sheetId)
      ?.getCellRaw(row, 0)?.p?.body?.dataStream === text,
    { sheetId, row, text: expected });

  await page.mouse.dblclick(x, y);
  await draftText("Row 2");
  assert(await page.evaluate(() => (window as SheetWindow).__qaSheet.getNativeText()
    ?.selectRange({ startOffset: 3, endOffset: 3 })));
  await lineBreak.click();
  await draftText("Row\r 2");
  await page.keyboard.press("ControlOrMeta+z");
  await draftText("Row 2");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await draftText("Row\r 2");
  await page.keyboard.type("New");
  await draftText("Row\rNew 2");
  await page.keyboard.press("Enter");
  await committed("Row\rNew 2\r\n");
  await page.getByText(/已保存到云端$/).last().waitFor({ state: "attached" });
  await page.reload();
  await waitForSheet(page);
  await committed("Row\rNew 2\r\n");

  // Formula input keeps the text-only action disabled.
  await page.mouse.click(x + target.width * 2, y);
  await page.keyboard.type("=1+1");
  await page.waitForFunction(() => (window as SheetWindow).__qaSheet.getNativeText()?.getState()?.formula);
  await lineBreak.waitFor();
  assert(await lineBreak.isDisabled());
  await page.keyboard.press("Escape");
  await wrap.click();
  await page.waitForFunction(() => (window as SheetWindow).__qaSheet.getFormatState().style.tb === 3);
  await wrap.click();
  await page.waitForFunction(() => (window as SheetWindow).__qaSheet.getFormatState().style.tb !== 3);

  const mode = page.getByRole("combobox", { name: "文档模式" });
  await mode.click();
  await page.getByRole("option", { name: "阅读", exact: true }).click();
  await page.locator(".sheet-document.is-reading").waitFor();
  await page.mouse.dblclick(x, y);
  assert.equal(await lineBreak.count(), 0);
  assert.equal(await page.evaluate(() => (window as SheetWindow).__qaSheet.getNativeText()?.getState()), null);
}

try {
  const login = await context.request.post(origin + "/api/v1/auth/login", {
    headers: { origin },
    data: { login: "editqa", password },
  });
  assert.equal(login.status(), 200, await login.text());
  for (const [name, row, height, zoom] of [
    ["second-row", 1, 30, 1],
    ["scrolled", 20, 180, 1],
    ["unequal", 20, 15, 1],
    ["zoom-150", 20, 180, 1.5],
    ["zoom-50", 20, 180, 0.5],
  ] as const) {
    if (
      process.env.DOCA_QA_CASES &&
      !process.env.DOCA_QA_CASES.split(",").includes(name)
    )
      continue;
    const sheetId = "edit-sheet";
    const document = await content.create(owner, {
      kind: "document",
      format: "spreadsheet",
      title: "Edit " + name,
      initialContent: {
        id: "edit-workbook",
        name: "Frozen edit",
        appVersion: "0.25.1",
        locale: "zhCN",
        styles: {},
        sheetOrder: [sheetId],
        sheets: {
          [sheetId]: {
            id: sheetId,
            name: "Sheet1",
            rowCount: 120,
            columnCount: 30,
            defaultRowHeight: 30,
            defaultColumnWidth: 100,
            freeze: { startRow: 1, startColumn: 0, ySplit: 1, xSplit: 0 },
            rowData: { 0: { h: height, ia: 0 } },
            cellData: Object.fromEntries(
              Array.from({ length: 100 }, (_, r) => [
                r,
                { 0: { v: "Row " + (r + 1) }, 1: { v: "Other" } },
              ]),
            ),
          },
        },
      },
    });
    await page.goto(origin);
    await page.evaluate(
      ({ key, zoom }) =>
        localStorage.setItem(
          key,
          JSON.stringify({ version: 1, zoomRatio: zoom }),
        ),
      { key: `doca.sheet.zoom.v1:${owner.id}:${document.id}`, zoom },
    );
    await page.goto(origin + "/#/r/" + document.id);
    await waitForSheet(page);
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    await page
      .getByText(/已保存到云端$/)
      .last()
      .waitFor({ state: "attached" });
    await page.evaluate(
      ({ row }) => {
        const h = (window as any).__qaSheet,
          api = h.getRuntime().univerAPI;
        api
          .getActiveWorkbook()
          .getActiveSheet()
          .getRange(row, 0, 1, 1)
          .activate();
        (window as any).__qaCommands = [];
        api.onCommandExecuted((c: any) => {
          if (/scroll|edit-visible/.test(c.id))
            (window as any).__qaCommands.push(c);
        });
      },
      { row },
    );
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    const geometry = () =>
      page.evaluate(
        ({ row, sheetId }) => {
          const h = (window as any).__qaSheet;
          const rect = (r: number) =>
            h
              .getRangeRect(
                {
                  sheetId,
                  startRow: r,
                  endRow: r,
                  startColumn: 0,
                  endColumn: 0,
                },
                { allowOutside: true },
              )
              ?.toJSON();
          return {
            target: rect(row),
            frozen: rect(0),
            commands: (window as any).__qaCommands,
          };
        },
        { row, sheetId },
      );
    // Use native wheel input to place the selected cell at the frozen boundary.
    // The raw scroll-view command is not a public package setup API.
    for (let attempt = 0; attempt < 20; attempt++) {
      const position = await geometry();
      const gap = position.target.top - position.frozen.bottom;
      if (Math.abs(gap) <= 1) break;
      await page.mouse.move(
        position.frozen.x + 150 * zoom,
        position.frozen.bottom + 40 * zoom,
      );
      await page.mouse.wheel(0, Math.max(-300, Math.min(300, gap)));
      await page.waitForTimeout(60);
    }
    const before = await geometry();
    assert(
      Math.abs(before.target.top - before.frozen.bottom) <= 1,
      "target must start at frozen boundary: " + name,
    );
    const saved = () =>
      db
        .selectFrom("document_states")
        .select(["seq", "checkpoint"])
        .where("resource_id", "=", document.id)
        .executeTakeFirstOrThrow();
    const stateBeforeEditing = await saved();
    await page.mouse.dblclick(
      before.target.x + 40 * zoom,
      before.target.y + 10 * zoom,
    );
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    const after = await geometry();
    checks.push({ name, before, after });
    console.log(JSON.stringify({ name, before, after }));
    await page.screenshot({ path: join(output, name + ".png") });
    assert(
      after.target.top >= after.frozen.bottom - 1,
      "editing hides target under frozen pane: " + name,
    );
    await page.keyboard.press("Escape");
    assert.deepEqual(
      await saved(),
      stateBeforeEditing,
      "entering/cancelling a cell draft must not write content",
    );
    if (name === "zoom-50" && process.env.DOCA_QA_IDLE === "1") {
      await page.waitForTimeout(60000);
      assert.deepEqual(
        await saved(),
        stateBeforeEditing,
        "60 seconds idle must not write content",
      );
    }
    if (name === "second-row" && process.env.DOCA_QA_TOOLBAR === "1") {
      await page.getByText("换行", { exact: true }).click();
      await page.waitForFunction(
        () => (window as any).__qaSheet.getFormatState().style.tb === 3,
      );
      await page.getByText("合并", { exact: true }).click();
      await page
        .getByRole("menuitem", { name: "合并选区（保留内容）", exact: true })
        .waitFor();
      await page.keyboard.press("Escape");
    }
    if (name === "second-row" && process.env.DOCA_QA_POINTER_WRAP === "1") {
      await page.getByText(/已保存到云端$/).last().waitFor({ state: "attached" });
      const stateBeforeMenu = await saved();
      const { frozen, target } = await geometry();
      await verifyContextMenu(page, sheetId, frozen, target);
      assert.deepEqual(await saved(), stateBeforeMenu, "context menus must not write content");
      checks.push({ name: "context-menu", passed: true });
      await verifyLineBreak(page, sheetId, row, target);
      checks.push({ name: "line-break", passed: true });
    }
    if (name === "second-row" && verifySave) {
      await verifySaveShortcut(sheetId, row, before.target);
      await verifyOfficeShortcuts(sheetId, row, before.target);
      checks.push({ name: "office-shortcuts", passed: true });
      await page.getByText(/已保存到云端$/).last().waitFor({ state: "attached" });
      const afterSave = await saved();
      await page.keyboard.press("ControlOrMeta+s");
      await page.keyboard.press("ControlOrMeta+s");
      await page.locator("#document-save-status .document-save-notice").filter({ hasText: "已保存到云端" }).waitFor();
      await page.getByRole("combobox", { name: "文档模式" }).click();
      await page.getByRole("option", { name: "阅读", exact: true }).click();
      await page.locator(".sheet-document.is-reading").waitFor();
      await page.keyboard.press("ControlOrMeta+s");
      await page.locator("#document-save-status .document-save-notice").filter({ hasText: "阅读" }).waitFor();
      assert.deepEqual(await saved(), afterSave, "clean and read-only saves must not write");
      checks.push({ name: "save-shortcut", passed: true });
    }
  }
  assert.deepEqual(errors, []);
  passed = true;
} finally {
  await writeFile(
    join(output, "result.json"),
    JSON.stringify(
      { passed, installedVersion, browser: browser.browserType().name(), builtWeb, webRoot, checks, errors },
      null,
      2,
    ),
  );
  await browser.close();
  await web?.close();
  await app.close();
  await db.destroy();
  await rm(temporary, { recursive: true, force: true });
}
