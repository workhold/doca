import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium, webkit } from "playwright-core";
import { build, preview } from "vite";
import { prismjsLanguageEsm } from "../apps/web/prismjs-language-esm";

type Block = { id: string; type: string; children: Block[] };
declare global {
  interface Window {
    mediaTest: {
      state(): { updates: number; echoes: number; previews: number; local: Block[]; peer: Block[]; editor: Block[]; selection: import("slate").Range | null };
      undo(): void;
      readonly(): void;
    };
  }
}
const root = resolve(import.meta.dirname, "../tests/fixtures");
const outDir = resolve(root, "../../artifacts/verification/rich-media-move/browser");
const file = "rich-media-move.html";
const config = { root, configFile: false as const, logLevel: "error" as const };
await build({
  ...config, plugins: [prismjsLanguageEsm()],
  build: { outDir, emptyOutDir: true, rolldownOptions: { input: resolve(root, file) } },
});
const server = await preview({ ...config, build: { outDir }, preview: { host: "127.0.0.1", port: 0 } });
try {
  const address = server.httpServer.address();
  assert(address && typeof address === "object");
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 1100 } });
      const errors: Error[] = [];
      page.on("pageerror", error => { errors.push(error); console.error(error); });
      page.setDefaultTimeout(5000);
      await page.goto(`http://127.0.0.1:${address.port}/${file}`);
      const block = (id: string) => page.locator(`[data-block-id="${id}"]`);
      const surfaces: Record<string, string> = { file: ".sk-attachment", photo: ".sk-image img", chart: ".sk-diagram-preview", mind: ".sk-diagram-figure" };
      const media = (id: string) => block(id).locator(surfaces[id]);
      const state = () => page.evaluate(() => window.mediaTest.state());
      const cells = (blocks: Block[]) => blocks.find(b => b.type === "table")!.children[1].children;
      const ids = (blocks: Block[]) => blocks.map(b => b.id);
      await media("file").waitFor();
      const initial = await state();
      const originals = [cells(initial.local)[0].children[1], cells(initial.local)[1].children[0], initial.local[1], initial.local[4]];
      const clipboard = (type: "copy" | "cut") => page.evaluate(type => {
        const data = new DataTransfer();
        document.activeElement!.dispatchEvent(new ClipboardEvent(type, { bubbles: true, cancelable: true, clipboardData: data }));
        return Object.fromEntries(Array.from(data.types, key => [key, data.getData(key)]));
      }, type);
      const mime = "application/x-slate-kit-blocks";
      for (const original of originals) {
        await media(original.id).click();
        await page.waitForFunction(() => document.activeElement?.matches(".sk-editable"));
        const copied = await clipboard("copy");
        assert.ok(copied[mime], `${original.id}: ${Object.keys(copied)}`);
        assert.deepEqual(JSON.parse(copied[mime]).blocks, [original]);
        assert.doesNotMatch(copied["text/html"] ?? "", /<table/i);
      }
      const check = async (updates: number) => {
        const value = await state();
        assert.equal(value.updates, updates);
        assert.equal(value.echoes, 0);
        assert.deepEqual(value.local, value.peer);
        assert.deepEqual(value.editor, value.local);
        return value.local;
      };
      const undo = async () => {
        const count = (await state()).updates;
        await page.evaluate(() => window.mediaTest.undo());
        assert.deepEqual(await check(count + 1), initial.local);
      };
      const paste = async (content: Record<string, string>) => page.evaluate(content => {
        const data = new DataTransfer();
        for (const [key, value] of Object.entries(content)) data.setData(key, value);
        document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
      }, content);
      if (process.env.CHECK_IDLE && engine === chromium) {
        await page.setViewportSize({ width: 1160, height: 800 });
        await page.mouse.wheel(0, 100);
        await page.waitForTimeout(60_000);
        await page.setViewportSize({ width: 1280, height: 1100 });
      }
      await check(0);
      // Use the headless Chromium clipboard for actual keyboard roundtrips.
      // WebKit's test uses event data to avoid writing to the OS clipboard.
      for (const original of originals) {
        const { updates } = await state();
        await media(original.id).click();
        const content = await clipboard("copy");
        if (engine === chromium) await page.keyboard.press("ControlOrMeta+c");
        await block("target").click();
        await page.waitForFunction(() => window.mediaTest.state().selection?.anchor.path.join(".") === "2.1.2.0.0");
        if (engine === chromium) await page.keyboard.press("ControlOrMeta+v");
        else await paste(content);
        await page.waitForFunction(before => window.mediaTest.state().updates > before, updates);
        const inserted = cells(await check(updates + 1))[2].children[1];
        assert.notEqual(inserted.id, original.id);
        if (original.type === "flowchart" || original.type === "mindmap") {
          // Diagram descendants also have their own fresh IDs.
          assert.equal(inserted.type, original.type);
        } else {
          assert.deepEqual({ ...inserted, id: original.id }, original);
        }
        await undo();
      }

      const beforeCut = (await state()).updates;
      await media("photo").click();
      assert.deepEqual(JSON.parse((await clipboard("cut"))[mime]).blocks, [originals[1]]);
      const emptied = cells(await check(beforeCut + 1))[1];
      assert.equal(emptied.children.length, 1);
      assert.equal(emptied.children[0].type, "paragraph");
      await undo();

      const start = async (id: string) => {
        const box = await media(id).boundingBox();
        assert(box);
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
      };
      const over = async (id: string, side: "before" | "after") => {
        const box = await block(id).boundingBox();
        assert(box);
        await page.mouse.move(box.x + box.width / 2, box.y + box.height * (side === "before" ? 0.25 : 0.75), { steps: 4 });
      };
      const marker = page.locator("[data-media-drop]");
      const preview = async (id: string, side: "before" | "after") => {
        await over(id, side);
        assert.equal(await marker.count(), 1, id);
        assert.equal(await block(id).getAttribute("data-media-drop"), side);
        assert.equal(await marker.evaluate(el => getComputedStyle(el, "::after").height), "3px");
      };
      const drop = async (from: string, target: string, side: "before" | "after") => {
        const before = await state();
        await start(from);
        await preview(target, side);
        await check(before.updates);
        await page.mouse.up();
        assert.equal(await marker.count(), 0);
        assert.equal((await state()).previews, before.previews);
        return check(before.updates + 1);
      };
      await media("file").click();
      await start("file");
      await preview("target", "before");
      await preview("target", "after");
      await page.screenshot({ path: resolve(outDir, engine.name() + "-drop.png") });
      await page.keyboard.press("Escape");
      await page.mouse.up();
      assert.equal(await marker.count(), 0);
      await start("file");
      await preview("target", "before");
      await page.mouse.move(5, 5);
      await page.mouse.up();
      assert.equal(await marker.count(), 0);
      await start("file");
      await over("title", "before");
      assert.equal(await marker.count(), 0);
      await page.mouse.up();
      await start("file");
      await preview("target", "after");
      await page.evaluate(() => {
        const editor = document.querySelector(".sk-editable")!;
        editor.addEventListener("pointermove", event => editor.releasePointerCapture((event as PointerEvent).pointerId), { once: true });
      });
      await over("target", "before");
      assert.equal(await marker.count(), 0);
      await page.mouse.up();
      await check(beforeCut + 2);
      const reordered = cells(await drop("file", "first", "before"));
      assert.deepEqual(ids(reordered[0].children), ["file", "first", "last"]);
      await undo();
      const down = cells(await drop("file", "last", "after"));
      assert.deepEqual(ids(down[0].children), ["first", "last", "file"]);
      await undo();
      const moved = cells(await drop("file", "target", "after"));
      assert.deepEqual(ids(moved[0].children), ["first", "last"]);
      assert.deepEqual(moved[2].children, [cells(initial.local)[2].children[0], originals[0]]);
      await undo();
      const emptyTarget = await drop("file", "empty", "before");
      assert.deepEqual(emptyTarget[2].children[0].children[2].children[0], originals[0]);
      await undo();
      const body = await drop("photo", "after", "before");
      assert.equal(cells(body)[1].children[0].type, "paragraph");
      assert.deepEqual(body[3], originals[1]);
      await undo();
      const chart = await drop("chart", "file", "after");
      assert.deepEqual(cells(chart)[0].children[2], originals[2]);
      assert.equal(ids(chart).includes("chart"), false);
      await media("chart").click();
      assert.deepEqual(JSON.parse((await clipboard("copy"))[mime]).blocks, [originals[2]]);
      await undo();
      const mind = await drop("mind", "chart", "before");
      assert.deepEqual(mind[1], originals[3]);
      await undo();
      await media("file").click();
      const { previews, updates } = await state();
      await page.locator(".sk-attachment-preview").click();
      assert.equal((await state()).previews, previews + 1);
      await media("file").click();
      assert.equal((await state()).previews, previews + 2);
      await start("photo");
      await preview("target", "after");
      await page.evaluate(() => window.mediaTest.readonly());
      await page.locator(".sk-editor.is-readonly").waitFor();
      await page.mouse.up();
      await start("file");
      await over("target", "after");
      await page.mouse.up();
      await clipboard("cut");
      assert.equal(await marker.count(), 0);
      assert.deepEqual(await check(updates), initial.local);
      assert.deepEqual(errors, []);
      console.log(engine.name(), "passed media clipboard, drag preview, cancellation, moves, undo, replica and readonly checks");
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
