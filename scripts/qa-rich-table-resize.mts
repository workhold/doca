import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium, webkit } from "playwright-core";
import { build, preview } from "vite";

import { prismjsLanguageEsm } from "../apps/web/prismjs-language-esm";

type Table = { columns: { width: number }[]; children: { height?: number }[] };
declare global {
  interface Window {
    resizeTest: {
      state(): { updates: number; echoes: number; table: Table; peer: Table };
      undo(): void;
      readOnly(): void;
    };
    lastPointer: number;
  }
}

const root = resolve(import.meta.dirname, "../tests/fixtures");
const outDir = resolve(root, "../../artifacts/verification/rich-table-resize/browser");
const config = { root, configFile: false as const, logLevel: "warn" as const };
await build({
  ...config,
  plugins: [prismjsLanguageEsm()],
  build: {
    outDir,
    emptyOutDir: true,
    rolldownOptions: { input: resolve(root, "rich-table-resize.html") },
  },
});
const server = await preview({
  ...config,
  build: { outDir },
  preview: { host: "127.0.0.1", port: 0 },
});
try {
  const address = server.httpServer.address();
  assert(address && typeof address === "object");
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage();
      const errors: Error[] = [];
      page.on("pageerror", (error) => {
        console.error(error);
        errors.push(error);
      });
      await page.addInitScript(() =>
        document.addEventListener(
          "pointerdown",
          (event) => {
            window.lastPointer = event.pointerId;
          },
          true,
        ),
      );
      await page.goto(`http://127.0.0.1:${address.port}/rich-table-resize.html`);
      await page.locator(".is-large-document .sk-table-boundary.is-row").first().waitFor();
      const state = () => page.evaluate(() => window.resizeTest.state());
      const frame = () =>
        page.evaluate(
          () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
        );
      const cell = page.locator(".sk-table-block td").first();
      const box = async (item: typeof cell) => {
        const rect = await item.boundingBox();
        assert(rect);
        return rect;
      };
      const initial = await state();
      assert.equal(initial.updates, 0);
      for (const axis of ["column", "row"]) {
        const handle = page.locator(".sk-table-boundary.is-" + axis).first();
        const column = axis === "column";
        const dim = column ? "width" : "height";
        const start = await box(cell);
        const boundary = await box(handle);
        const x = column ? boundary.x + boundary.width / 2 : start.x + 55;
        const y = column ? start.y + 20 : boundary.y + boundary.height / 2;
        const move = (delta: number) => page.mouse.move(x + (column ? delta : 0), y + (column ? 0 : delta));
        const before = await state();
        await move(0);
        await page.mouse.down();

        for (const delta of [24, 52, 38]) {
          await move(delta);
          await frame();
          const current = await box(cell);
          const line = await box(handle);
          assert(Math.abs(current[dim] - start[dim] - delta) <= 1);
          assert(Math.abs((column ? line.x - boundary.x : line.y - boundary.y) - delta) <= 1);
        }
        const held = await state();
        console.log(engine.name(), axis, "writes during three previews", held.updates - before.updates);
        assert.equal(held.updates, before.updates);
        assert.deepEqual(held, before);
        await move(62);
        if (!column) await frame();
        await page.mouse.up();
        await frame();
        const after = await state();
        assert.equal(after.updates, before.updates + 1);
        assert.equal(after.echoes, 0);
        assert.deepEqual(after.table, after.peer);
        assert.equal(
          column ? after.table.columns[0].width : after.table.children[0].height,
          Math.round(start[dim]) + 62,
        );
        assert(Math.abs((await box(cell))[dim] - start[dim] - 62) <= 1);
        const finalLine = await box(handle);
        assert(Math.abs((column ? finalLine.x - boundary.x : finalLine.y - boundary.y) - 62) <= 1);
        await page.evaluate(() => window.resizeTest.undo());
        await frame();
        const undone = await state();
        assert.deepEqual(undone.table, initial.table);
        assert.deepEqual(undone.peer, initial.table);
        for (const event of ["pointercancel", "lostpointercapture", "click"]) {
          await move(0);
          await page.mouse.down();
          if (event !== "click") {
            await move(column ? -190 : 30);
            await frame();
            if (column) assert.equal((await box(cell)).width, 72);
            await handle.dispatchEvent(event, {
              pointerId: await page.evaluate(() => window.lastPointer),
            });
          }
          await page.mouse.up();
          await frame();
          assert.deepEqual(await state(), undone);
          assert.equal((await box(cell))[dim], start[dim]);
        }
      }
      // Losing edit access during a drag must also undo the transient geometry.
      const rect = await box(cell);
      const beforeReadOnly = await state();
      await page.mouse.move(rect.x + rect.width - 1, rect.y + 20);
      await page.mouse.down();
      await page.mouse.move(rect.x + rect.width + 50, rect.y + 20);
      await frame();
      assert((await box(cell)).width > rect.width);
      await page.evaluate(() => window.resizeTest.readOnly());
      await page.locator(".sk-editor.is-readonly").waitFor();
      assert.equal(await page.locator(".sk-table-boundary:visible").count(), 0);
      await page.mouse.up();
      await frame();
      assert.equal((await box(cell)).width, rect.width);
      assert.deepEqual(await state(), beforeReadOnly);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
