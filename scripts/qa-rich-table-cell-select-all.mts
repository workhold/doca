import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium, webkit } from "playwright-core";
import { build, preview } from "vite";
import { prismjsLanguageEsm } from "../apps/web/prismjs-language-esm";

declare global {
  interface Window {
    cellTest: {
      selection(): import("slate").Range | null;
      state(): { updates: number; echoes: number; local: unknown[]; peer: unknown[] };
      undo(): void;
    };
  }
}

const root = resolve(import.meta.dirname, "../tests/fixtures");
const outDir = resolve(root, "../../artifacts/verification/rich-table-cell-select-all/browser");
const file = "rich-table-cell-select-all.html";
const config = { root, configFile: false as const, logLevel: "warn" as const };
await build({
  ...config,
  plugins: [prismjsLanguageEsm()],
  build: { outDir, emptyOutDir: true, rolldownOptions: { input: resolve(root, file) } },
});
const server = await preview({ ...config, build: { outDir }, preview: { host: "127.0.0.1", port: 0 } });
try {
  const address = server.httpServer.address();
  assert(address && typeof address === "object");
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage();
      const errors: Error[] = [];
      page.on("pageerror", (error) => errors.push(error));
      await page.goto(`http://127.0.0.1:${address.port}/${file}`);
      const cells = page.locator(".sk-table-block tr").last().locator("td");
      const middle = cells.nth(1);
      await middle.waitFor();
      const state = () => page.evaluate(() => window.cellTest.state());
      const selection = () => page.evaluate(() => window.cellTest.selection());
      // Inspect the editor's copy event without touching the system clipboard.
      const copy = () =>
        page.evaluate(() => {
          const data = new DataTransfer();
          document.activeElement!.dispatchEvent(
            new ClipboardEvent("copy", {
              bubbles: true,
              cancelable: true,
              clipboardData: data,
            }),
          );
          return { text: data.getData("text/plain"), blocks: data.getData("application/x-slate-kit-blocks") };
        });
      const initial = await state();
      assert.equal(initial.updates, 0);
      const frame = () =>
        page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        );
      const tools = page.locator(".sk-table-tools");
      const assertRectangle = async (count: number, released: boolean) => {
        await frame();
        assert.equal(await page.locator("td.is-cell-selected").count(), count);
        assert.equal(await page.evaluate(() => window.getSelection()?.isCollapsed), true);
        assert.equal(await selection(), null);
        assert.equal(await page.locator(".sk-floating.is-visible").count(), 0);
        assert.equal(await tools.isVisible(), released);
      };
      const left = await cells.first().boundingBox();
      const right = await cells.last().boundingBox();
      assert(left && right);
      const y = left.y + left.height / 2;
      await page.mouse.move(left.x + 18, y);
      await page.mouse.down();
      await page.mouse.move(right.x + 20, y, { steps: 10 });
      await page.mouse.move(right.x + 60, y + 6, { steps: 5 });
      await assertRectangle(3, false);
      await page.mouse.move(right.x - 20, y, { steps: 4 });
      await assertRectangle(2, false);
      await page.mouse.up();
      await assertRectangle(2, true);
      assert.equal(
        await cells.last().evaluate((cell) => getComputedStyle(cell, "::selection").backgroundColor),
        "rgba(0, 0, 0, 0)",
      );
      await page.screenshot({ path: resolve(outDir, "..", engine.name() + "-cells.png") });
      assert.equal((await copy()).text, "Left\t第一段加粗第二段");
      await page.mouse.move(right.x + 18, y);
      await page.mouse.down();
      await page.mouse.move(right.x + 70, y, { steps: 5 });
      await page.mouse.up();
      await assertRectangle(1, true);
      await middle.getByText("第二段", { exact: true }).last().click();
      await frame();
      await page.keyboard.down("Shift");
      await page.keyboard.down("ArrowLeft");
      await page.waitForFunction(
        () => {
          const range = window.cellTest.selection();
          return range && range.anchor.offset !== range.focus.offset;
        },
        undefined,
        { timeout: 3000 },
      );
      assert.equal(await tools.isVisible(), false);
      assert.equal(await page.locator(".sk-floating.is-visible").count(), 0);
      await page.keyboard.up("ArrowLeft");
      await page.keyboard.up("Shift");
      await page.locator(".sk-floating.is-visible").waitFor({ timeout: 3000 });
      assert.equal(await page.evaluate(() => window.getSelection()?.toString().length), 1);
      assert.deepEqual(await state(), initial);
      const start = { path: [1, 1, 1, 0, 0], offset: 0 };
      const end = { path: [1, 1, 1, 1, 0], offset: 3 };
      await middle.getByText("第二段", { exact: true }).last().click();
      await page.keyboard.press("Shift+ArrowLeft");
      await page.keyboard.press("Control+a");
      assert.deepEqual(await selection(), { anchor: start, focus: end });
      await page.keyboard.press("Meta+a");
      assert.deepEqual(await selection(), { anchor: start, focus: end });
      assert.equal(
        await page.evaluate(() => getSelection()?.toString().replace(/\s/g, "")),
        "第一段加粗第二段",
      );
      if (process.env.CHECK_IDLE && engine === chromium) await page.waitForTimeout(60_000);
      const copied = await copy();
      assert.equal(copied.text, "第一段加粗\n第二段");
      const { blocks } = JSON.parse(copied.blocks);
      assert.deepEqual(
        blocks.map((block: { type: string }) => block.type),
        ["paragraph", "paragraph"],
      );
      assert.equal(blocks[0].children[1].bold, true);
      await cells.first().getByText("Left", { exact: true }).last().click();
      await page.keyboard.press("Meta+a");
      assert.equal((await copy()).text, "Left");
      await cells.last().click();
      await page.keyboard.press("Control+a");
      const empty = { path: [1, 1, 2, 0, 0], offset: 0 };
      assert.deepEqual(await selection(), { anchor: empty, focus: empty });
      await page.getByText("Before", { exact: true }).last().click();
      await page.keyboard.press("ControlOrMeta+a");
      assert.match((await copy()).text, /^Before[\s\S]*Left[\s\S]*After$/);
      await page.locator("input").first().click();
      await page.keyboard.press("ControlOrMeta+a");
      assert.deepEqual(
        await page.evaluate(() => {
          const input = document.activeElement as HTMLInputElement;
          return [input.selectionStart, input.selectionEnd];
        }),
        [0, 7],
      );
      await cells.first().click();
      await middle.click({ modifiers: ["Shift"] });
      await page.locator("td.is-cell-selected").first().waitFor();
      assert.match((await copy()).text, /^Left\t第一段加粗第二段$/);
      assert.deepEqual(await state(), initial);
      await middle.getByText("第二段", { exact: true }).last().click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("X");
      await page.waitForFunction(() => window.cellTest.state().updates > 0);
      assert.equal(await middle.innerText(), "X");
      assert.equal(await cells.first().innerText(), "Left");
      const edited = await state();
      assert.deepEqual(edited.local, edited.peer);
      assert.equal(edited.echoes, 0);
      await page.evaluate(() => window.cellTest.undo());
      const restored = await state();
      assert.deepEqual(restored.local, initial.local);
      assert.deepEqual(restored.peer, initial.peer);
      assert.deepEqual(errors, []);
      console.log(engine.name(), "passed cell selection, copy, replacement and undo");
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
