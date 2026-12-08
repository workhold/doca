// Browser and simulator fixtures use their own accounts, database and file store.
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium, request, type BrowserContext, type Page } from "playwright-core";
import sharp from "sharp";
import { createEditorDocument } from "@smartdoca/slate";
import { createContent } from "../packages/core/src/workflows/resources.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { openTestDatabase } from "../tests/database.js";

const output = resolve(process.env.DOCA_APPEARANCE_QA_OUTPUT ?? "artifacts/verification/dark-mode");
await mkdir(output, { recursive: true });
const files = await mkdtemp(join(output, "fixture-"));
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({ version: 1, stores: { local: { provider: "local", root: files } } });
const { createApp } = await import("../apps/server/src/app/create-app.js");
const { storageRuntime } = await import("../apps/server/src/adapters/storage.js");

const origin = `http://${process.env.DOCA_APPEARANCE_QA_CLIENT_HOST ?? "127.0.0.1"}:${process.env.DOCA_APPEARANCE_QA_PORT ?? "41386"}`;
const password = randomBytes(18).toString("hex");
const ownerLogin = "darkqa-owner";
const otherLogin = "darkqa-reader";
const resourceFormats = {
  rich: ".sk-editor",
  markdown: ".exmd-editor",
  sheet: ".uos-editor",
  canvas: "[data-aidcanvas]",
  slides: ".eppt-workspace",
} as const;

async function start(url: string, staticDirectory: string) {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  const owner = await createUser(db, { login: ownerLogin, displayName: "Appearance QA", password }, { bootstrap: true });
  const other = await createUser(db, { login: otherLogin, displayName: "Independent QA", password }, { actor: owner });
  await db.insertInto("user_preferences").values({
    user_id: other.id, avatar: "initials", avatar_asset_id: null, theme: "soft",
    density: "comfortable", default_sort: "updated_at", sort_order: "desc", version: 3,
  }).execute();
  const content = createContent(db);
  const library = await content.create(owner, { kind: "library", format: "rich_text", title: "Appearance fixture library" });
  const rich = await content.create(owner, {
    kind: "document", format: "rich_text", title: "Rich text",
    libraryId: library.id,
    initialContent: createEditorDocument([
      { id: randomUUID(), type: "paragraph", children: [{ text: "Rich text fixture" }] },
      { id: randomUUID(), type: "paragraph", children: [
        { text: "Default text " }, { text: "Black text", color: "#000000", backgroundColor: "#ffffff" },
        { text: " Color sample", color: "#a22b43", backgroundColor: "#ffe9ee" },
      ] },
    ]),
  });
  const markdown = await content.create(owner, {
    kind: "document", format: "markdown", title: "Markdown fixture", libraryId: library.id,
    markdown: '# Markdown fixture\n\n<span data-color="#000000">Black Markdown text</span>, <span data-color="#a22b43">colored text</span> and [a link](https://example.com).\n\n> A quote\n\n- [x] A task\n\n| Cell | Value |\n| --- | --- |\n| A | B |\n\n```js\nconst x = 1\n```\n\n```mermaid\nflowchart LR\n  A[Start] --> B[Done]\n```\n',
  });
  const sheet = await content.create(owner, {
    kind: "document", format: "spreadsheet", title: "Spreadsheet fixture", libraryId: library.id,
    initialContent: {
      id: "fixture-workbook", name: "Workbook", appVersion: "3.0.0", locale: "enUS", sheetOrder: ["qa"],
      styles: { qa: { cl: { rgb: "#000000" }, bg: { rgb: "#ffffff" }, bd: { b: { s: 1, cl: { rgb: "#000000" } } } }, color: { cl: { rgb: "#a22b43" }, bg: { rgb: "#ffe9ee" } } },
      sheets: { qa: { id: "qa", name: "Appearance", rowCount: 40, columnCount: 12,
        cellData: { 0: { 0: { v: "Black cell", s: "qa" }, 1: { v: "Color cell", s: "color" } }, 1: { 0: { v: 4 }, 1: { f: "=A2+1", v: 5 } } },
      } },
    },
  });
  const canvas = await content.create(owner, {
    kind: "document", format: "canvas", title: "Canvas fixture", libraryId: library.id,
    initialContent: { version: 1, scene: { tag: "Leafer", children: [
      { id: randomUUID(), tag: "Rect", x: 65, y: 45, width: 360, height: 130, stroke: "#000000", strokeWidth: 2, fill: "#fff" },
      { id: randomUUID(), tag: "Text", x: 85, y: 75, width: 260, height: 60, fill: "#000000", text: "Black canvas label", fontSize: 26 },
      { id: randomUUID(), tag: "Rect", x: 65, y: 195, width: 120, height: 75, fill: "#3370ff" },
      { id: randomUUID(), tag: "Line", name: "connector", points: [185, 232, 228, 232], stroke: "#646a73", strokeWidth: 2, data: { kind: "connector", from: { x: 185, y: 232 }, to: { x: 228, y: 232 }, mode: "straight" } },
      { id: randomUUID(), tag: "Frame", name: "note", x: 230, y: 194, width: 130, height: 130, fill: "#fff2a8", cornerRadius: 2, editable: true, data: { kind: "note" }, children: [
        { id: randomUUID(), tag: "Text", x: 12, y: 12, width: 106, height: 106, text: "Gold note", fontSize: 18, fill: "#1d1d1d" },
      ] },
      { id: randomUUID(), tag: "Frame", name: "note", x: 380, y: 194, width: 130, height: 130, fill: "#303744", cornerRadius: 2, editable: true, data: { kind: "note" }, children: [
        { id: randomUUID(), tag: "Text", x: 12, y: 12, width: 106, height: 106, text: "Slate note", fontSize: 18, fill: "#ffffff" },
      ] },
    ] } },
  });
  const slides = await content.create(owner, {
    kind: "document", format: "presentation", title: "Slides fixture", libraryId: library.id,
    initialContent: {
      id: "appearance-slides", title: "Slides fixture", schemaVersion: 2,
      size: { width: 12192000, height: 6858000 }, slideOrder: ["first"],
      slides: { first: { id: "first", background: "#ffffff", elementOrder: ["text", "shape"],
        elements: {
          text: { id: "text", type: "text", fill: "#000000",
            transform: { x: 700000, y: 550000, width: 8500000, height: 1600000, rotation: 0 },
            paragraphs: [{ type: "paragraph", children: [{ text: "Black slide text", color: "#000000", fontSize: 38 }] }],
          },
          shape: { id: "shape", type: "shape", shape: "rect", fill: "#ecf2ff", stroke: "#000000", strokeWidth: 2,
            transform: { x: 700000, y: 2800000, width: 2050000, height: 900000, rotation: 0 },
          },
        },
      } },
    },
  });
  const app = await createApp(db, { origin: url, staticDirectory, storage: storageRuntime(), ai: { memory: { driver: "sqlite", url: ":memory:" } } });
  await app.listen({ host: "127.0.0.1", port: Number(new URL(url).port) });
  return { app, db, owner, other, library, documents: { rich, markdown, sheet, canvas, slides } };
}

const candidate = await start(origin, resolve(process.env.DOCA_APPEARANCE_QA_WEB_DIR ?? "apps/web/dist"));
const initialDocuments = async () => ({
  states: await candidate.db.selectFrom("document_states").selectAll().orderBy("resource_id").execute(),
  updates: await candidate.db.selectFrom("document_updates").selectAll().orderBy("resource_id").orderBy("seq").execute(),
});
const port = Number(new URL(origin).port);
if (process.argv.includes("--serve")) {
  const credentials = { origin, ownerLogin, otherLogin, password, documents: Object.fromEntries(Object.entries(candidate.documents).map(([key, item]) => [key, item.id])) };
  const filename = process.env.DOCA_APPEARANCE_QA_FIXTURE ?? "native-fixture.json";
  await writeFile(join(output, filename), JSON.stringify(credentials, null, 2), { mode: 0o600 });
  console.log("Isolated simulator fixture ready", port);
  await once(process, "SIGTERM");
  await candidate.app.close();
  await candidate.db.destroy();
  process.exit(0);
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
const baselineDir = process.env.DOCA_APPEARANCE_QA_BASELINE_DIR;
const baselineOrigin = `http://127.0.0.1:${port + 1}`;
const baseline = baselineDir ? await start(baselineOrigin, resolve(baselineDir)) : undefined;
const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
const second = await browser.newContext({ viewport: { width: 1180, height: 860 } });
const otherContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
const originalContext = baseline ? await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 }) : null;
for (const target of [context, second, otherContext, originalContext])
  await target?.addInitScript("window.__name = value => value");
const report: { pages: unknown[]; behaviors: string[]; light: unknown[]; errors: string[] } = {
  pages: [], behaviors: [], light: [], errors: [],
};

async function login(target: BrowserContext, url: string, loginName: string) {
  const result = await target.request.post(url + "/api/v1/auth/login", { headers: { origin: url }, data: { login: loginName, password } });
  assert.equal(result.status(), 200, await result.text());
}
async function open(page: Page, url: string, route: string, ready?: string) {
  await page.goto(url + "/#" + route, { waitUntil: "domcontentloaded" });
  await page.locator(ready ?? ".app-shell, .settings-shell, .offline-workspace").first().waitFor({ timeout: 10000 });
  await page.waitForLoadState("networkidle", { timeout: 2500 }).catch(() => {});
  if (ready === resourceFormats.sheet) {
    await page.getByText(/^(正在加载工作簿|Loading workbook)…$/).waitFor({ state: "hidden", timeout: 15000 });
  }
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}
async function visibleContrast(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const parsed = new Map<string, number[]>();
    function rgba(value: string) {
      const known = parsed.get(value);
      if (known) return known;
      probe.clearRect(0, 0, 1, 1);
      probe.fillStyle = value;
      probe.fillRect(0, 0, 1, 1);
      const result = [...probe.getImageData(0, 0, 1, 1).data];
      parsed.set(value, result);
      return result;
    }
    function composite(top: number[], bottom: number[]) {
      const alpha = top[3] / 255;
      return bottom.map((color, channel) => color * (1 - alpha) + top[channel] * alpha);
    }
    function luminosity(color: number[]) {
      return color.slice(0, 3).reduce((total, value, channel) => {
        const x = value / 255;
        return total + [0.2126, 0.7152, 0.0722][channel] * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
      }, 0);
    }
    const problems = [];
    for (const element of document.querySelectorAll<HTMLElement>("button,input,textarea,select,a,span,p,label,small,strong,h1,h2,h3,td,th,div")) {
      let label = [...element.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join("").trim();
      if (!label && element instanceof HTMLInputElement) label = element.value || element.placeholder;
      if (!label || element.closest(":disabled,[aria-disabled=true],[inert],.theme-preview,.eppt-print")) continue;
      const area = element.getBoundingClientRect();
      if (area.width < 6 || area.height < 8 || area.right < 0 || area.left >= innerWidth || area.bottom < 0 || area.top >= innerHeight) continue;
      const style = getComputedStyle(element);
      if (style.visibility !== "visible") continue;
      const center = document.elementFromPoint(
        Math.min(innerWidth - 1, Math.max(0, area.left + area.width / 2)),
        Math.min(innerHeight - 1, Math.max(0, area.top + area.height / 2)),
      );
      if (center && !center.contains(element) && !element.contains(center)) continue;
      const backgrounds = [];
      let transparent = false;
      for (let parent: Element | null = element; parent; parent = parent.parentElement) {
        const computed = getComputedStyle(parent);
        if (Number(computed.opacity) < 0.85) { transparent = true; break; }
        const background = rgba(computed.backgroundColor);
        backgrounds.push(background);
        if (background[3] === 255) break;
      }
      if (transparent) continue;
      const backdrop = backgrounds.reverse().reduce((back, top) => composite(top, back), [18, 19, 20]);
      const foreground = rgba(element instanceof HTMLInputElement && !element.value && element.placeholder
        ? getComputedStyle(element, "::placeholder").color : style.color);
      const a = luminosity(composite(foreground, backdrop)), b = luminosity(backdrop);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const large = parseFloat(style.fontSize) >= 24 || parseFloat(style.fontSize) >= 18.67 && Number(style.fontWeight) >= 700;
      if (ratio < (large ? 3 : 4.5)) problems.push({ label: label.slice(0, 60), ratio: +ratio.toFixed(2), color: style.color, bg: backdrop, element: element.tagName, className: String(element.className).slice(0, 100) });
    }
    return problems.slice(0, 60);
  });
}

const routes = [
  ["home", "/home"], ["all", "/all"], ["documents", "/documents"], ["libraries", "/libraries"],
  ["library", "/r/" + candidate.library.id], ["library-settings", "/r/" + candidate.library.id + "?view=settings"],
  ["files", "/files"], ["shared-files", "/shared-files"],
  ["discover", "/discover"], ["collected", "/collected"], ["shared", "/shared"], ["favorites", "/favorites"],
  ["trash", "/trash"], ["offline", "/offline"], ["groups", "/groups"], ["knowledge-books", "/knowledge-books"],
  ["assistant", "/ai"], ["tasks", "/tickets"], ["account", "/account"], ["appearance", "/preferences"],
  ["mcp", "/mcp"], ["browser-assistant", "/browser-assistant"],
  ...["overview", "login", "users", "registration", "access", "ai", "mcp", "file-recognition", "platform", "uploads", "navigation", "plugins", "hooks"]
    .map(tab => [`admin-${tab}`, `/admin?tab=${tab}`]),
  ...["search", "distribution", "storage"].map(tab => [`admin-platform-${tab}`, `/admin?tab=platform&platform=${tab}`]),
] as const;

async function audit(page: Page, id: string) {
  const filename = join(output, id + ".png");
  await page.screenshot({ path: filename, animations: "disabled" });
  const issues = await visibleContrast(page);
  report.pages.push({ id, location: await page.evaluate(() => location.hash), title: await page.title(), contrast: issues });
}

async function checkMobileDocumentEntry() {
  const native = await request.newContext({ baseURL: origin });
  const browserView = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await browserView.addInitScript("window.__name = value => value");
    const login = await native.post("/api/v1/auth/login", {
      headers: { "x-doca-client": "mobile" },
      data: { login: ownerLogin, password },
    });
    assert.equal(login.status(), 200, await login.text());
    const { sessionToken } = await login.json();
    assert.match(sessionToken, /^[a-f0-9]{64}$/);
    const issued = await native.post("/api/v1/auth/webview-ticket", { headers: { Authorization: `Bearer ${sessionToken}` } });
    assert.equal(issued.status(), 200, await issued.text());
    const { ticket } = await issued.json();
    const view = await browserView.newPage();
    let navigations = 0;
    let redemptions = 0;
    view.on("request", (pending) => {
      if (pending.isNavigationRequest() && pending.resourceType() === "document") navigations++;
      if (pending.url() === `${origin}/api/v1/auth/webview`) redemptions++;
    });
    view.on("pageerror", error => report.errors.push(error.message));
    const target = `/m/r/${candidate.documents.rich.id}`;
    const key = "Black text";
    const route = `/m/auth?${new URLSearchParams({ ticket, to: target, find: key })}`;
    await open(view, origin, route, ".sk-editable");
    await view.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    assert.equal(new URL(view.url()).hash, `#${target}?${new URLSearchParams({ find: key })}`);
    assert.equal(navigations, 1, "Opening the document reloaded the WebView page");
    assert.equal(redemptions, 1, "The WebView redeemed the ticket more than once");
    assert.equal(await view.locator('meta[name="theme-color"]').getAttribute("content"), "#1b1d20");
    await audit(view, "mobile-ticket-document");
  } finally {
    await browserView.close();
    await native.dispose();
  }
}

try {
  await Promise.all([login(context, origin, ownerLogin), login(second, origin, ownerLogin), login(otherContext, origin, otherLogin)]);
  if (originalContext) await login(originalContext, baselineOrigin, ownerLogin);
  const page = await context.newPage(), peer = await second.newPage(), otherPage = await otherContext.newPage();
  for (const p of [page, peer, otherPage]) {
    p.on("pageerror", error => { report.errors.push(error.message); });
    if (process.env.DOCA_APPEARANCE_QA_DEBUG) {
      p.on("websocket", socket => {
        socket.on("framereceived", ({ payload }) => {
          try { console.log(p === peer ? "peer" : p === page ? "owner" : "other", "ws", JSON.parse(String(payload)).type); } catch {}
        });
        socket.on("socketerror", error => console.log("ws error", error));
      });
      p.on("response", response => {
        if (response.url().endsWith("/me")) void response.json().then(body => console.log(p === peer ? "peer" : p === page ? "owner" : "other", "GET me", response.status(), body.preferences?.theme)).catch(() => {});
      });
    }
  }
  const before = await initialDocuments();
  await open(page, origin, "/preferences", ".theme-choices");
  await open(peer, origin, "/r/" + candidate.documents.rich.id, ".sk-editable");
  const openEditor = await peer.locator(resourceFormats.rich).elementHandle();
  await open(otherPage, origin, "/home");
  const dark = page.locator(".theme-choice").filter({ has: page.locator(".theme-preview.dark") });
  await dark.click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await peer.waitForFunction(() => document.querySelector(".sk-editor")?.getAttribute("data-color-mode") === "dark", undefined, { timeout: 7000 }).catch(async error => {
    console.log("Peer state", await peer.locator("html").getAttribute("data-theme"), await peer.locator(".sk-editor").getAttribute("data-color-mode"));
    throw error;
  });
  assert.equal(await otherPage.locator("html").getAttribute("data-theme"), "soft");
  assert.ok(await openEditor.evaluate(element => element.isConnected), "The open editor was remounted by the appearance change");
  const letter = peer.getByText("Black text", { exact: true });
  assert.notEqual(await letter.evaluate(element => getComputedStyle(element).color), "rgb(0, 0, 0)");
  report.behaviors.push("The Web preference control applies to a second live session while an independent account retains soft.");
  await audit(peer, "editor-rich-live");
  await checkMobileDocumentEntry();
  report.behaviors.push("The native ticket reached the dark editor and retained its search target in one page load.");

  for (const [id, route] of process.argv.includes("--editors-only") ? [] : routes) {
    try {
      await open(page, origin, route);
      await page.waitForFunction(() => document.documentElement.dataset.theme === "dark", undefined, { timeout: 4500 });
      await audit(page, `web-${id}`);
      console.log("Checked", id);
    } catch (error) {
      report.errors.push(`${id} ${route}: ${error instanceof Error ? error.message : error}`);
      await page.screenshot({ path: join(output, `web-${id}-error.png`), animations: "disabled" });
    }
  }
  if (!process.argv.includes("--editors-only")) {
    for (const [id, trigger, panel] of [
      ["search-dialog", ".sidebar-search", ".global-search"],
      ["create-menu", ".sidebar-create-entry", ".create-popover"],
      ["notifications-panel", '[data-entry-id="doca.notifications"]:visible', ".notification-panel"],
      ["account-menu", ".account-menu summary", ".account-menu-panel"],
    ] as const) {
      const overlay = await context.newPage();
      overlay.on("pageerror", error => report.errors.push(error.message));
      await open(overlay, origin, "/home");
      await overlay.locator(trigger).first().click();
      await overlay.locator(panel).first().waitFor({ timeout: 5000 });
      await audit(overlay, `web-${id}`);
      await overlay.close();
    }
    await open(page, origin, "/r/" + candidate.documents.rich.id, resourceFormats.rich);
    await page.locator("[data-permissions-trigger]").click();
    await audit(page, "web-document-permissions");

    const image = await sharp({ create: { width: 120, height: 80, channels: 3, background: "#c74332" } }).png().toBuffer();
    const upload = await context.request.post(`${origin}/api/v1/files/items?filename=appearance-fixture.png`, {
      data: image, headers: { origin, "content-type": "application/octet-stream" },
    });
    assert.ok(upload.ok(), await upload.text());
    const file = await upload.json() as { id: string; preview_url: string; version: number };
    await open(page, origin, "/files");
    await page.getByText("appearance-fixture.png", { exact: true }).first().dblclick({ timeout: 5000 });
    await page.locator(".file-large-preview-content img").waitFor({ timeout: 5000 });
    await audit(page, "web-image-preview");
    assert.deepEqual(await (await context.request.get(origin + file.preview_url)).body(), image);
    const cleanup = await context.request.delete(`${origin}/api/v1/files/items/${file.id}`, {
      headers: { origin }, data: { version: file.version },
    });
    assert.ok(cleanup.ok(), await cleanup.text());
  }
  for (const [key, selector] of Object.entries(resourceFormats)) {
    const id = candidate.documents[key as keyof typeof candidate.documents].id;
    await open(page, origin, "/r/" + id, selector);
    await page.waitForFunction(selector => document.querySelector(selector)?.getAttribute("data-color-mode") === "dark", selector);
    await audit(page, `editor-${key}`);
    if (key === "slides") {
      await page.getByRole("button", { name: /开始放映|Start slideshow/ }).click();
      const content = page.locator(".eppt-present .eppt-preview");
      await content.waitFor();
      assert.equal(await content.evaluate(element => getComputedStyle(element).backgroundColor), "rgb(255, 255, 255)");
      assert.equal(await content.getByText("Black slide text").evaluate(element => getComputedStyle(element).color), "rgb(0, 0, 0)");
      await audit(page, "slides-playback");
      await page.getByRole("button", { name: /退出放映|Exit slideshow/ }).click();
      await page.waitForFunction(() => document.querySelector(".eppt-slide")?.getAttribute("data-color-mode") === "dark");
      report.behaviors.push("Dark slide editing retained the original slide colors during playback.");
    }
    await page.locator(".document-mode-switch").getByRole("combobox").click();
    await page.getByRole("option", { name: /^(阅读|Read)$/ }).click();
    await page.waitForFunction(selector => document.querySelector(selector)?.getAttribute("data-color-mode") === "dark", selector);
    await audit(page, `readonly-${key}`);
    const mobile = await context.newPage();
    await mobile.setViewportSize({ width: 390, height: 844 });
    await open(mobile, origin, "/m/r/" + id, selector);
    await mobile.waitForFunction(selector => document.querySelector(selector)?.getAttribute("data-color-mode") === "dark", selector);
    await audit(mobile, `embedded-${key}`);
    await mobile.close();
  }
  await open(page, origin, "/preferences", ".theme-choices");
  await page.getByRole("button", { name: /清爽浅色|^Light / }).click();
  await peer.waitForFunction(() => document.querySelector(".sk-editor")?.getAttribute("data-color-mode") === "light");
  assert.deepEqual(await initialDocuments(), before);
  report.behaviors.push("The second open editor switched to light and stored document data stayed identical.");

  if (baseline && originalContext) {
    await candidate.db.deleteFrom("resource_visits").execute();
    for (const [id, route, beforeRoute, ready] of [
      ["home", "/home", "/home", ".workspace"],
      ["account", "/account", "/account", ".settings-shell"],
      ["rich", "/r/" + candidate.documents.rich.id, "/r/" + baseline.documents.rich.id, ".sk-editable"],
      ["markdown", "/r/" + candidate.documents.markdown.id, "/r/" + baseline.documents.markdown.id, ".markdown-body"],
      ["sheet", "/r/" + candidate.documents.sheet.id, "/r/" + baseline.documents.sheet.id, ".uos-editor"],
      ["canvas", "/r/" + candidate.documents.canvas.id, "/r/" + baseline.documents.canvas.id, "[data-aidcanvas]"],
      ["slides", "/r/" + candidate.documents.slides.id, "/r/" + baseline.documents.slides.id, ".eppt-workspace"],
    ]) {
      const currentPage = await context.newPage();
      const original = await originalContext.newPage();
      await open(currentPage, origin, route, ready);
      await open(original, baselineOrigin, beforeRoute, ready);
      if (id === "markdown" && process.env.DOCA_APPEARANCE_QA_DEBUG) {
        const samples = await Promise.all([original, currentPage].map(target => target.evaluate(() =>
          Object.fromEntries([".markdown-toolbar", ".toolbar", ".tool-group", ".doca-markdown .workspace", ".preview-pane", ".pane-label", ".markdown-body", ".cm-content"].map(selector => {
            const element = document.querySelector(selector)!;
            const { x, y, width, height } = element.getBoundingClientRect();
            const { padding, margin, color, backgroundColor, fontSize, borderWidth, colorScheme } = getComputedStyle(element);
            return [selector, { x, y, width, height, padding, margin, color, backgroundColor, fontSize, borderWidth, colorScheme }];
          })),
        )));
        await writeFile(join(output, "light-markdown-layout.json"), JSON.stringify(samples, null, 2));
      }
      // The sheet formula bar finishes expanding after the workbook loads.
      await Promise.all([original.waitForTimeout(1000), currentPage.waitForTimeout(1000)]);
      const [previous, current] = await Promise.all([
        original.screenshot({ path: join(output, `light-baseline-${id}.png`), animations: "disabled" }),
        currentPage.screenshot({ path: join(output, `light-current-${id}.png`), animations: "disabled" }),
      ]);
      const [a, b] = await Promise.all([sharp(previous).removeAlpha().raw().toBuffer(), sharp(current).removeAlpha().raw().toBuffer()]);
      let changedPixels = 0;
      for (let index = 0; index < a.length; index += 3)
        if (a[index] !== b[index] || a[index + 1] !== b[index + 1] || a[index + 2] !== b[index + 2]) changedPixels++;
      report.light.push({ id, changedPixels, total: a.length / 3 });
      await currentPage.close();
      await original.close();
    }
  }
} finally {
  await writeFile(join(output, "browser-audit.json"), JSON.stringify(report, null, 2));
  await browser.close();
  await candidate.app.close();
  await candidate.db.destroy();
  await baseline?.app.close();
  await baseline?.db.destroy();
}
console.log(JSON.stringify({ pages: report.pages.length, behaviors: report.behaviors, light: report.light, scriptErrors: report.errors }));
assert.deepEqual(report.errors, []);
