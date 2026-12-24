// Run with pnpm exec tsx scripts/qa-canvas-navigation.mts after building the Web app.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { CanvasModel } from "@smartdoca/canvas/model";
import { createUser } from "@core/modules/identity/passwords.js";
import { createContent } from "@core/workflows/resources.js";
import { createApp } from "@server/app/create-app.js";
import { storageRuntime } from "@server/adapters/storage.js";
import { openTestDatabase } from "../tests/database.js";

const output = resolve("artifacts/verification/canvas-301");
await mkdir(output, { recursive: true });
const root = await mkdtemp(join(output, "fixture-"));
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root } },
});
const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
const login = "canvasqa",
  password = randomBytes(16).toString("hex");
const owner = await createUser(
  db,
  { login, password, displayName: "Canvas QA" },
  { bootstrap: true },
);
const canvas = await createContent(db).create(owner, {
  title: "Canvas QA",
  kind: "document",
  format: "canvas",
});
const port = Number(process.env.DOCA_CANVAS_QA_PORT ?? 44301);
const origin = "http://127.0.0.1:" + port;
const app = await createApp(db, {
  origin,
  storage: storageRuntime(),
  staticDirectory: resolve(process.env.DOCA_CANVAS_QA_WEB ?? "apps/web/dist"),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const browser = await chromium.launch({ channel: "chrome" });
try {
  await app.listen({ host: "127.0.0.1", port });
  const page = await browser.newPage({
    viewport: { width: 1600, height: 940 },
  });
  page.setDefaultTimeout(12_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const response = await page.request.post(origin + "/api/v1/auth/login", {
    headers: { origin },
    data: { login, password },
  });
  assert.equal(response.status(), 200);
  const read = async () => {
    const preview = await page.request.get(
      origin + "/api/v1/ai/resources/" + canvas.id + "/preview",
    );
    assert.equal(preview.status(), 200);
    const { surface } = await preview.json();
    const model = CanvasModel.restore({
      codec: "aidcanvas-yjs",
      schemaVersion: 1,
      epochId: surface.epochId,
      update: new Uint8Array(Buffer.from(surface.update, "base64")),
    });
    try {
      return model.getValue().scene.children ?? [];
    } finally {
      model.dispose();
    }
  };
  const saved = async (count: number) => {
    for (let i = 0; i < 60; i++) {
      const nodes = await read();
      if (nodes.length === count) return nodes;
      await page.waitForTimeout(100);
    }
    throw Error("Expected " + count + " saved objects");
  };
  await page.goto(origin + "/#/r/" + canvas.id);
  const host = page.locator(".canvas-host");
  await host.waitFor();
  const mode = page.getByRole("combobox", { name: "文档模式" });
  if ((await mode.textContent())?.includes("阅读")) {
    await mode.click();
    await page.getByRole("option", { name: "编辑", exact: true }).click();
  }
  await page
    .locator('.template-starter [data-canvas-insert="template:retro"]')
    .click();
  const [group] = await saved(1);
  assert(group?.children?.length);
  const card = group.children[0];
  assert(card);
  const box = await host.boundingBox();
  assert(box);
  const point = { x: box.width / 2 - 240, y: box.height / 2 - 108 };
  const center = page.locator('.zoom-controls [aria-label="定位到内容中心"]');
  await host.hover();
  await page.mouse.wheel(900, 600);
  await page.waitForTimeout(300);
  await center.click();
  assert.equal(await page.locator(".zoom-value").innerText(), "100%");
  await host.click({ position: point });
  await page.locator('.selection-actions [aria-label="复制"]').click();
  const [source, copy] = await saved(2);
  assert.deepEqual(source, group);
  assert(copy);
  assert.notEqual(copy.id, card.id);
  assert.equal(copy.x, Number(group.x) + Number(card.x) + 16);
  assert.equal(copy.y, Number(group.y) + Number(card.y) + 16);
  await page.screenshot({ path: join(output, "doca-copy.png") });

  const undo = page
    .locator(".board-history-controls")
    .getByRole("button", { name: /^撤销/ });
  await undo.click();
  assert.deepEqual(await saved(1), [group]);
  await undo.click();
  await saved(0);
  await page.getByRole("button", { name: "表格", exact: true }).hover();
  const preset = page.locator(
    '[data-tool=table] [data-canvas-insert="table:4:2"]',
  );
  await preset.dragTo(host, {
    targetPosition: { x: box.width / 2, y: box.height / 2 },
  });
  const before = await saved(1);
  const table = await page.locator(".table-axis-layer").boundingBox();
  assert(table);
  await page.mouse.click(table.x + 40, table.y + 20);
  await page.locator("[data-slate-editor]").waitFor();
  const rails = page.locator(".table-axis-rail");
  const checkEdges = async () => {
    const gaps = await rails.evaluateAll((buttons) =>
      buttons.map((button) => {
        const edge = button.parentElement!.getBoundingClientRect();
        const rail = button.getBoundingClientRect();
        return button.classList.contains("is-column")
          ? edge.top - rail.bottom
          : edge.left - rail.right;
      }),
    );
    assert.deepEqual(gaps, [0, 0, 0, 0, 0, 0]);
  };
  await checkEdges();
  for (const axis of ["column", "row"]) {
    const rail = page.locator(".table-axis-rail.is-" + axis).nth(1);
    await rail.click();
    const menu = page.locator(".table-axis-menu");
    await menu.waitFor();
    assert.equal(await page.locator(".table-cell-toolbar").count(), 0);
    assert.equal(await page.locator(".table-axis-rail.is-active").count(), 1);
    await menu.getByRole("menuitem").last().click({ trial: true });
    await page.screenshot({
      path: join(output, "doca-" + axis + ".png"),
      animations: "disabled",
    });
    await checkEdges();
    const handle = await rail.boundingBox();
    const panel = await menu.boundingBox();
    assert(handle && panel);
    if (axis === "column") {
      assert.equal(panel.x, handle.x);
      assert.equal(panel.y + panel.height, handle.y);
    } else {
      assert.equal(panel.y, handle.y);
      assert.equal(panel.x + panel.width, handle.x);
    }
    await page.keyboard.press("Escape");
    await page.locator(".table-cell-toolbar").waitFor();
  }
  assert.deepEqual(await read(), before);
  assert.deepEqual(errors, []);
  console.log("Canvas centering, saved template copy and table menus passed");
} catch (error) {
  await browser
    .contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: join(output, "failure.png") });
  throw error;
} finally {
  await browser.close();
  await app.close();
  await db.destroy();
}
