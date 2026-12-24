// Run against a built Web directory. All writes use an isolated in-memory host.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { openDatabase } from "@db/connection.js";
import { createUser } from "@core/modules/identity/passwords.js";

const output = resolve("artifacts/verification/history-sampling");
await mkdir(output, { recursive: true });
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root: resolve(output, "storage") } },
});
const { createApp } = await import("@server/app/create-app.js");
const port = Number(process.env.DOCA_QA_PORT ?? 39698);
const origin = "http://127.0.0.1:" + port;
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const app = await createApp(db, {
  origin,
  staticDirectory: resolve(process.argv[2] ?? "apps/web/dist"),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await app.listen({ host: "127.0.0.1", port });
  const login = "history-admin",
    password = "isolated-history-admin-2026";
  await createUser(
    db,
    { login, password, displayName: "Admin" },
    { bootstrap: true },
  );
  const page = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 1280, height: 850 },
  });
  page.setDefaultTimeout(10000);
  const auth = await page.request.post(origin + "/api/v1/auth/login", {
    headers: { origin },
    data: { login, password },
  });
  assert.equal(auth.status(), 200, await auth.text());
  const policy = async () =>
    (await page.request.get(origin + "/api/v1/admin/history-sampling")).json();
  await page.goto(origin + "/#/admin?tab=platform&platform=storage");
  const toggle = page.getByRole("switch", { name: "启用快照降采样" });
  await toggle.waitFor();
  assert.equal(await toggle.isChecked(), false);
  await page.screenshot({ path: resolve(output, "default.png") });
  const dialog = page.getByRole("dialog");
  await toggle.click();
  await dialog.getByText(/无法恢复/).waitFor();
  // Let the confirmation dialog finish its entrance before capturing it.
  await dialog.evaluate(async (element) => {
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    await Promise.allSettled(
      element
        .getAnimations({ subtree: true })
        .map((animation) => animation.finished),
    );
  });
  await page.screenshot({
    path: resolve(output, "confirm.png"),
  });
  await dialog.getByRole("button", { name: /取\s*消/ }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await policy(), { enabled: false, revision: 0 });
  await toggle.click();
  await dialog.getByRole("button", { name: "开启降采样" }).click();
  await page
    .getByText(/每 10 个仅保留最新/)
    .last()
    .waitFor();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await policy(), { enabled: true, revision: 1 });
  await page.reload();
  await toggle.waitFor();
  assert.equal(await toggle.isChecked(), true);
  await page.setViewportSize({ width: 390, height: 844 });
  await toggle.scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(output, "mobile.png") });
  await toggle.click();
  await page.getByText(/保留所有快照/).waitFor();
  assert.deepEqual(await policy(), { enabled: false, revision: 2 });
  console.log(
    "History policy default, cancel, enable, reload and mobile disable passed",
  );
} finally {
  await browser.close();
  await app.close();
  await db.destroy();
}
