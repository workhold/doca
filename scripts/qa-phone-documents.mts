// After pnpm build, run pnpm exec tsx scripts/qa-phone-documents.mts.
// For mobile WebKit, install the matching Playwright engine and set DOCA_PHONE_BROWSER=webkit.
// This test owns the server, credentials, memory database and fake model.
import { seedHubRuntime } from "../tests/fixtures/hub-runtime.js";
import assert from "node:assert/strict";
import {
  mobileEditorScript,
  phoneBetasScript,
} from "../apps/mobile/src/mobile-editor-css.js";
import { chromium, webkit } from "playwright-core";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createTableBlock, tableCellAt } from "@smartdoca/slate/headless";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";
import {
  aiDefaults,
} from "../packages/core/src/modules/ai/config.js";
import { completionResponse } from "../tests/ai-mock.js";

const useWebKit = process.env.DOCA_PHONE_BROWSER === "webkit";
const out = resolve("artifacts/verification/slate-phase1", useWebKit ? "webkit" : "browser");
await mkdir(out, { recursive: true });
const web = resolve("apps/web/dist"),
  root = await mkdtemp(join(out, "storage-"));
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root } },
});
const { createApp } = await import("../apps/server/src/app/create-app.js");
const { storageRuntime } =
  await import("../apps/server/src/adapters/storage.js");
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const cred = { login: "phoneqa", password: randomBytes(24).toString("hex") };
const owner = {
  ...(await createUser(
    db,
    { ...cred, displayName: "评论测试" },
    { bootstrap: true },
  )),
  admin: 1,
};
const paragraph = (id: string, text: string) => ({
  id,
  type: "paragraph" as const,
  children: [{ text }],
});
const table = createTableBlock(2, 4);
["议题", "讨论内容", "说明", "结论", "设计", "议程", "记录", "Review 重点"].forEach(
  (v, i) =>
    (tableCellAt(table, Math.floor(i / 4), i % 4)!.children = [
      paragraph("item" + i, v),
    ]),
);
const children = [
  { ...paragraph("title", "会议纪要"), title: "h1" },
  paragraph("info", "会议安排与讨论内容"),
  paragraph("more", "Agenda 讨论要点"),
  paragraph("repeat", "哈哈哈哈"),
  table,
  paragraph("after", "会后整理与跟进"),
];
const item = await createContent(db).create(owner, {
  kind: "document",
  format: "rich_text",
  title: "会议纪要",
  initialContent: { schemaVersion: 2, children },
});

await seedHubRuntime(
  db,
  {
    ...aiDefaults,
    defaultModel: "test",
    vendors: [
      {
        id: "isolated",
        name: "Demo",
        provider: "compatible",
        baseUrl: "https://model.example.test/v1",
        apiKey: "isolated",
        enabled: true,
      },
    ],
    models: [
      {
        id: "test",
        vendorId: "isolated",
        model: "test",
        alias: "Demo",
        enabled: true,
        maxInput: 128000,
        maxOutput: 2000,
        tools: true,
      },
    ],
  },
  0,
);
const mock: typeof fetch = async (_url, init) => {
  const body = JSON.parse(String(init?.body));
  assert.equal(body.tools?.length ?? 0, 0);
  return completionResponse(
    {
      id: "demo",
      object: "chat.completion",
      created: 1,
      model: "test",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "优化后的文案" },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 52, completion_tokens: 7, total_tokens: 59 },
    },
    !!body.stream,
  );
};

const port = useWebKit ? 39187 : 39186,
  origin = "http://127.0.0.1:" + port;
const app = await createApp(db, {
  origin,
  staticDirectory: web,
  storage: storageRuntime(),
  ai: { memory: { driver: "sqlite", url: ":memory:" }, fetch: mock },
});
const browser = useWebKit
  ? await webkit.launch({ headless: true })
  : await chromium.launch({ channel: "chrome", headless: true });
try {
  await app.listen({ host: "127.0.0.1", port });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: "zh-CN",
    hasTouch: true,
    isMobile: true,
    serviceWorkers: "block",
  });
  const auth = await ctx.request.post(origin + "/api/v1/auth/login", {
    headers: { origin },
    data: cred,
  });
  assert.ok(auth.ok());
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const loc = (selector: string) => page.locator(selector);
  const shot = (name: string) =>
    page.screenshot({ path: join(out, name + ".png") });
  const doc = origin + "/#/r/" + item.id;
  const open = async () => {
    await page.goto(doc);
    await page.getByText("Review 重点", { exact: true }).first().waitFor();
    await page
      .getByText(/已保存到云端/)
      .last()
      .waitFor({ state: "attached" });
  };
  const choose = async (text: string, anchor = 0, focus = 6) => {
    // The browser selection API is deterministic in headless Chrome. Native
    // handles and the OS context menu require a separate device check.
    const node = page.getByText(text, { exact: true }).first();
    await node.scrollIntoViewIfNeeded();
    await node.evaluate((el, { anchor, focus }) => {
      const first = document
        .createTreeWalker(el, NodeFilter.SHOW_TEXT)
        .nextNode()!;
      window.getSelection()!.setBaseAndExtent(first, anchor, first, focus);
    }, { anchor, focus });
    const button = loc(".compact-selection .doca-comment-trigger");
    await button.waitFor();
    const box = await button.boundingBox();
    assert.ok(
      box &&
        box.x >= 0 &&
        box.x + box.width <= page.viewportSize()!.width &&
        box.y >= 0 &&
        box.y + box.height <= page.viewportSize()!.height,
    );
  };
  const prefs = async (editor: boolean, ai: boolean) => {
    await page.goto(origin + "/#/preferences");
    for (const [flag, value] of [
      ["editor", editor],
      ["ai", ai],
    ] as const) {
      const control = loc('[aria-describedby="phone-' + flag + '-hint"]');
      if ((await control.getAttribute("aria-checked")) !== String(value))
        await control.tap();
      assert.equal(await control.getAttribute("aria-checked"), String(value));
    }
    await open();
  };
  await open();
  assert.equal(await loc(".phone-doc-actions,.phone-toolbar").count(), 0);
  const outsideTable = page.getByText("Agenda 讨论要点", { exact: true }).first();
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: width * 2 });
    await choose("Review 重点");
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    const menu = await loc(".compact-selection").boundingBox();
    assert.ok(menu && menu.x >= 0 && menu.x + menu.width <= width && menu.height === 44);
    await shot("table-" + width);
    // Slate React throttles selection changes for 100 ms. Keep the selection,
    // tap and next viewport's selection in separate gestures on WebKit.
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => getSelection()?.toString()), "Review");
    await outsideTable.tap();
    await loc(".compact-selection").waitFor({ state: "hidden" });
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => getSelection()?.isCollapsed), true);
  }
  await choose("Review 重点");
  await loc(".compact-selection .doca-comment-trigger").tap();
  await loc(".content-comments textarea").fill("Comment308");
  await loc(".content-comments .send-comment").tap();
  await loc(".content-comments")
    .getByText("Comment308", { exact: true })
    .waitFor();
  await page.reload();
  await loc(".editor-panel-toggle").tap();
  await loc(".content-comments")
    .getByText("Comment308", { exact: true })
    .waitFor();
  // The last column starts outside the table viewport after reload. Its
  // overlay must neither widen the page nor cover an unrelated column.
  const quote = loc(".content-comments .comment-quote").first();
  const target = page.getByText("Review 重点", { exact: true }).first();
  const tableOffset = () => target.evaluate(el => {
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      if (parent.scrollWidth > parent.clientWidth && getComputedStyle(parent).overflowX === "auto")
        return parent.scrollLeft;
    }
    throw new Error("Missing scrollable table");
  });
  assert.equal(await tableOffset(), 0);
  assert.equal(await loc(".comment-range-mark").count(), 0);
  await quote.tap();
  await loc(".comment-range-mark").first().waitFor();
  assert.ok((await tableOffset()) > 0);
  const mark = await loc(".comment-range-mark").first().boundingBox();
  assert.ok(mark && mark.x >= 0 && mark.x + mark.width <= page.viewportSize()!.width);
  const overflow = await loc(".editor-content").evaluate(el => el.scrollWidth - el.clientWidth);
  assert.ok(overflow <= 1);
  await shot("comment");
  await loc('.content-comments [aria-label="收起内容评论"]').tap();
  await prefs(true, false);
  await loc(".phone-mode").tap();
  await loc(".phone-toolbar").waitFor();
  assert.equal(await loc(".phone-ask").count(), 0);
  await loc(".phone-mode").tap();
  await prefs(false, true);
  assert.equal(await loc(".phone-mode").count(), 0);
  await loc(".phone-doc-actions .phone-ask").tap();
  await loc(".phone-ai-choices button").first().tap();
  await loc(".phone-ai-answer").waitFor();
  assert.equal(await loc(".phone-ai-confirm .primary").count(), 0);
  await loc(".phone-assistant header button").tap();
  await prefs(true, true);
  await loc(".phone-mode").tap();
  await loc(".phone-toolbar").waitFor();
  await choose("Agenda 讨论要点");
  await loc(".compact-selection .phone-ask").tap();
  await loc(".phone-ai-choices button").first().tap();
  await loc(".phone-ai-confirm .primary").waitFor();
  assert.ok((await loc(".editor-content").innerText()).includes("Agenda"));
  await shot("preview");
  await loc(".phone-ai-confirm .primary").tap();
  await loc(".editor-content")
    .getByText(/优化后的文案/)
    .first()
    .waitFor();
  await loc(".phone-toolbar [aria-label=撤销]").tap();
  await loc(".editor-content")
    .getByText("Agenda 讨论要点", { exact: true })
    .waitFor();
  // Searching non-overlapping matches would skip this reversed middle pair.
  await choose("哈哈哈哈", 3, 1);
  await loc(".compact-selection .phone-ask").tap();
  await loc(".phone-ai-choices button").first().tap();
  await loc(".phone-ai-confirm .primary").tap();
  await loc(".editor-content").getByText("哈优化后的文案哈", { exact: true }).waitFor();
  await shot("overlap");
  await loc(".phone-toolbar [aria-label=撤销]").tap();
  await loc(".editor-content").getByText("哈哈哈哈", { exact: true }).waitFor();
  await page.setViewportSize({ width: 844, height: 390 });
  await loc('.phone-toolbar [aria-label="文字格式"]').tap();
  await shot("landscape");
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(origin + "/#/documents?from=dsh&layout=compact");
  await loc(".document-table-row").first().waitFor();
  await open();
  // A fixed outline button must clear the text even when scrolling aligns
  // the first line with the button.
  const outline = loc(".outline-floating-toggle");
  const launcher = await outline.boundingBox();
  const heading = await loc(".editor-content").getByText("会议纪要", { exact: true }).first().boundingBox();
  assert.ok(launcher && heading && launcher.width >= 24 && launcher.x >= 0);
  assert.ok(launcher.x + launcher.width <= heading.x, "Outline overlaps the DSH text column");
  await outline.tap();
  await loc(".outline-drawer-panel").waitFor();
  await page.keyboard.press("Escape");
  await loc(".outline-drawer-panel").waitFor({ state: "hidden" });
  // A comment launcher inside the scroller can obscure the last table column
  // even if the text is initially below it. Check the entire scrolling area.
  const checkCommentButton = async () => {
    const toggle = loc(".editor-panel-toggle");
    await toggle.locator(".comment-control-count").waitFor();
    assert.equal(await toggle.innerText(), "1");
    const button = await toggle.boundingBox();
    const scroll = await loc(".main-scroll").boundingBox();
    const share = await loc(".document-topbar-actions .share-button").boundingBox();
    assert.ok(button && scroll && button.y + button.height <= scroll.y,
      "DSH comment button overlaps the document viewport");
    assert.ok(share && Math.abs(share.y - button.y) < 4,
      "DSH comment count forces the document actions onto another row");
    assert.ok(button.x >= 0 && button.x + button.width <= page.viewportSize()!.width);
    assert.ok(await toggle.evaluate(el => {
      const r = el.getBoundingClientRect();
      return el.scrollWidth <= el.clientWidth + 1 &&
        document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("button") === el;
    }));
  };
  const checkDshComments = async () => {
    await checkCommentButton();
    await loc(".editor-panel-toggle").tap();
    await loc(".content-comments").getByText("Comment308", { exact: true }).waitFor();
    await quote.tap();
    await loc(".comment-range-mark").first().waitFor();
    assert.ok((await tableOffset()) > 0);
    await loc('.content-comments [aria-label="收起内容评论"]').tap();
    await loc(".content-comments").waitFor({ state: "hidden" });
    await checkCommentButton();
  };
  await checkDshComments();
  // Return focus from the comment drawer before starting a new selection.
  await outsideTable.tap();
  await page.waitForTimeout(150);
  await choose("Agenda 讨论要点");
  assert.equal(
    await loc(
      ".phone-doc-actions,.phone-toolbar,.ai-document-trigger,.ai-reference-button",
    ).count(),
    0,
  );
  await shot("dsh");
  await loc(".document-mode-switch .select-trigger").tap();
  await page.getByRole("option", { name: "阅读", exact: true }).tap();
  await loc("#editor-toolbar-slot[hidden]").waitFor({ state: "attached" });
  await checkDshComments();
  const handoff = page.url();
  const params = new URLSearchParams(new URL(handoff).hash.split("?")[1]);
  assert.equal(params.get("from"), "dsh");
  assert.equal(params.get("layout"), "compact");
  // The side pane has no sessionStorage from the main pane.
  const desktop = await browser.newContext({
    storageState: await ctx.storageState(), locale: "zh-CN", serviceWorkers: "block",
  });
  for (const url of [handoff, doc]) {
    const pane = await desktop.newPage();
    pane.setDefaultTimeout(20000);
    pane.on("pageerror", (e) => errors.push(e.message));
    await pane.goto(url);
    const text = pane.getByText("Agenda 讨论要点", { exact: true }).first();
    await pane.getByText(/已保存到云端/).last().waitFor({ state: "attached" });
    await text.click();
    await pane.waitForFunction(() => document.activeElement?.getAttribute("contenteditable") === "true");
    // Slate throttles the initial caret update by 100ms. Wait for that separate
    // gesture before extending the selection from the start of the paragraph.
    await pane.waitForTimeout(200);
    await text.evaluate(el => {
      const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!;
      window.getSelection()!.setBaseAndExtent(node, 0, node, 6);
    });
    const actions = pane.locator(".comment-action-divider");
    await actions.locator(".doca-comment-trigger").waitFor();
    assert.equal(await pane.evaluate(() => getSelection()?.toString()), "Agenda");
    assert.equal(await actions.locator(".ai-reference-button").count(), url === doc ? 1 : 0);
    assert.equal(await pane.locator(".phone-toolbar").count(), 0);
    assert.equal(await pane.locator(".app-shell").getAttribute("data-workspace-layout"), url === doc ? null : "compact");
    await pane.screenshot({ path: join(out, url === doc ? "desktop.png" : "handoff.png") });
    if (url === handoff) {
      // A complete keyboard gesture must show the actions in the DSH pane.
      await pane.keyboard.press("ArrowRight");
      await actions.waitFor({ state: "hidden" });
      // Allow the caret move to settle before the next selection gesture.
      await pane.waitForTimeout(150);
      await pane.keyboard.press(process.platform === "darwin" ? "Meta+Shift+ArrowLeft" : "Control+Shift+ArrowLeft");
      await actions.locator(".doca-comment-trigger").waitFor();
      assert.equal(await pane.evaluate(() => getSelection()?.toString()), "Agenda");
    } else {
      assert.equal(await pane.locator(".topbar .editor-panel-toggle").count(), 0);
    }
    await pane.close();
  }
  await desktop.close();
  // Exercise the App's real layout and preference injection on a fresh page.
  // The WebView and system keyboard are checked separately on Android.
  const embedded = await ctx.newPage();
  embedded.on("pageerror", (e) => errors.push(e.message));
  await embedded.addInitScript({
    content: mobileEditorScript + phoneBetasScript({ editor: true, ai: true }),
  });
  await embedded.goto(origin + "/#/m/r/" + item.id);
  await embedded.getByText("Review 重点", { exact: true }).first().waitFor();
  const mode = embedded.locator(".phone-mode");
  const scroll = embedded.locator(".main-scroll");
  const checkRow = async () => {
    await scroll.evaluate((area) => {
      area.scrollTop = 200;
    });
    const button = await mode.boundingBox();
    const area = await scroll.boundingBox();
    assert.ok(button && area && button.y + button.height <= area.y);
  };
  await checkRow();
  await mode.tap();
  await embedded.locator(".phone-toolbar").waitFor();
  await checkRow();
  await embedded.locator(".editor-panel-toggle").tap();
  await embedded.locator(".content-comments").waitFor();
  await checkRow();
  await embedded.locator(".editor-panel-toggle").tap();
  await embedded.locator(".content-comments").waitFor({ state: "hidden" });
  await mode.tap();
  await embedded.locator(".phone-toolbar").waitFor({ state: "hidden" });
  await embedded.close();
  assert.deepEqual(errors, []);
  console.log(
    "Passed mobile Web comments, beta settings, preview, replacement, undo and DSH checks.",
  );
} finally {
  await browser.close();
  await app.close();
  await db.destroy();
  await rm(root, { recursive: true, force: true });
}
