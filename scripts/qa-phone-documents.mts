// After pnpm build, run pnpm exec tsx scripts/qa-phone-documents.mts.
// This test owns the server, credentials, memory database and fake model.
import assert from "node:assert/strict";
import {
  mobileEditorScript,
  phoneBetasScript,
} from "../apps/mobile/src/mobile-editor-css.js";
import { chromium } from "playwright-core";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createTableBlock, tableCellAt } from "@smartdoca/slate/headless";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";
import {
  saveAIConfig,
  aiDefaults,
} from "../packages/core/src/modules/ai/config.js";
import { completionResponse } from "../tests/ai-mock.js";

const out = resolve("artifacts/verification/issue-308/browser");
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
  type: "paragraph",
  children: [{ text }],
});
const table = createTableBlock(2, 2);
["议题", "讨论内容", "设计", "Review 重点"].forEach(
  (v, i) =>
    (tableCellAt(table, Math.floor(i / 2), i % 2)!.children = [
      paragraph("item" + i, v),
    ]),
);
const children = [
  { ...paragraph("title", "会议纪要"), title: "h1" },
  paragraph("info", "会议安排与讨论内容"),
  paragraph("more", "Agenda 讨论要点"),
  table,
  paragraph("after", "会后整理与跟进"),
];
const item = await createContent(db).create(owner, {
  kind: "document",
  format: "rich_text",
  title: "会议纪要",
  initialContent: { schemaVersion: 2, children },
});

await saveAIConfig(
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

const port = 39186,
  origin = "http://127.0.0.1:" + port;
const app = await createApp(db, {
  origin,
  staticDirectory: web,
  storage: storageRuntime(),
  ai: { memory: { driver: "sqlite", url: ":memory:" }, fetch: mock },
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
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
  page.setDefaultTimeout(10000);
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
  const choose = async (text: string) => {
    // The browser selection API is deterministic in headless Chrome. Native
    // handles and the OS context menu require a separate device check.
    const node = page.getByText(text, { exact: true }).first();
    await node.scrollIntoViewIfNeeded();
    await node.evaluate((el) => {
      const first = document
        .createTreeWalker(el, NodeFilter.SHOW_TEXT)
        .nextNode()!;
      const range = document.createRange();
      range.setStart(first, 0);
      range.setEnd(first, 6);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    });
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
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: width * 2 });
    await choose("Review 重点");
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    await shot("table-" + width);
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await loc(".compact-selection").waitFor({ state: "hidden" });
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
  await page.setViewportSize({ width: 844, height: 390 });
  await loc('.phone-toolbar [aria-label="文字格式"]').tap();
  await shot("landscape");
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(origin + "/#/documents?from=dsh&layout=compact");
  await loc(".document-table-row").first().waitFor();
  await open();
  await choose("Agenda 讨论要点");
  assert.equal(
    await loc(
      ".phone-doc-actions,.phone-toolbar,.ai-document-trigger,.ai-reference-button",
    ).count(),
    0,
  );
  await shot("dsh");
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
