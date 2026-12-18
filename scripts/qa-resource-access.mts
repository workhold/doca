import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { createEditorDocument } from "@smartdoca/slate/headless";
import { openDatabase } from "@db/index.js";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import { distributionDefaults } from "@core/modules/deployment/policies.js";
import { createContent } from "@core/workflows/resources.js";
import { createApp } from "@server/app/create-app.js";
import { storageRuntime } from "@server/adapters/storage.js";
import { provisionSurface } from "@core/modules/documents/codecs/surfaces.js";
import { storeNewMarkdown } from "@core/modules/documents/codecs/markdown.js";
import { transact } from "@db/transactions.js";
import sharp from "sharp";
const output = resolve("artifacts/verification/discussions-238-256");
await mkdir(output, { recursive: true });
const storageRoot = await mkdtemp(output + "/store-");
const port = Number(process.env.DOCA_RESOURCE_ACCESS_QA_PORT || "39657");
const origin = "http://127.0.0.1:" + port;
const password = "isolated-discussions-browser-2026";
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
const storage = storageRuntime({
  DOCA_FILE_STORE_ID: "local",
  DOCA_FILE_STORES_JSON: JSON.stringify({
    version: 1,
    stores: { local: { provider: "local", root: storageRoot } },
  }),
});
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const content = createContent(db);
const app = await createApp(db, {
  origin,
  storage,
  staticDirectory: resolve("apps/web/dist"),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
let page: Page | undefined;
async function login(context: BrowserContext, login: string) {
  const response = await context.request.post(origin + "/api/v1/auth/login", {
    headers: { origin },
    data: { login, password },
  });
  assert.equal(response.status(), 200, await response.text());
}
try {
  await app.listen({ host: "127.0.0.1", port });
  const admin: Actor = {
    ...(await createUser(
      db,
      { login: "audit-admin", displayName: "Admin", password },
      { bootstrap: true },
    )),
    admin: 1,
  };
  async function add(login: string, displayName: string): Promise<Actor> {
    return {
      ...(await createUser(
        db,
        { login, displayName, password },
        { actor: admin },
      )),
      admin: 0,
    };
  }
  const owner = await add("doc-owner", "Private owner");
  const first = await add("batch-alpha", "Alpha collaborator");
  const second = await add("batch-beta", "Beta collaborator");
  const library = await content.create(owner, {
    kind: "library",
    format: "rich_text",
    title: "Private product library",
    private: true,
  });
  const doc = await content.create(owner, {
    kind: "document",
    format: "rich_text",
    title: "Private parent",
    libraryId: library.id,
    initialContent: createEditorDocument([
      {
        type: "paragraph",
        id: "title",
        title: "h1",
        children: [{ text: "Private parent" }],
      },
      {
        type: "paragraph",
        id: "body",
        children: [{ text: "Only collaborators can normally read this" }],
      },
    ]),
  });
  const userContext = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1210, height: 920 },
  });
  await login(userContext, "doc-owner");
  const nested = await content.create(owner, {
    kind: "document",
    format: "markdown",
    parentId: doc.id,
    title: "Nested product notes",
  });
  const uploaded = await userContext.request.post(
    origin +
      `/api/v1/assets?purpose=attachment&resourceId=${nested.id}&filename=preview.png`,
    {
      headers: { origin, "Content-Type": "application/octet-stream" },
      data: await sharp({
        create: { width: 80, height: 48, channels: 3, background: "#4529a6" },
      })
        .png()
        .toBuffer(),
    },
  );
  assert.equal(uploaded.status(), 201, await uploaded.text());
  const assetId = (await uploaded.json()).id;
  await transact(db, async (tx) => {
    await storeNewMarkdown(
      tx,
      nested.id,
      `# Nested product notes\n\nCurrent private Markdown text\n\n![Scoped test image](${assetId})`,
      new Date().toISOString(),
    );
  });
  for (const format of ["spreadsheet", "canvas", "presentation"] as const) {
    const surface = await content.create(owner, {
      kind: "document",
      format,
      title: "QA " + format,
      private: true,
    });
    await transact(db, (tx) => provisionSurface(tx, surface));
  }

  const adminContext = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1210, height: 920 },
  });
  await login(adminContext, "audit-admin");
  page = await adminContext.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(origin + "/#/admin?tab=access&access=document-view");
  await page.getByRole("button", { name: /Private product library/ }).click();
  await page.getByRole("button", { name: /Private parent/ }).click();
  await page
    .getByText("Only collaborators can normally read this", { exact: true })
    .waitFor();
  assert.equal(
    await page
      .locator(".admin-document-preview [contenteditable=true]")
      .count(),
    0,
  );
  await page.screenshot({ path: output + "/admin-rich-preview.png" });
  await page.locator(".admin-document-back").click();
  await page.getByRole("button", { name: "子文档", exact: true }).click();
  await page.getByRole("button", { name: /Nested product notes/ }).click();
  await page
    .getByText("Current private Markdown text", { exact: true })
    .waitFor();
  await page.waitForFunction(
    (id) =>
      [...document.images].some(
        (img) => img.src.includes(id) && img.complete && img.naturalWidth > 0,
      ),
    assetId,
  );
  assert.equal(
    (
      await db
        .selectFrom("security_audit")
        .selectAll()
        .where("action", "=", "admin.document_asset_viewed")
        .execute()
    ).length,
    1,
  );
  await page.screenshot({ path: output + "/admin-markdown-preview.png" });
  await page.locator(".admin-document-back").click();
  await page
    .locator(".admin-document-path")
    .getByRole("button", { name: "知识库", exact: true })
    .click();
  await page
    .locator(".admin-document-toolbar")
    .getByRole("button", { name: "个人文档", exact: true })
    .click();
  const personalSearch = page.getByRole("searchbox", { name: "按标题搜索" });
  await personalSearch.fill("Private parent");
  await personalSearch.press("Enter");
  await page.getByText("没有找到资源。", { exact: true }).waitFor();
  await personalSearch.fill("");
  await personalSearch.press("Enter");
  for (const format of ["spreadsheet", "canvas", "presentation"]) {
    await page
      .getByRole("button", { name: new RegExp("QA " + format) })
      .click();
    await page.locator(".admin-document-preview .surface-editor").waitFor();
    await page.waitForFunction(
      () =>
        !document.querySelector(".admin-document-preview .surface-editor > p"),
    );
    if (format === "canvas") await page.locator(".doca-canvas").waitFor();
    await page.locator(".admin-document-back").click();
  }
  console.log(
    "Administrator UI: private library and nested pages, rich text, Markdown with scoped image, and all three native surface previews",
  );

  await db
    .updateTable("distribution_settings")
    .set({
      config: JSON.stringify({ ...distributionDefaults, grantMode: "invite" }),
    })
    .execute();
  page = await userContext.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(origin + "/#/r/" + doc.id);
  await page.getByRole("button", { name: "分享与权限", exact: true }).click();
  await page.locator(".permissions-invite-entry").click();
  await page.getByRole("button", { name: "批量添加", exact: true }).click();
  const search = page.getByRole("textbox", { name: "查找用户" });
  await search.fill("batch-alpha");
  await page
    .locator(".person-result")
    .getByText("Alpha collaborator", { exact: true })
    .click();
  await search.fill("batch-beta");
  await page
    .locator(".person-result")
    .getByText("Beta collaborator", { exact: true })
    .click();
  await page
    .getByRole("combobox", { name: "Beta collaborator 的权限" })
    .click();
  await page.getByRole("option", { name: /编辑/ }).click();
  await page.getByRole("checkbox", { name: "包含子文档" }).uncheck();
  await page.screenshot({ path: output + "/batch-invitation-selection.png" });
  await page.getByRole("button", { name: "添加所选（2）" }).click();
  await page.getByText("待接受", { exact: true }).first().waitFor();
  assert.equal(await page.getByText("待接受", { exact: true }).count(), 2);
  const invitations = await db
    .selectFrom("access_invitations")
    .selectAll()
    .where("resource_id", "=", doc.id)
    .execute();
  assert.equal(
    invitations.find((item) => item.user_id === first.id)?.role,
    "reader",
  );
  assert.equal(
    invitations.find((item) => item.user_id === second.id)?.role,
    "editor",
  );
  assert.ok(
    invitations.every(
      (item) => !item.include_descendants && item.state === "pending",
    ),
  );
  await page.screenshot({ path: output + "/batch-invitation-result.png" });
  console.log(
    "Batch invitation UI: chose people across searches, adjusted one role, applied scope, submitted and displayed distinct pending invitations",
  );
} catch (error) {
  if (page) {
    await page
      .screenshot({ path: output + "/browser-failure.png" })
      .catch(() => {});
    console.log(
      (
        await page
          .locator("body")
          .innerText()
          .catch(() => "")
      ).slice(0, 4200),
    );
  }
  throw error;
} finally {
  await browser.close();
  await app.close();
  await db.destroy();
  await rm(storageRoot, { recursive: true, force: true });
}
