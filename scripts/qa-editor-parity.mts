// Run against a built Web bundle with synthetic documents and in-memory SQLite.
import assert from "node:assert/strict";
import { CanvasModel } from "@smartdoca/canvas/model";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, webkit, type Page } from "playwright-core";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";

import { createEditorDocument, createTable } from "@smartdoca/slate/headless";
import { mobileEditorScript } from "../apps/mobile/src/mobile-editor-css.js";
const output = resolve(
  process.env.DOCA_QA_OUTPUT ?? "artifacts/verification/editor-parity",
);
const profiles = ["desktop", "dark", "tablet", "mobile"] as const;
const surfaces = {
  rich_text: ".sk-editable[data-slate-editor]",
  markdown: ".exmd-editor .workspace",
  spreadsheet: ".uos-editor__canvas canvas",
  presentation: ".eppt-slide",
  canvas: ".canvas-host canvas",
} as const;
type Format = keyof typeof surfaces;
const geometry = [
  ".toolbar-link-form",
  ".sk-page",
  ".sk-editable",
  ".sk-code-editor",
  ".sk-table-block",
  ".markdown-toolbar",
  ".exmd-editor",
  ".cm-scroller",
  ".preview-pane",
  ".uos-editor",
  ".uos-office-popover",
  ".uos-inline-insert-form",
  ".uos-office-toolbar",
  ".uos-editor__canvas",
  ".eppt-toolbar",
  ".eppt-workspace",
  ".eppt-slide",
  ".eppt-thumb",
  ".canvas-host",
  ".zoom-controls",
  "#editor-toolbar-slot",
];
const engine = process.env.DOCA_ENGINE === "webkit" ? webkit : chromium;
const records: Record<string, unknown> = {};
const passed: string[] = [];
async function capture(page: Page, name: string) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(550);
  const state = await page.evaluate((selectors) => {
    const boxes = Object.fromEntries(
      selectors.flatMap((selector) => {
        const element = document.querySelector(selector);
        if (!element || !element.getClientRects().length) return [];
        const { x, y, width, height } = element.getBoundingClientRect();
        return [
          [selector, [x, y, width, height].map((n) => Math.round(n * 10) / 10)],
        ];
      }),
    );
    const controls = Array.from(
      document.querySelectorAll(
        "button,select,[role=button],[role=combobox],summary",
      ),
    )
      .filter(
        (e) =>
          e.getClientRects().length &&
          getComputedStyle(e).visibility !== "hidden",
      )
      .map((e) => [
        e.getAttribute("aria-label") ||
          e.getAttribute("title") ||
          e.textContent?.trim().slice(0, 45) ||
          "",
        e.matches(":disabled,[aria-disabled=true]"),
        e.getAttribute("aria-pressed"),
        ...["x", "y", "width", "height"].map(
          (k) =>
            Math.round(
              e.getBoundingClientRect()[k as "x" | "y" | "width" | "height"] *
                10,
            ) / 10,
        ),
      ]);
    // Include icon and text geometry, not just the outer toolbar boxes.
    const properties = [
      "padding-top",
      "padding-right",
      "padding-bottom",
      "padding-left",
      "margin-top",
      "margin-right",
      "margin-bottom",
      "margin-left",
      "row-gap",
      "column-gap",
      "align-items",
      "align-self",
      "justify-content",
      "justify-items",
      "text-align",
      "vertical-align",
      "line-height",
      "font-family",
      "font-size",
      "font-weight",
      "letter-spacing",
      "white-space",
      "flex-direction",
      "flex-wrap",
      "border-radius",
      "border-width",
      "box-sizing",
      "overflow-x",
      "overflow-y",
    ];
    const layout = [];
    for (const el of document.querySelectorAll(
      "button,select,summary,textarea,input,svg,[role=button],[role=combobox],[role=toolbar],[role=dialog]," +
        selectors.join(",") +
        ",.sk-block-frame,.sk-block-frame p,.sk-table-block td,.sk-table-block th,.sk-floating,.sk-code-body,.sk-page-shell," +
        ".surface-editor,.editor-columns,.editor-content,.doca-markdown,.exmd-toolbar,.tool-group,.editor-pane,.preview-pane,.cm-line,.markdown-body p," +
        ".uos-office-group,.uos-office-line,.uos-office-stack,.uos-office-icon,.eppt-toolbar>*,.eppt-workspace>*,.eppt-link-popover,.eppt-slide>*," +
        ".canvas-app,.canvas-host,.selection-actions,.zoom-controls,.exmd-selection-toolbar,.document-find-panel,canvas",
    )) {
      const r = el.getBoundingClientRect();
      if (
        !r.width ||
        !r.height ||
        r.bottom <= 0 ||
        r.top >= innerHeight ||
        r.left >= innerWidth ||
        r.right <= 0
      )
        continue;
      const css = getComputedStyle(el);
      if (
        css.visibility !== "visible" ||
        css.display === "none" ||
        css.opacity === "0"
      )
        continue;
      const previous = el.previousElementSibling?.getBoundingClientRect();
      const rect = [r.x, r.y, r.width, r.height];
      if (previous && previous.width && previous.height)
        rect.push(r.left - previous.right, r.top - previous.bottom);
      const text = [];
      for (const node of el.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim())
          continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const line of range.getClientRects())
          text.push([line.x, line.y, line.width, line.height]);
      }
      layout.push({
        tag: el.localName,
        rect,
        text,
        style: properties.map((k) => css.getPropertyValue(k)),
      });
    }
    return {
      layout,
      properties,
      boxes,
      controls,
      width: document.documentElement.scrollWidth,
      viewport: innerWidth,
    };
  }, geometry);
  records[name] = state;
  await page.screenshot({
    path: resolve(output, name + ".png"),
    animations: "disabled",
    caret: "hide",
  });
  console.log(name, state.controls.length, state.width);
}
await mkdir(output, { recursive: true });
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root: resolve(output, "storage") } },
});
const { createApp } = await import("../apps/server/src/app/create-app.js");
const { storageRuntime } =
  await import("../apps/server/src/adapters/storage.js");
const port = Number(process.env.DOCA_QA_PORT ?? 39781);
const origin = `http://127.0.0.1:${port}`;
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const app = await createApp(db, {
  origin,
  staticDirectory: resolve(process.argv[2] ?? "apps/web/dist"),
  storage: storageRuntime(),
  ai: { memory: { driver: "sqlite", url: ":memory:" } },
});
const browser = await engine.launch({
  ...(engine === chromium ? { channel: "chrome" } : {}),
  headless: true,
});
const password = "isolated-office-qa-2026";
const errors: string[] = [];
try {
  await app.listen({ host: "127.0.0.1", port });
  const owner = {
    ...(await createUser(
      db,
      {
        login: "office-owner",
        displayName: "Owner",
        password,
      },
      { bootstrap: true },
    )),
    admin: 1,
  };
  const content = createContent(db);
  const formats = Object.keys(surfaces) as Format[];
  const md =
    "# 功能核对\n\nEditor parity 0123 中文测试。\n\n**Bold** and *italic*\n\n- 列表一\n- 列表二\n\n" +
    Array.from(
      { length: 48 },
      (_, i) => "段落 " + (i + 1) + " · Review the editor controls.",
    ).join("\n\n");
  for (const profile of profiles) {
    if (
      process.env.DOCA_PROFILES &&
      !process.env.DOCA_PROFILES.split(",").includes(profile)
    )
      continue;
    const items = new Map<Format, string>();
    for (const format of formats) {
      const { id } = await content.create(owner, {
        kind: "document",
        format,
        title: "编辑器测试",
        ...(format === "markdown"
          ? { markdown: md }
          : format === "rich_text"
            ? {
                initialContent: createEditorDocument([
                  {
                    id: randomUUID(),
                    type: "paragraph",
                    children: [{ text: "Editor parity 0123 中文测试。" }],
                  },
                  {
                    id: randomUUID(),
                    type: "paragraph",
                    children: [
                      { bold: true, text: "Bold" },
                      { text: " and " },
                      { italic: true, text: "italic" },
                    ],
                  },
                  {
                    id: randomUUID(),
                    type: "code-block",
                    language: "typescript",
                    code: "const result = [1, 2, 3];",
                    children: [{ text: "" }],
                  },
                  createTable(3, 4, randomUUID),
                ]),
              }
            : {}),
      });
      items.set(format, id);
    }
    const mobile = profile === "mobile";
    const context = await browser.newContext({
      locale: "zh-CN",
      colorScheme: profile === "dark" ? "dark" : "light",
      viewport: mobile
        ? { width: 390, height: 844 }
        : profile === "dark"
          ? { width: 1024, height: 768 }
          : profile === "tablet"
            ? { width: 820, height: 960 }
            : { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      isMobile: mobile,
      hasTouch: mobile,
      reducedMotion: "reduce",
    });
    // Both WebView injection points are exercised. The old bootstrap needs a root element.
    if (mobile)
      await context.addInitScript({
        content:
          process.env.DOCA_PARITY_EARLY === "1"
            ? mobileEditorScript
            : "if(document.documentElement){" +
              mobileEditorScript +
              "}else{document.addEventListener('DOMContentLoaded',()=>{" +
              mobileEditorScript +
              "},{once:true})}",
      });
    const response = await context.request.post(origin + "/api/v1/auth/login", {
      headers: { origin },
      data: { login: "office-owner", password },
    });
    assert.equal(response.status(), 200);
    const me = await (await context.request.get(origin + "/api/v1/me")).json();
    const prefs = me.preferences;
    const theme = profile === "dark" ? "dark" : "light";
    if (prefs.theme !== theme) {
      const change = await context.request.put(
        origin + "/api/v1/me/preferences",
        {
          headers: { origin },
          data: {
            version: prefs.version,
            theme,
            density: prefs.density,
            defaultSort: prefs.default_sort,
            sortOrder: prefs.sort_order,
          },
        },
      );
      assert.equal(change.status(), 200, await change.text());
    }
    for (const format of formats) {
      if (
        process.env.DOCA_FORMATS &&
        !process.env.DOCA_FORMATS.split(",").includes(format)
      )
        continue;
      const name = profile + "-" + format;
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      page.on("pageerror", (error) => errors.push(name + " " + error.message));
      try {
        await page.goto(
          origin + (mobile ? "/#/m/r/" : "/#/r/") + items.get(format),
        );
        if (mobile) await page.evaluate(mobileEditorScript);
        await page.locator(surfaces[format]).first().waitFor();
        if (!mobile)
          await page
            .getByText(/已保存到云端/)
            .last()
            .waitFor({ state: "attached" });
        if (format === "rich_text")
          await page.locator(".sk-code-editor").first().waitFor();
        if (format === "markdown")
          await page
            .locator(".cm-content:visible,.preview-pane:visible")
            .first()
            .waitFor();
        await page.waitForFunction(
          (expected) => document.documentElement.dataset.theme === expected,
          theme,
        );
        await capture(page, name);
        if (
          profile !== "desktop" &&
          !(profile !== "mobile" && format === "spreadsheet")
        )
          continue;
        if (format === "canvas") {
          const read = async () => {
            const preview = await page.request.get(
              origin + "/api/v1/ai/resources/" + items.get(format) + "/preview",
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

          await page
            .locator('.template-starter [data-canvas-insert="template:retro"]')
            .click();
          await page.locator(".template-starter").waitFor({ state: "hidden" });
          await saved(1);
          const host = page.locator(".canvas-host");
          const bounds = await host.boundingBox();
          assert(bounds);
          await host.click({
            position: { x: bounds.width / 2 - 240, y: bounds.height / 2 - 108 },
          });
          await page
            .locator('.selection-actions [aria-label="复制"]')
            .waitFor();
          await capture(page, name + "-selection");
          await page
            .locator(".board-history-controls")
            .getByRole("button", { name: /^撤销/ })
            .first()
            .click();
          await saved(0);
          passed.push("Canvas template, object selection and undo");
        }
        if (format === "rich_text") {
          await page
            .locator(".sk-editable")
            .getByText("Bold", { exact: true })
            .first()
            .dblclick();
          await page.waitForFunction(
            () => window.getSelection()?.toString().trim() === "Bold",
          );
          await page.locator(".sk-floating:visible").first().waitFor();
          await capture(page, name + "-selection");
          await page.keyboard.press("ArrowRight");
          if (process.env.DOCA_RAPID_LINK !== "1")
            await page
              .locator(".sk-floating:visible")
              .waitFor({ state: "hidden" });
          await page.keyboard.press("ControlOrMeta+k");
          const url = page.locator(".toolbar-link-menu[open] input:focus");
          await url.waitFor();
          await capture(page, name + "-link");
          await url.click({ trial: true, timeout: 2000 });
          await page.keyboard.insertText("https://example.test/");
          assert.equal(await url.inputValue(), "https://example.test/");
          await page.keyboard.press("Escape");
          await page.locator(".sk-editable[data-slate-editor]:focus").waitFor();
          passed.push("Slate floating selection toolbar and link focus return");
        }
        if (format === "markdown") {
          const pane = page.locator(".editor-pane .cm-content");
          const view = page.locator(".markdown-toolbar .view-switcher button");
          const preview = page.locator(".preview-pane");
          await view.nth(1).click();
          await pane.waitFor();
          await preview
            .getByText("功能核对", { exact: true })
            .first()
            .waitFor();
          await capture(page, name + "-split");
          await view.nth(2).click();
          await pane.waitFor({ state: "hidden" });
          await preview.waitFor();
          await capture(page, name + "-preview");
          await view.first().click();
          await pane.waitFor();
          await preview.waitFor({ state: "hidden" });
          passed.push("Markdown split, preview and source");
          await pane.click();
          await page.keyboard.press("ControlOrMeta+Home");
          await page.keyboard.insertText("QA-EDIT");
          await pane
            .getByText(/QA-EDIT/)
            .first()
            .waitFor();
          await page.keyboard.press("ControlOrMeta+z");
          await pane
            .getByText(/QA-EDIT/)
            .first()
            .waitFor({ state: "hidden" });
          await page.keyboard.press("ControlOrMeta+Shift+z");
          await pane
            .getByText(/QA-EDIT/)
            .first()
            .waitFor();
          await page.keyboard.press("ControlOrMeta+s");
          await page.waitForTimeout(800);
          await page.reload();
          await pane
            .getByText(/QA-EDIT/)
            .first()
            .waitFor();
          passed.push("Markdown edit, undo, redo and reload");
          await pane.click();
          await page.keyboard.press("ControlOrMeta+f");
          const search = page.locator(".document-find-panel input").first();
          await search.fill("段落 46");
          await page.waitForFunction(() => {
            const area = document.querySelector(".editor-pane")!;
            const inner = area.querySelector(".cm-scroller")!;
            const hit = [...area.querySelectorAll(".cm-line")]
              .find((el) => el.textContent?.includes("段落 46"))
              ?.getBoundingClientRect();
            return (
              hit &&
              hit.top > 0 &&
              hit.bottom < innerHeight &&
              area.scrollTop + inner.scrollTop > 0
            );
          });
          await page.locator(".exmd-selection-toolbar:visible").waitFor();
          await capture(page, name + "-find");
          await search.press("Escape");
          await search.waitFor({ state: "hidden" });
          passed.push("Markdown find and scroll");
        }
        if (format === "spreadsheet") {
          await page
            .locator(".uos-editor__canvas")
            .first()
            .click({ position: { x: 88, y: 49 } });
          await page.keyboard.press("ControlOrMeta+k");
          await page
            .locator(".uos-inline-insert-form input:visible")
            .first()
            .waitFor();
          await capture(page, name + "-link");
          await page.keyboard.press("Escape");
          await page
            .locator(".uos-inline-insert-form")
            .waitFor({ state: "hidden" });
          passed.push("Sheet link dialog and Escape");
        }
        if (format === "presentation") {
          await page
            .locator(".eppt-slide")
            .first()
            .click({ position: { x: 40, y: 50 } });
          await page.keyboard.press("ControlOrMeta+a");
          await page.keyboard.press("ControlOrMeta+k");
          await page.locator(".eppt-link-popover input:focus").waitFor();
          await capture(page, name + "-link");
          await page.keyboard.press("Escape");
          await page.locator(".eppt-link-popover").waitFor({ state: "hidden" });
          passed.push("Slides selection, link dialog, focus and Escape");
        }
      } catch (e) {
        const message = name + " " + String(e);
        console.error(message.slice(0, 550));
        errors.push(message);
        await page
          .screenshot({ path: resolve(output, name + "-failure.png") })
          .catch(() => {});
      } finally {
        await page.close();
      }
    }
    await context.close();
  }
} finally {
  await writeFile(
    resolve(output, "results.json"),
    JSON.stringify({ records, passed, errors }, null, 2),
  );
  await browser.close();
  await app.close();
  await db.destroy();
}
if (errors.length) process.exitCode = 1;
