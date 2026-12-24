import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import {
  chromium,
  type BrowserContext,
  type Locator,
  type Page,
} from "playwright-core";
import { createEditorDocument } from "@smartdoca/slate/headless";
import { openDatabase } from "@db/index.js";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import { distributionDefaults } from "@core/modules/deployment/policies.js";
import { createKnowledgeBook } from "@core/modules/knowledge-books/management.js";
import { createContent } from "@core/workflows/resources.js";
import { createApp } from "@server/app/create-app.js";
import { storageRuntime } from "@server/adapters/storage.js";
import { provisionSurface } from "@core/modules/documents/codecs/surfaces.js";
import { storeNewMarkdown } from "@core/modules/documents/codecs/markdown.js";
import { transact } from "@db/transactions.js";
import sharp from "sharp";
const output = resolve(
  process.env.DOCA_RESOURCE_ACCESS_QA_OUTPUT ??
    "artifacts/verification/resource-access",
);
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
  pluginDirectory: join(storageRoot, "plugins"),
  staticDirectory: resolve(process.argv[2] ?? "apps/web/dist"),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
console.log(`Browser: Chrome ${browser.version()}`);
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
  const single = await add("invite-solo", "单人协作者");
  const first = await add("batch-alpha", "Alpha collaborator");
  const second = await add("batch-beta", "Beta collaborator");
  const library = await content.create(owner, {
    kind: "library",
    format: "rich_text",
    title: "Private product library",
    private: true,
  });
  await content.create(owner, {
    kind: "library",
    format: "markdown",
    title: "Reference archive",
    private: true,
  });
  await content.create(owner, {
    kind: "document",
    format: "markdown",
    title: "Private product personal note",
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
  const book = await createKnowledgeBook(db, owner, "Invitation handbook");
  const folderId = randomUUID();
  const now = new Date().toISOString();
  await db
    .insertInto("file_folders")
    .values({
      id: folderId,
      owner_id: owner.id,
      parent_id: "shared",
      name: "Invitation files",
      version: 1,
      created_at: now,
      updated_at: now,
      deleted_at: null,
      delete_batch: null,
    })
    .execute();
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
  const toolbar = page.locator(".admin-document-toolbar");
  const librarySearch = toolbar.getByRole("searchbox", {
    name: "按知识库名称搜索",
  });
  const results = page.locator(".admin-document-result");
  await results.filter({ hasText: "Reference archive" }).waitFor();
  const searchBounds = await librarySearch.boundingBox();
  const tabsBounds = await toolbar
    .locator(".admin-document-tabs")
    .boundingBox();
  assert(
    searchBounds &&
      tabsBounds &&
      searchBounds.y + searchBounds.height <= tabsBounds.y,
    "search sits above the directory tabs",
  );
  await librarySearch.fill("private product");
  await librarySearch.press("Enter");
  await results
    .filter({ hasText: "Reference archive" })
    .waitFor({ state: "hidden" });
  await results.filter({ hasText: "Private product library" }).waitFor();
  assert.deepEqual(await results.allTextContents(), [
    "Private product library",
  ]);
  await page.screenshot({ path: join(output, "admin-library-search.png") });
  await librarySearch.fill("QA canvas");
  await librarySearch.press("Enter");
  await page.getByText("没有找到资源。", { exact: true }).waitFor();
  await librarySearch.fill("");
  await results.filter({ hasText: "Reference archive" }).waitFor();
  await librarySearch.fill("Private product");
  await librarySearch.press("Enter");
  await results
    .filter({ hasText: "Reference archive" })
    .waitFor({ state: "hidden" });
  await toolbar.getByRole("button", { name: "个人文档", exact: true }).click();
  const personalSearch = toolbar.getByRole("searchbox", { name: "按标题搜索" });
  await results.filter({ hasText: "QA canvas" }).waitFor();
  assert.equal(await personalSearch.inputValue(), "");
  await toolbar.getByRole("button", { name: "知识库", exact: true }).click();
  await results.filter({ hasText: "Reference archive" }).waitFor();
  assert.equal(await librarySearch.inputValue(), "");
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
  await results.filter({ hasText: "QA canvas" }).waitFor();
  await personalSearch.fill("private product");
  await personalSearch.press("Enter");
  await results.filter({ hasText: "QA canvas" }).waitFor({ state: "hidden" });
  await results.filter({ hasText: "Private product personal note" }).waitFor();
  assert.deepEqual(await results.allTextContents(), [
    "Private product personal note",
  ]);
  await page.screenshot({ path: join(output, "admin-personal-search.png") });
  await personalSearch.fill("Private parent");
  await personalSearch.press("Enter");
  await page.getByText("没有找到资源。", { exact: true }).waitFor();
  await personalSearch.fill("");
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
    "Administrator UI: scoped knowledge base and personal document searches, private library and nested pages, Markdown with scoped image, and all three native surface previews",
  );

  const removed = await content.create(owner, {
    kind: "document",
    format: "markdown",
    title: "Archived notes",
    markdown: "# Archived notes\n\nRetained after removal",
  });
  await content.trash(owner, removed.id, removed.version);
  await content.purgeDeleted(owner, removed.id, removed.version + 1);
  await toolbar.getByRole("button", { name: "全部文档", exact: true }).click();
  const choose = async (name: string, option: string) => {
    await toolbar.getByRole("combobox", { name, exact: true }).click();
    await toolbar
      .page()
      .getByRole("option", { name: option, exact: true })
      .click();
  };
  await results.filter({ hasText: "Nested product notes" }).waitFor();
  await toolbar
    .getByRole("searchbox", { name: "作者昵称或账号" })
    .fill("doc-owner");
  await choose("文档类型", "Markdown");
  await choose("状态", "已删除");
  await choose("排序字段", "更新时间");
  await toolbar.getByRole("button", { name: "排序顺序" }).click();
  await toolbar.getByRole("button", { name: /创建时间 .*更新时间/ }).click();
  await toolbar.locator('input[aria-label="创建开始日期"]').fill("2025-01-01");
  await toolbar.locator('input[aria-label="更新结束日期"]').fill("2035-01-01");
  await results.filter({ hasText: "Archived notes" }).waitFor();
  assert.deepEqual(await results.allTextContents(), ["Archived notes"]);
  await page.screenshot({ path: join(output, "admin-retained.png") });
  await page.setViewportSize({ width: 390, height: 850 });
  await results.filter({ hasText: "Archived notes" }).waitFor();
  await page
    .locator(".admin-document-list-view")
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page
    .locator(".admin-document-list-view")
    .screenshot({ path: join(output, "admin-retained-narrow.png") });
  assert(
    await page
      .locator(".admin-document-list-view")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await page.setViewportSize({ width: 1210, height: 920 });
  await results.filter({ hasText: "Archived notes" }).click();
  await page.getByText("Retained after removal", { exact: true }).waitFor();
  await page.locator(".admin-document-back").click();
  await page.locator(".admin-document-recover").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "恢复到回收站" })
    .click();
  await page.getByText("没有找到资源。", { exact: true }).waitFor();
  await choose("状态", "回收站");
  await results.filter({ hasText: "Archived notes" }).waitFor();
  assert(
    (await content.list(owner, { scope: "trash" })).items.some(
      (row) => row.id === removed.id,
    ),
  );
  console.log(
    "Administrator filters, narrow layout, retained preview and recovery passed",
  );

  page = await userContext.newPage();
  page.setDefaultTimeout(10000);
  const pickerPopup = page.locator(
    ".ant-select-dropdown [data-permissions-popup]:visible",
  );
  const targets = [
    {
      kind: "library",
      id: library.id,
      path: `/#/r/${library.id}?view=settings`,
    },
    { kind: "document", id: doc.id, path: `/#/r/${doc.id}` },
    {
      kind: "folder",
      id: folderId,
      path: `/#/shared-files/${folderId}?name=Invitation%20files`,
    },
    { kind: "book", id: book.id, path: `/#/knowledge-books/${book.id}` },
  ] as const;

  async function openInvite(
    page: Page,
    target: (typeof targets)[number],
    locale: "zh" | "en",
  ) {
    await page.goto(origin + target.path);
    await page.locator(`html[lang^="${locale}"]`).waitFor();
    if (target.kind !== "library")
      await page.locator("[data-permissions-trigger]").click();
    await page.locator(".permissions-invite-entry").click();
    const tabs = page.locator(".group-invite-tabs");
    const users = locale === "zh" ? "用户" : "Users";
    const groups = locale === "zh" ? "用户组" : "User groups";
    await tabs.getByRole("button", { name: users, exact: true }).waitFor();
    assert.equal(await tabs.locator("button.active").innerText(), users);
    assert.deepEqual(await tabs.getByRole("button").allTextContents(), [
      users,
      groups,
    ]);
    return page.locator(".permissions-invite-form");
  }

  function selectedPerson(form: Locator, name: string) {
    return form
      .locator(".permissions-user-select .ant-select-selection-item")
      .filter({ hasText: name });
  }

  function collaboratorInput(form: Locator) {
    return form
      .locator(".permissions-user-select")
      .getByRole("combobox", { name: /^(选择协作者|Choose a collaborator)$/ });
  }

  function collaboratorOption(form: Locator, name: string) {
    return form.page().getByRole("option", { name: new RegExp(name) });
  }

  async function selectPerson(form: Locator, login: string, name: string) {
    const input = collaboratorInput(form);
    await input.click();
    await input.pressSequentially(login[0]);
    assert.equal(
      await input.inputValue(),
      login[0],
      "the first keystroke is retained",
    );
    assert.equal(await input.getAttribute("aria-expanded"), "false");
    await input.pressSequentially(login.slice(1));
    assert.equal(await input.inputValue(), login);
    await collaboratorOption(form, name).click();
    await selectedPerson(form, name).waitFor();
  }

  async function sharedPermission(form: Locator, label: string) {
    const permission = form.getByRole("combobox", { name: label, exact: true });
    await permission.waitFor();
    assert.equal(await form.getByRole("combobox").count(), 2);
    return permission;
  }

  for (const target of targets) {
    const form = await openInvite(page, target, "zh");
    if (target.kind === "library") {
      const input = collaboratorInput(form);
      const option = collaboratorOption(form, "单人协作者");
      const ime = await userContext.newCDPSession(page);
      try {
        await input.click();
        await ime.send("Input.imeSetComposition", {
          text: "单",
          selectionStart: 1,
          selectionEnd: 1,
        });
        assert.equal(await input.inputValue(), "单");
        assert.equal(await input.getAttribute("aria-expanded"), "false");
        await ime.send("Input.imeSetComposition", {
          text: "单人",
          selectionStart: 2,
          selectionEnd: 2,
        });
        await option.waitFor();
        await ime.send("Input.dispatchKeyEvent", {
          type: "keyDown",
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 229,
        });
        assert.equal(await selectedPerson(form, "单人协作者").count(), 0);
        await ime.send("Input.insertText", { text: "单人" });
        await ime.send("Input.dispatchKeyEvent", {
          type: "keyUp",
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
        });
        assert.equal(await input.inputValue(), "单人");
        await option.click();
        await selectedPerson(form, "单人协作者").waitFor();
      } finally {
        await ime.detach();
      }
    } else {
      await selectPerson(form, "invite-solo", "单人协作者");
    }
    await sharedPermission(form, "授予权限");
    if (target.kind !== "folder")
      await form.getByRole("checkbox", { name: "包含子文档" }).uncheck();
    await form.getByRole("button", { name: "添加所选（1）" }).click();
    await form.getByText("已授权", { exact: true }).waitFor();
    const grant =
      target.kind === "folder"
        ? await db
            .selectFrom("file_folder_shares")
            .select("role")
            .where("folder_id", "=", target.id)
            .where("user_id", "=", single.id)
            .executeTakeFirstOrThrow()
        : await db
            .selectFrom("grants")
            .select(["role", "include_descendants"])
            .where("resource_id", "=", target.id)
            .where("user_id", "=", single.id)
            .executeTakeFirstOrThrow();
    assert.equal(grant.role, "reader", target.kind);
    if ("include_descendants" in grant)
      assert.equal(grant.include_descendants, 0, target.kind);
    await page.screenshot({
      path: join(output, `${target.kind}-single-grant-zh.png`),
    });
  }

  // #289: the same long roster scrolls the settings page or the document popover.
  const rosterSize = 8;
  for (let i = 0; i < rosterSize; i++) {
    const person = await add(`scroll-user-${i}`, `Scroll user ${i}`);
    const { authz_revision } = await db
      .selectFrom("resources")
      .select("authz_revision")
      .where("id", "=", library.id)
      .executeTakeFirstOrThrow();
    await content.member(owner, library.id, person.id, {
      revision: authz_revision!,
      role: "reader",
      includeDescendants: true,
    });
  }
  await page.setViewportSize({ width: 1000, height: 600 });
  for (const target of targets) {
    if (target.kind !== "library" && target.kind !== "document") continue;
    await page.goto(origin + target.path);
    if (target.kind === "document")
      await page.locator("[data-permissions-trigger]").click();
    await page.locator(".permissions-collaborators").click();
    const pane = page.locator(
      target.kind === "library"
        ? ".main-scroll:has(.permissions-embedded)"
        : ".permissions-floating > .permissions-body",
    );
    const rows = pane.locator(".permission-grant-row");
    await rows.nth(rosterSize - 1).waitFor();
    await rows.first().hover();
    const scrollPane = await pane.elementHandle();
    const start = await pane.evaluate((el) => el.scrollTop);
    await page.mouse.wheel(2, 48);
    await page.waitForFunction(({ el, start }) => el.scrollTop > start, {
      el: scrollPane,
      start,
    });
    await page.mouse.wheel(-2, -48);
    await page.waitForFunction(({ el, start }) => el.scrollTop <= start, {
      el: scrollPane,
      start,
    });
    console.log(
      `Wheel over the ${target.kind} collaborator list scrolled both ways`,
    );
  }
  await page.setViewportSize({ width: 1210, height: 920 });

  await db
    .updateTable("distribution_settings")
    .set({
      config: JSON.stringify({ ...distributionDefaults, grantMode: "invite" }),
    })
    .execute();
  const localeUpdate = await userContext.request.put(
    origin + "/api/v1/me/page-state",
    {
      headers: { origin },
      data: { key: "ui.locale", value: "en", version: 0 },
    },
  );
  assert.equal(localeUpdate.status(), 200, await localeUpdate.text());
  assert.equal((await localeUpdate.json()).item?.value, "en");
  await page.reload();

  for (const target of targets) {
    const form = await openInvite(page, target, "en");
    const note = "Please review the shared materials.";
    await selectPerson(form, "batch-alpha", "Alpha collaborator");
    await selectPerson(form, "batch-beta", "Beta collaborator");
    const betaChip = selectedPerson(form, "Beta collaborator");
    await betaChip.locator(".ant-select-selection-item-remove").click();
    await betaChip.waitFor({ state: "hidden" });
    await selectedPerson(form, "Alpha collaborator").waitFor();
    await form.getByRole("button", { name: "Add selected (1)" }).waitFor();
    await selectPerson(form, "batch-beta", "Beta collaborator");
    await pickerPopup.waitFor({ state: "hidden" });
    await (await sharedPermission(form, "Granted access")).click();
    await page
      .getByRole("option", {
        name: target.kind === "folder" ? "Can manage" : "Can edit",
        exact: true,
      })
      .click();
    if (target.kind !== "folder")
      await form
        .getByRole("checkbox", { name: "Including subdocuments" })
        .uncheck();
    await form.getByRole("textbox", { name: /^Note/ }).fill(note);
    await pickerPopup.waitFor({ state: "hidden" });
    await page.screenshot({
      path: join(output, `${target.kind}-multiple-selected-en.png`),
    });
    await form.getByRole("button", { name: "Add selected (2)" }).click();
    await form
      .getByText("Awaiting acceptance", { exact: true })
      .nth(1)
      .waitFor();
    await pickerPopup.waitFor({ state: "hidden" });
    const invitees = [first.id, second.id];
    const invitations =
      target.kind === "folder"
        ? await db
            .selectFrom("file_folder_invitations")
            .select(["user_id", "role", "state"])
            .where("folder_id", "=", target.id)
            .where("user_id", "in", invitees)
            .execute()
        : await db
            .selectFrom("access_invitations")
            .select(["user_id", "role", "state", "include_descendants"])
            .where("resource_id", "=", target.id)
            .where("user_id", "in", invitees)
            .execute();
    assert.equal(invitations.length, invitees.length, target.kind);
    assert.deepEqual(
      new Set(invitations.map((invite) => invite.user_id)),
      new Set(invitees),
      target.kind,
    );
    const sharedRole = target.kind === "folder" ? "admin" : "editor";
    for (const invite of invitations) {
      assert.equal(invite.role, sharedRole, target.kind);
      assert.equal(invite.state, "pending", target.kind);
      if ("include_descendants" in invite)
        assert.equal(invite.include_descendants, 0, target.kind);
    }
    const notes = await db
      .selectFrom("tickets")
      .select("message")
      .where("kind", "=", "invitation")
      .where("resource_id", "=", target.id)
      .where("user_id", "in", invitees)
      .execute();
    assert.deepEqual(
      notes.map((ticket) => ticket.message),
      [note, note],
      target.kind,
    );
    await page.screenshot({
      path: join(output, `${target.kind}-multiple-invites-en.png`),
    });
  }
  console.log(
    "Invitation UI: one direct grant and two pending invitations sharing one permission on a knowledge base, document, shared folder, and knowledge book. The same picker selected, removed, and reselected recipients.",
  );

  const available = await add("invite-available", "Available collaborator");
  const retry = await add("invite-retry", "Retry collaborator");
  const folder = targets.find((target) => target.kind === "folder")!;
  const form = await openInvite(page, folder, "en");
  await selectPerson(form, "invite-available", "Available collaborator");
  await selectPerson(form, "invite-retry", "Retry collaborator");
  await db
    .updateTable("users")
    .set({ status: "disabled" })
    .where("id", "=", retry.id)
    .execute();
  const folderRequests: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "PUT" &&
      new URL(request.url()).pathname ===
        `/api/v1/files/folders/${folderId}/shares`
    )
      folderRequests.push(request.postDataJSON().userId);
  });
  await form.getByRole("button", { name: "Add selected (2)" }).click();
  await form.getByText("Awaiting acceptance", { exact: true }).waitFor();
  await selectedPerson(form, "Retry collaborator").waitFor();
  await selectedPerson(form, "Available collaborator").waitFor({
    state: "hidden",
  });
  assert.deepEqual(folderRequests, [available.id, retry.id]);
  const retryInvitations = () =>
    db
      .selectFrom("file_folder_invitations")
      .select(["user_id", "state"])
      .where("folder_id", "=", folderId)
      .where("user_id", "in", [available.id, retry.id])
      .execute();
  assert.deepEqual(await retryInvitations(), [
    { user_id: available.id, state: "pending" },
  ]);
  await page.screenshot({ path: join(output, "folder-partial-invite.png") });
  await db
    .updateTable("users")
    .set({ status: "active" })
    .where("id", "=", retry.id)
    .execute();
  await form.getByRole("button", { name: "Add selected (1)" }).click();
  await form.getByText("Awaiting acceptance", { exact: true }).nth(1).waitFor();
  assert.deepEqual(folderRequests, [available.id, retry.id, retry.id]);
  assert.deepEqual(
    new Map(
      (await retryInvitations()).map((invite) => [
        invite.user_id,
        invite.state,
      ]),
    ),
    new Map([
      [available.id, "pending"],
      [retry.id, "pending"],
    ]),
  );
  await page.screenshot({ path: join(output, "folder-retried-invite.png") });
  console.log(
    "Shared folder retry: retained the successful invitation and submitted only the previously disabled recipient after reactivation",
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
