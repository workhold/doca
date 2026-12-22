// Run against a compiled Web build using isolated in-memory content.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, webkit } from "playwright-core";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";

const output = resolve("artifacts/verification/rich-table-cell-select-all");
await mkdir(output, { recursive: true });
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root: resolve(output, "storage") } },
});
const { createApp } = await import("../apps/server/src/app/create-app.js");
const { storageRuntime } = await import("../apps/server/src/adapters/storage.js");
const port = Number(process.env.DOCA_SELECTION_PORT || 39873);
const origin = "http://127.0.0.1:" + port;
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const app = await createApp(db, {
  origin,
  staticDirectory: resolve(process.env.DOCA_SELECTION_WEB || "apps/web/dist"),
  storage: storageRuntime(),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
try {
  await app.listen({ host: "127.0.0.1", port });
  const login = "selection-owner",
    password = randomBytes(18).toString("hex");
  const owner = {
    ...(await createUser(db, { login, displayName: "Selection QA", password }, { bootstrap: true })),
    admin: 1,
  };
  const code = "flowchart LR\n  A[Start] --> B[Finish]";
  const doc = await createContent(db).create(owner, {
    kind: "document",
    format: "rich_text",
    title: "Selection toolbar",
    initialContent: {
      schemaVersion: 2,
      children: [
        { id: "title", type: "paragraph", title: "h1", children: [{ text: "Selection toolbar" }] },
        { id: "code", type: "code-block", code, language: "plaintext", children: [{ text: "" }] },
        { id: "diagram", type: "mermaid", code, children: [{ text: "" }] },
        { id: "end", type: "paragraph", children: [{ text: "Outside" }] },
      ],
    },
  });
  const state = () =>
    db
      .selectFrom("document_states")
      .select(["seq", "checkpoint"])
      .where("resource_id", "=", doc.id)
      .executeTakeFirstOrThrow();
  const baseline = await state();
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1400, height: 1000 } });
    page.setDefaultTimeout(10000);
    try {
      const errors: Error[] = [];
      page.on("pageerror", (e) => errors.push(e));
      const response = await page.request.post(origin + "/api/v1/auth/login", {
        headers: { origin },
        data: { login, password },
      });
      assert.equal(response.status(), 200);
      await page.goto(origin + "/#/r/" + doc.id);
      const button = page.locator(".code-comment-floating .doca-comment-trigger");
      const frame = () =>
        page.evaluate(
          () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
        );
      const checkSource = async (id: string) => {
        const input = page.locator(`[data-block-id="${id}"] textarea.sk-code-editor`);
        await input.focus();
        await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
        await page.keyboard.down("Shift");
        await page.keyboard.down("ArrowRight");
        await frame();
        assert.equal(await button.count(), 0);
        await page.keyboard.up("ArrowRight");
        await page.keyboard.up("Shift");
        await button.waitFor();
        await page.keyboard.press("ArrowLeft");
        await button.waitFor({ state: "hidden" });
        const box = await input.boundingBox();
        assert(box);
        const y = box.y + 18;
        await page.mouse.move(box.x + 10, y);
        await page.mouse.down();
        await page.mouse.move(box.x + 65, y, { steps: 6 });
        await frame();
        assert.equal(await button.count(), 0);
        await page.mouse.move(box.x + 102, y, { steps: 5 });
        const selected = await input.evaluate((el: HTMLTextAreaElement) =>
          el.value.slice(el.selectionStart, el.selectionEnd),
        );
        assert(selected.length > 3);
        await frame();
        assert.equal(await button.count(), 0);
        await page.mouse.up();
        await button.waitFor();
        return selected;
      };
      await checkSource("code");
      if (process.argv.includes("--mermaid")) {
        const views = page.locator(".sk-mermaid-views button");
        await views.nth(1).press("Enter");
        await checkSource("diagram");
        await views.first().press("Enter");
        const selected = await checkSource("diagram");
        await button.click();
        const quote = page.locator("aside.content-comments blockquote").last();
        await quote.waitFor();
        assert((await quote.innerText()).includes(selected.trim()));
      }
      await page.locator('[data-block-id="end"]').first().click();
      await button.waitFor({ state: "hidden" });
      assert.deepEqual(await state(), baseline);
      assert.deepEqual(errors, []);
      console.log(engine.name(), "passed source toolbar timing");
    } catch (error) {
      await page.screenshot({ path: resolve(output, engine.name() + "-source.png") });
      throw error;
    } finally {
      await browser.close();
    }
  }
} finally {
  await app.close();
  await db.destroy();
}
