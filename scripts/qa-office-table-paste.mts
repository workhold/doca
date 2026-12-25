// Production Web, actual host ACK/storage, synthetic accounts and workbooks only.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile, readdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, type Page } from "playwright-core";
import { projectExlsxWorkbook } from "@smartdoca/sheet/model";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";

const output = resolve(
  process.env.DOCA_QA_OUTPUT ?? "artifacts/verification/office-table-paste",
);
assert(output.startsWith(resolve("artifacts") + "/"));
await mkdir(output, { recursive: true });
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root: join(output, "files") } },
});
const { createApp } = await import("../apps/server/src/app/create-app.js");
const { storageRuntime } =
  await import("../apps/server/src/adapters/storage.js");
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const password = "isolated-office-paste-2026";
const owner = {
  ...(await createUser(
    db,
    { login: "officepasteqa", displayName: "Office paste QA", password },
    { bootstrap: true },
  )),
  admin: 1,
};
const port = Number(process.env.DOCA_QA_PORT ?? 39838),
  origin = `http://127.0.0.1:${port}`;
const app = await createApp(db, {
  origin,
  staticDirectory: resolve(process.argv[2] ?? "apps/web/dist"),
  storage: storageRuntime(),
  ai: {
    memory: { driver: "sqlite", url: ":memory:" },
    fetch: async () => {
      throw Error("No provider calls in paste QA");
    },
  },
});
await app.listen({ host: "127.0.0.1", port });
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: [
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
  ],
});
const context = await browser.newContext({
  viewport: { width: 1600, height: 1000 },
  permissions: ["clipboard-read", "clipboard-write"],
});
const checks: string[] = [],
  errors: string[] = [],
  files = () =>
    readdir(join(output, "files"), { recursive: true }).then(
      (paths) => paths.filter((path) => path.endsWith("/original")),
      (error) => {
        if (error.code === "ENOENT") return [];
        throw error;
      },
    );
const pass = (label: string) => {
  checks.push(label);
  console.log("PASS " + label);
};
const until = async (predicate: () => Promise<boolean>, label: string) => {
  for (let i = 0; i < 200; i++) {
    if (await predicate()) return;
    await delay(100);
  }
  throw Error("Timed out: " + label);
};
const request = async (path: string, data?: unknown) => {
  const r = await context.request.fetch(origin + "/api/v1" + path, {
    method: data ? "POST" : "GET",
    headers: { origin },
    data,
  });
  assert.equal(r.status(), 200, await r.text());
  return r.json();
};
const state = async (id: string) => {
  const data = await request(`/ai/resources/${id}/preview`);
  const value = await projectExlsxWorkbook({
    baseline: data.surface.baseline,
    update: new Uint8Array(Buffer.from(data.surface.update, "base64")),
    checkpointSeq: 0,
  });
  return value;
};
const open = async (id: string) => {
  const page = await context.newPage(),
    updates: unknown[] = [];

  page.on("pageerror", (e) => errors.push(e.message));
  page.on("websocket", (s) =>
    s.on("framesent", ({ payload }) => {
      try {
        const m = JSON.parse(String(payload));
        if (m.type === "update") updates.push(m);
      } catch {}
    }),
  );
  await page.goto(origin + "/#/r/" + id);
  await page.locator(".uos-editor__select-all").waitFor();
  await page
    .getByText(/(?:^| · |：|:)已保存到云端$/)
    .last()
    .waitFor({ state: "attached" });
  return { page, updates, id };
};
const fixture = () => {
  return createContent(db).create(owner, {
    kind: "document",
    format: "spreadsheet",
    title: "Office paste QA " + randomUUID(),
    initialContent: {
      id: randomUUID(),
      name: "Office paste QA",
      styles: {},
      sheetOrder: ["s"],
      sheets: {
        s: {
          id: "s",
          name: "隔离数据",
          rowCount: 100,
          columnCount: 10,
          defaultRowHeight: 26,
          defaultColumnWidth: 100,
          columnData: { 0: { w: 200 }, 3: { w: 180 } },
          cellData: {},
        },
      },
    },
  });
};
let current: Page | undefined;
try {
  await request("/auth/login", { login: "officepasteqa", password });
  const doc = await fixture();
  const peer = await open(doc.id);
  const { page, updates } = await open(doc.id);
  const originals = await files();
  current = page;
  const select = async (address: string) => {
    const name = page
      .locator(".uos-editor")
      .getByRole("textbox", { exact: true });
    await name.fill(address);
    await name.press("Enter");
  };
  const paste = async (html: string, text: string) =>
    page.evaluate(
      ({ html, text }) => {
        const dt = new DataTransfer();
        if (html) dt.setData("text/html", html);
        if (text) dt.setData("text/plain", text);
        const bytes = Uint8Array.from(
          atob(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          ),
          (c) => c.charCodeAt(0),
        );
        dt.items.add(new File([bytes], "preview.png", { type: "image/png" }));
        document.activeElement!.dispatchEvent(
          new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          }),
        );
      },
      { html, text },
    );
  await select("A1");
  await paste(
    '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><style>.xl65 {font-weight:700;color:#FF0000;background-color:#FFFF00;text-align:center}</style></head><body><!--StartFragment--><table><tr><td class="xl65">部门</td><td>数量</td></tr><tr><td>研发</td><td x:num="42">42</td></tr></table><!--EndFragment--></body></html>',
    "部门\t数量\r\n研发\t42",
  );
  const read = async () => (await state(doc.id)).sheets!.s!.cellData!;
  await until(async () => !!(await read())[0]?.[0], "first cell");
  const first = await state(doc.id);
  await writeFile(
    join(output, "workbook.json"),
    JSON.stringify(first, null, 2),
  );
  const cells = first.sheets!.s!.cellData!;
  assert.equal(cells[0]![0]!.v, "部门");
  assert.equal(cells[0]![1]!.v, "数量");
  assert.equal(cells[1]![0]!.v, "研发");
  assert.equal(cells[1]![1]!.v, 42);
  const style = cells[0]![0]!.s;
  assert(style && typeof style === "object");
  assert.equal(style.bl, 1);
  assert.equal(style.ht, 2);
  assert.equal(style.cl?.rgb, "rgb(255,0,0)");
  assert.equal(style.bg?.rgb, "rgb(255,255,0)");
  assert.equal(updates.length, 1);
  pass(
    "Excel HTML and PNG produced one editable, formatted range with a numeric value",
  );
  await page
    .locator(".uos-editor")
    .getByRole("button", { name: "撤销", exact: true })
    .click();
  await until(
    async () => !(await read())[0]?.[0]?.v && !(await read())[1]?.[1]?.v,
    "undo range",
  );
  await page
    .locator(".uos-editor")
    .getByRole("button", { name: "重做", exact: true })
    .click();
  await until(async () => (await read())[1]?.[1]?.v === 42, "redo range");
  pass("One undo and redo restored the range on the server");
  await select("A4");
  await paste(
    '<table class="MsoTableGrid"><tr><td style="font-style:italic">单元格</td><td>Word</td></tr></table>',
    "单元格\tWord",
  );
  await until(async () => (await read())[3]?.[1]?.v === "Word", "Word table");
  const italic = (await read())[3]?.[0]?.s;
  assert(italic && typeof italic === "object" && italic.it === 1);
  await select("A6");
  await paste("<table><tr><td>单格</td></tr></table>", "单格");
  await until(async () => (await read())[5]?.[0]?.v === "单格", "single cell");
  pass(
    "Word-style table without Excel metadata and a single cell both beat the preview",
  );
  await select("A8");
  await paste("", "A\tB\r\nC\t<literal>\r\n");
  await until(
    async () => (await read())[8]?.[1]?.v === "<literal>",
    "TSV with literal text",
  );
  assert.equal((await read())[7]?.[0]?.v, "A");
  pass("Tabular text with no HTML stayed editable");
  const writeClipboard = (text: string, html?: string) =>
    page.evaluate(
      async ({ text, html }) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 2;
        const png = await new Promise<Blob>((resolve) =>
          canvas.toBlob((blob) => resolve(blob!)),
        );
        const data: Record<string, Blob> = {
          "image/png": png,
          "text/plain": new Blob([text], { type: "text/plain" }),
        };
        if (html) data["text/html"] = new Blob([html], { type: "text/html" });
        await navigator.clipboard.write([new ClipboardItem(data)]);
      },
      { text, html },
    );
  await select("D1");
  await writeClipboard(
    "Office\t\nA\tB",
    '<table><tr><td colspan="2" style="background-color: #00ffff">Office</td></tr><tr><td>A</td><td>B</td></tr></table>',
  );
  await page.keyboard.press("ControlOrMeta+v");
  await until(
    async () => (await read())[1]?.[4]?.v === "B",
    "browser keyboard paste",
  );
  const merged = (await state(doc.id)).sheets!.s!.mergeData!;
  assert(
    merged.some(
      (m) =>
        m.startRow === 0 &&
        m.endRow === 0 &&
        m.startColumn === 3 &&
        m.endColumn === 4,
    ),
  );
  pass("Browser keyboard paste preserved the merged header");
  await writeClipboard("Menu\tPaste");
  const corner = await page.locator(".uos-editor__select-all").boundingBox();
  assert(corner);
  // Open the sheet menu in D5 to exercise the asynchronous ClipboardItem path.
  await page.mouse.click(
    corner.x + corner.width + 485,
    corner.y + corner.height + 115,
    { button: "right" },
  );
  await page.getByText("粘贴", { exact: true }).last().click();
  await until(async () => (await read())[4]?.[4]?.v === "Paste", "menu paste");
  assert.equal((await read())[4]?.[3]?.v, "Menu");
  pass("Context menu paste prioritized text cells over the PNG");
  await select("D2");
  await page.keyboard.press("ControlOrMeta+c");
  await until(
    async () =>
      (await page.evaluate(() => navigator.clipboard.readText())).trim() ===
      "A",
    "internal copy",
  );
  await select("D4");
  await page.keyboard.press("ControlOrMeta+v");
  await until(async () => (await read())[3]?.[3]?.v === "A", "internal paste");
  pass("Sheet-to-Sheet copy and paste still work");
  await page.reload();
  await page.locator(".uos-editor__select-all").waitFor();
  await page
    .locator("#document-live-info")
    .getByText("已保存到云端", { exact: true })
    .waitFor({ state: "attached" });
  assert.deepEqual((await read())[0]?.[0]?.s, style);
  assert.equal(peer.updates.length, 0);
  assert.deepEqual(await files(), originals);
  await page.screenshot({ path: join(output, "cells.png") });
  pass("Formatting survived reload with no upload or peer echo");
  await select("A11");
  await paste('<table><tr><td><img alt="chart"></td></tr></table>', "");
  await until(
    async () => (await files()).length === originals.length + 1,
    "image upload",
  );
  await page.getByText("资源已插入", { exact: true }).waitFor();
  await page.keyboard.press("Enter");
  await until(async () => !!(await read())[10]?.[0]?.p, "image cell");
  pass("An image without cell data still became an inline image");
  assert.deepEqual(errors, []);
  await writeFile(join(output, "checks.json"), JSON.stringify(checks, null, 2));
} catch (error) {
  await current
    ?.screenshot({ path: join(output, "failure.png") })
    .catch(() => {});
  await writeFile(
    join(output, "failure.json"),
    JSON.stringify(
      { checks, errors, error: String(error), stack: (error as Error).stack },
      null,
      2,
    ),
  );
  throw error;
} finally {
  await browser.close();
  await app.close();
  await db.destroy();
}
