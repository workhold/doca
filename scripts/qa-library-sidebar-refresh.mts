// Run against the production Web build with a synthetic SQLite library.
import { checkOutline, checkWideLibrary } from "./qa-library-sidebar-completeness.mjs";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit, type WebSocketRoute } from "playwright-core";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";

const engine = process.argv[2] === "webkit" ? "webkit" : "chromium";
const output = "artifacts/verification/issue-276";

const root = await mkdtemp(join(tmpdir(), "doca-237-sidebar-"));
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1, stores: { local: { provider: "local", root } },
});
const { createApp } = await import("../apps/server/src/app/create-app.js");
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const password = "isolated-237-sidebar-check";
const owner = { ...await createUser(db, {
  login: "sidebarqa", displayName: "Sidebar QA", password,
}, { bootstrap: true }), admin: 1 };
const content = createContent(db);
const library = await content.create(owner, { kind: "library", format: "rich_text", title: "Sidebar QA" });
const create = (title: string, parentId?: string) => content.create(owner, {
  kind: "document", format: "markdown", libraryId: library.id, parentId, title,
});
const first = await create("Landing");
const target = await create("Next document");
const branch = await create("First branch");
const otherBranch = await create("Second branch");
const firstChild = await create("Branch child", branch.id);
const otherChild = await create("Other child", otherBranch.id);
const template = await db.selectFrom("resources").selectAll().where("id", "=", firstChild.id).executeTakeFirstOrThrow();
const extra = Array.from({length: 104}, (_, index) => ({
  ...template, id: randomUUID(), title: "Fixture child " + index, tree_order: 100 + index,
}));
for (let offset = 0; offset < extra.length; offset += 25)
  await db.insertInto("resources").values(extra.slice(offset, offset + 25)).execute();

const deep = await create("Deep link", extra.at(-1)!.id);
const port = engine === "webkit" ? 39438 : 39437;
const origin = "http://127.0.0.1:" + port;
const app = await createApp(db, {
  origin, staticDirectory: "apps/web/dist", webhookDispatch: false,
  pluginDirectory: join(root, "plugins"), ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const treeUrl = "/api/v1/resources/" + library.id + "/tree";
await app.listen({ host: "127.0.0.1", port });
const browser = engine === "webkit" ? await webkit.launch() : await chromium.launch({ channel: "chrome" });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const request = async (path: string, method = "GET", data?: unknown) => {
    const response = await context.request.fetch(origin + "/api/v1" + path, { method, headers: { origin }, data });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  await request("/auth/login", "POST", { login: "sidebarqa", password });
  // Hold both levels of sibling pages so a path-only render can be inspected.
  // The service worker can bypass Playwright interception in WebKit.
  const fixture = await browser.newContext({ storageState: await context.storageState(), serviceWorkers: "block" });
  const direct = await fixture.newPage();
  const pathRows = direct.locator(".document-tree .tree-row");
  const selectedRow = direct.locator('.tree-row.selected[data-resource-id="' + deep.id + '"]');
  const reads: string[] = [];
  let releasePages!: () => void;
  const pagesHeld = new Promise<void>((resolve) => { releasePages = resolve; });
  let releaseMore!: () => void;
  const moreHeld = new Promise<void>((resolve) => { releaseMore = resolve; });
  await direct.route("**" + treeUrl + "**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/path")) {
      reads.push("path");
    } else {
      const parent = url.searchParams.get("parentId") ?? "root";
      reads.push(parent + (url.searchParams.has("cursor") ? ":more" : ""));
      await pagesHeld;
      if (url.searchParams.has("cursor")) await moreHeld;
    }
    await route.continue();
  });
  await direct.goto(origin + "/#/r/" + deep.id);
  await selectedRow.waitFor();
  assert.equal(reads[0], "path");
  assert.deepEqual(await pathRows.evaluateAll((rows) => rows.map((row) => row.getAttribute("data-resource-id"))),
    [branch.id, extra.at(-1)!.id, deep.id]);
  assert.equal(await direct.locator(".tree-page-control button").count(), 0);
  const inView = () => selectedRow.evaluate((row) => {
    const box = row.getBoundingClientRect();
    const tree = row.closest(".document-tree")!.getBoundingClientRect();
    return box.top >= tree.top && box.bottom <= tree.bottom;
  });
  assert(await inView());
  releasePages();
  await direct.locator('[data-resource-id="' + firstChild.id + '"]').waitFor();
  await direct.locator('[data-resource-id="' + otherBranch.id + '"]').waitFor();
  assert(await inView());
  assert.equal(await direct.locator(".tree-page-control button").count(), 0);
  releaseMore();
  await direct.locator('[data-resource-id="' + extra.at(-2)!.id + '"]').waitFor();
  assert(await inView());
  assert.equal(await pathRows.count(), 110);
  assert.equal(reads.includes(otherBranch.id), false);
  assert.equal(reads.filter((read) => read === branch.id + ":more").length, 1);
  await checkOutline(direct, db, library.id, [branch.id, extra.at(-1)!.id]);
  await direct.close();

  const collapse = await fixture.newPage();
  const toggle = collapse.locator('[data-resource-id="' + branch.id + '"] .tree-toggle');
  let attempts = 0;
  let releasePending!: () => void;
  const pending = new Promise<void>((resolve) => { releasePending = resolve; });
  await collapse.route((url) => url.pathname === treeUrl && url.searchParams.has("cursor"), async (route) => {
    attempts++;
    if (attempts === 1) await pending;
    else if (attempts === 2) return route.fulfill({ status: 500, json: { message: "Retry this page" } });
    await route.continue();
  });
  const continuation = collapse.waitForRequest((req) => new URL(req.url()).searchParams.has("cursor"));
  await collapse.goto(origin + "/#/r/" + deep.id);
  await continuation;
  await toggle.click();
  releasePending();
  await collapse.waitForTimeout(200);
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await collapse.locator(".tree-row.selected").count(), 0);
  await toggle.click();
  await collapse.locator(".tree-page-error").waitFor();
  assert.equal(await collapse.locator('[data-resource-id="' + firstChild.id + '"]').count(), 1);
  await collapse.locator(".tree-page-control button").click();
  await collapse.locator('[data-resource-id="' + extra.at(-2)!.id + '"]').waitFor();
  assert.equal(attempts, 3);
  assert.equal(await collapse.locator(".tree-page-control button").count(), 0);
  await checkOutline(collapse, db, library.id, [branch.id, extra.at(-1)!.id]);
  await fixture.close();

  const page = await context.newPage();
  let currentSocket: WebSocketRoute | undefined;
  let connections = 0;
  const frames: string[] = [];
  await page.routeWebSocket("**/api/v1/ws", (socket) => {
    socket.connectToServer();
    currentSocket = socket;
    connections++;
  });
  page.on("websocket", (socket) => {
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload === "string") {
        try { frames.push(JSON.parse(payload).type); } catch {}
      }
    });
  });
  let pathReads = 0;
  const queries: { at: number; kind: string; cursor: boolean }[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.pathname === treeUrl + "/path") pathReads++;
    if (url.pathname !== treeUrl || req.method() !== "GET") return;
    const parent = url.searchParams.get("parentId");
    queries.push({
      at: Date.now(),
      kind: parent === branch.id ? "first branch" : parent === otherBranch.id ? "second branch" : parent ? "unexpected parent" : "root",
      cursor: url.searchParams.has("cursor"),
    });
  });
  const row = (id: string) => page.locator('.document-tree .tree-row[data-resource-id="' + id + '"]');
  await page.goto(origin + "/#/r/" + first.id);
  await row(first.id).locator('[aria-current="page"]').waitFor();
  await page.waitForTimeout(2000);
  assert.deepEqual(queries.map((q) => q.kind), ["root"]);
  await row(otherBranch.id).locator(".tree-toggle").click();
  await row(otherChild.id).waitFor({state: "attached"});
  await row(branch.id).locator(".tree-toggle").click();
  await row(extra.at(-1)!.id).waitFor({state: "attached"});
  const readyRows = await page.locator(".document-tree .tree-row").count();
  const continuations = queries.filter((q) => q.cursor).length;
  assert.equal(continuations, 1);
  assert.equal(await page.locator(".tree-page-control button").count(), 0);

  const checkBoth = () => checkOutline(page, db, library.id, [branch.id, otherBranch.id]);
  await checkBoth();

  type Sample = { time: number; rows: number };
  type SidebarTest = { updates: Sample[]; scroller: HTMLElement };
  type TestWindow = Window & { sidebarTest: SidebarTest };
  await page.evaluate(() => {
    const sidebar = document.querySelector(".library-sidebar")!;
    const scroller = [sidebar, ...sidebar.querySelectorAll(".document-tree, .document-tree *")].find((element) =>
      /auto|scroll/.test(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight,
    )!;
    if (!scroller) throw new Error("Missing sidebar scroll container");
    const state = { updates: [] as Sample[], scroller };
    Object.assign(window, { sidebarTest: state });
    new MutationObserver(() => {
      const count = sidebar.querySelectorAll(".tree-row").length;
      state.updates.push({ time: Date.now(), rows: count });
    }).observe(sidebar, { childList: true, subtree: true });
  });
  const scenarios: Record<string, unknown> = {
    deepLink: { initialRows: 3, selectedInView: true, collapsedBranchReads: 0 },
    collapseAndRetry: { attempts },
  };
  const observe = async (name: string, trigger: () => Promise<void>, duration = 2050) => {
    const started = Date.now();
    const queryIndex = queries.length;
    const frameIndex = frames.length;
    await trigger();
    await page.waitForTimeout(duration);
    const requests = queries.slice(queryIndex).map(({at, ...query}) => ({ ms: at - started, ...query }));
    const liveness = await page.evaluate((since: number) => {
      const { updates, scroller } = (window as unknown as TestWindow).sidebarTest;
      const relevant = updates.filter((sample) => sample.time >= since);
      return {
        minRows: relevant.length ? Math.min(...relevant.map((sample) => sample.rows)) : null,
        emptyAtMs: relevant.filter((sample) => sample.rows === 0).map((sample) => sample.time - since),
        scrollTopAfter: scroller.scrollTop,
      };
    }, started);
    const observed = {
      requests, ...liveness,
      rowsAfter: await page.locator(".document-tree .tree-row").count(),
      continuationStillVisible: !!await row(extra.at(-1)!.id).count(),
      frames: frames.slice(frameIndex).filter((frame) => frame === "policy.changed" || frame === "ready"),
    };
    if (name === "refreshWithSelectedBranchCollapsed") await checkOutline(page, db, library.id, [otherBranch.id]);
    else await checkBoth();
    scenarios[name] = observed;
    return observed;
  };

  const last = extra.at(-2)!;
  const selectLate = await observe("openContinuation", async () => {
    await row(last.id).locator(".tree-link").click();
    await row(last.id).locator('[aria-current="page"]').waitFor();
  });
  assert.equal(selectLate.rowsAfter, readyRows);
  assert(selectLate.minRows === null || selectLate.minRows === readyRows);
  assert.deepEqual(selectLate.requests, []);
  const nav = await observe("openDocument", async () => {
    await row(target.id).locator(".tree-link").click();
    await row(target.id).locator('[aria-current="page"]').waitFor();
  });
  assert(nav.minRows === null || nav.minRows === readyRows);
  assert.equal(nav.continuationStillVisible, true);
  assert.deepEqual(nav.requests, []);
  assert.equal(await row(branch.id).locator(".tree-toggle").getAttribute("aria-expanded"), "true");

  const sidebarScroll = await page.evaluate(() => {
    const { scroller } = (window as unknown as TestWindow).sidebarTest;
    scroller.scrollTop = 1300;
    return scroller.scrollTop;
  });
  assert(sidebarScroll > 0);
  const setPolicy = async () => {
    const values = await request("/admin/distribution");
    await request("/admin/distribution", "PUT", {
      revision: values.revision, grantMode: values.grantMode, sharedDocuments: values.sharedDocuments,
      libraryMembers: values.libraryMembers, publicLibraries: values.publicLibraries,
      autoCollectOpened: !values.autoCollectOpened,
    });
  };
  await db.updateTable("resources").set({ title: "Updated continuation" })
    .where("id", "=", extra.at(-1)!.id).executeTakeFirstOrThrow();
  const policy = await observe("policyChanged", setPolicy);
  assert(policy.frames.includes("policy.changed"));
  assert(policy.minRows === null || policy.minRows === readyRows);
  assert.equal(policy.scrollTopAfter, sidebarScroll);
  assert.equal(policy.continuationStillVisible, true);
  const refreshed = ["first branch", "first branch", "root", "second branch"];
  assert.deepEqual(policy.requests.map((q) => q.kind).sort(), refreshed);
  assert.equal(policy.requests.filter((q) => q.cursor).length, 1);
  assert.equal(await row(extra.at(-1)!.id).locator(".tree-link").getAttribute("title"), "Updated continuation");

  const initialConnections = connections;
  const socket = await observe("webSocketReconnectWhileHttpAvailable", async () => {
    assert(currentSocket);
    currentSocket.close({ code: 1012, reason: "test reconnect" });
  }, 2750);
  assert(connections > initialConnections);
  assert(socket.frames.includes("ready"));
  assert.deepEqual(socket.requests, []);

  const online = await observe("browserOfflineThenOnline", async () => {
    await context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await page.waitForTimeout(150);
    await context.setOffline(false);
    await page.waitForFunction(() => navigator.onLine);
  }, 2750);
  assert.deepEqual(online.requests.map((q) => q.kind).sort(), refreshed);
  assert.equal(online.continuationStillVisible, true);
  assert(online.minRows === null || online.minRows === readyRows);
  assert.equal(online.scrollTopAfter, sidebarScroll);

  await row(last.id).locator(".tree-link").click();
  await row(last.id).locator('[aria-current="page"]').waitFor();
  await row(branch.id).locator(".tree-toggle").click();
  const beforeRefresh = pathReads;
  const hidden = await observe("refreshWithSelectedBranchCollapsed", setPolicy);
  assert.deepEqual(hidden.requests.map((q) => q.kind).sort(), ["root", "second branch"]);
  assert.equal(pathReads, beforeRefresh);
  assert.equal(await row(branch.id).locator(".tree-toggle").getAttribute("aria-expanded"), "false");
  await row(branch.id).locator(".tree-toggle").click();
  await row(last.id).locator('[aria-current="page"]').waitFor();
  await row(extra.at(-1)!.id).waitFor();

  await row(otherBranch.id).hover();
  await row(otherBranch.id).locator(".hover-add").click();
  await page.locator(".create-popover").getByRole("button", { name: "Markdown", exact: true }).click();
  const created = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/v1/resources" && response.request().method() === "POST");
  await page.locator(".template-blank").click();
  const creation = await created;
  assert.equal(creation.status(), 200);
  const { id: newId } = await creation.json();
  await row(newId).locator('[aria-current="page"]').waitFor();
  assert.equal(await row(extra.at(-1)!.id).count(), 1);
  const newRow = await db.selectFrom("resources").select("parent_id").where("id", "=", newId).executeTakeFirstOrThrow();
  assert.equal(newRow.parent_id, otherBranch.id);
  await checkBoth();
  scenarios.createDocument = { listedUnderParent: true, continuationStillVisible: true };

  // A directly shared document remains readable when its library permission is revoked.
  const reader = await createUser(db, { login: "sidebarreader", displayName: "Sidebar Reader", password }, { actor: owner });
  const leaf = extra.at(-1)!;
  const grant = async (id: string, role: "reader" | null) => {
    const row = await db.selectFrom("resources").select("authz_revision").where("id", "=", id).executeTakeFirstOrThrow();
    await content.member(owner, id, reader.id, { revision: row.authz_revision!, role, includeDescendants: false });
  };
  await grant(library.id, "reader");
  await grant(leaf.id, "reader");
  const readerContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const login = await readerContext.request.post(origin + "/api/v1/auth/login", {
    headers: { origin }, data: { login: "sidebarreader", password },
  });
  assert.equal(login.status(), 200, await login.text());
  const readerPage = await readerContext.newPage();
  let readerReady = false;
  readerPage.on("websocket", (socket) => {
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload === "string" && payload.includes('"type":"ready"')) readerReady = true;
    });
  });
  await readerPage.goto(origin + "/#/r/" + leaf.id);
  const leafRow = readerPage.locator('.document-tree .tree-row[data-resource-id="' + leaf.id + '"]');
  await leafRow.waitFor();
  // The selected row now precedes the first directory page. Finish the initial
  // reads before revoking the library grant to exercise a later invalidation.
  await readerPage.locator('.tree-row[data-resource-id="' + first.id + '"]').waitFor();
  await readerPage.locator('.tree-row[data-resource-id="' + extra.at(-2)!.id + '"]').waitFor();
  assert.equal(await leafRow.locator(".tree-toggle").getAttribute("aria-expanded"), "false");
  assert.equal(await readerPage.locator('.tree-row[data-resource-id="' + deep.id + '"]').count(), 0);
  assert(readerReady);
  const denied = readerPage.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === treeUrl && !url.search && response.status() === 404;
  });
  await grant(library.id, null);
  await setPolicy();
  await denied;
  await leafRow.waitFor({ state: "detached" });
  assert.equal(await readerPage.locator(".document-tree .tree-row").count(), 0);
  assert.equal((await readerContext.request.get(origin + "/api/v1/resources/" + leaf.id)).status(), 200);
  scenarios.directoryDenied = { rowsAfter: 0, directlySharedDocumentStatus: 200 };

  await readerContext.close();
  await page.close();
  const wide = await content.create(owner, { kind: "library", format: "rich_text", title: "Full outline QA" });
  const wideContext = await browser.newContext({ storageState: await context.storageState(), serviceWorkers: "block" });
  scenarios.completeness = await checkWideLibrary(await wideContext.newPage(), db, origin, wide.id, firstChild.id, setPolicy);
  await wideContext.close();

  const result = { engine, readyRows, sidebarScrollBeforePolicy: sidebarScroll, scenarios };
  await mkdir(output, { recursive: true });
  await writeFile(join(output, engine + ".json"), JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser.close();
  await app.close();
  await db.destroy();
  await rm(root, { force: true, recursive: true });
}
