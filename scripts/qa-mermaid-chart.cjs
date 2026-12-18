// Run with scripts/qa-media-header-server.mts in the isolated fixture.
if (process.env.DOCA_QA_ISOLATED !== "1") throw new Error("Isolated fixture only");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { setTimeout: delay } = require("node:timers/promises");
const { chromium } = require("playwright-core");
const examples = require("../tests/fixtures/mermaid-diagrams.json");

const origin = "http://127.0.0.1:" + (process.env.DOCA_QA_PORT ?? 39361);
const output = process.env.DOCA_QA_OUTPUT ?? "artifacts/verification/mermaid-chart";
const mermaid = "flowchart LR\n  A[开始] -->|提交| B{审核}\n  B --> C[完成]";
const shortMermaid = "flowchart LR\n  A --> C";
const wideMermaid = "flowchart LR\n  " + Array.from({ length: 10 }, (_, index) => `N${index}[处理步骤 ${index + 1}]`).join(" --> ");
const tallMermaid = wideMermaid.replace("flowchart LR", "flowchart TD");

(async () => {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      permissions: ["clipboard-read", "clipboard-write"],
      acceptDownloads: true,
    });
    const page = await context.newPage();
    const peer = await context.newPage();
    const errors = [];
    const checks = [];
    const pass = label => { checks.push(label); console.log("PASS " + label); };
    for (const tab of [page, peer]) tab.on("pageerror", error => errors.push(error.message));
    const updates = [];
    page.on("websocket", socket => socket.on("framesent", ({ payload }) => {
      try {
        const frame = JSON.parse(String(payload));
        if (frame.type === "update") updates.push(frame);
      } catch {
        // Transport frames need not be JSON.
      }
    }));
    const request = async (path, data, method = "GET") => {
      const response = await context.request.fetch(origin + "/api/v1" + path, {
        method, headers: { origin }, data,
      });
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    };
    await request("/auth/login", { login: "mediaqa", password: "isolated-media-header-2026" }, "POST");
    const document = await request("/resources", { title: "Mermaid 图表验收", kind: "document", format: "rich_text" }, "POST");
    const openDocument = async (tab, id) => {
      await tab.goto(origin + "/#/r/" + id);
      await tab.locator('.sk-editable[contenteditable="true"]').waitFor();
    };
    const save = tab => tab.getByText("已保存到云端", { exact: true }).waitFor({ state: "attached" });
    const addFromToolbar = async (tab, name) => {
      const toolbar = tab.locator(".editor-fixed-toolbar");
      const button = toolbar.getByRole("button", { name, exact: true });
      if (!(await button.isVisible())) await toolbar.locator(".toolbar-overflow > summary").click();
      await button.click();
    };
    const view = (block, label) => block.getByRole("button", { name: label, exact: true }).press("Enter");
    const waitForControls = (tab, visible) => tab.waitForFunction(visible => {
      const controls = getComputedStyle(document.querySelector(".sk-mermaid-views"));
      return controls.opacity === (visible ? "1" : "0")
        && controls.pointerEvents === (visible ? "auto" : "none");
    }, visible, { timeout: 5000 });
    const imageReady = (tab, selector) => tab.waitForFunction(selector =>
      [...document.querySelectorAll(selector)].some(image => image.complete && image.naturalWidth > 0), selector);
    const moveToBlank = async tab => {
      await tab.locator(".sk-block-paragraph").last().click();
      await tab.keyboard.press("End");
      await tab.keyboard.press("Enter");
    };
    const checkEmptyChart = async (tab, id) => {
      const block = tab.locator(".sk-mermaid");
      await block.getByText("输入 Mermaid 源码生成图表", { exact: true }).waitFor();
      assert.equal(await block.locator("img").count(), 0);
      await save(tab);
      const stored = await request("/ai/resources/" + id + "/preview");
      assert.equal(stored.value.find(node => node.type === "mermaid")?.code, "");
      return block;
    };
    const checkFrame = async (block, { checkHandle = true } = {}) => {
      const layout = await block.evaluate(mermaid => {
        const bounds = selector => mermaid.querySelector(selector)?.getBoundingClientRect();
        const shell = mermaid.closest(".sk-block-mermaid");
        const frame = bounds(".sk-mermaid-panes"), controls = bounds(":scope > .sk-mermaid-views");
        const handle = shell.querySelector(":scope > .sk-block-gutter")?.getBoundingClientRect();
        const previous = shell.previousElementSibling;
        const obstructs = rect => !!rect && controls.left < rect.right && rect.left < controls.right
          && controls.top < rect.bottom && rect.top < controls.bottom;
        return {
          frameTop: frame.top - shell.getBoundingClientRect().top,
          handleTop: handle?.top - frame.top,
          previousText: previous?.textContent,
          previousGap: previous && frame.top - previous.getBoundingClientRect().bottom,
          controlsGap: frame.top - controls.bottom,
          controlsRight: frame.right - controls.right,
          copyObscured: obstructs(bounds(".sk-code-copy")),
          diagramObscured: obstructs(bounds(".sk-mermaid-preview img")),
        };
      });
      assert.ok(Math.abs(layout.frameTop) <= 1, "The frame starts at the top of the block");
      assert.match(layout.previousText ?? "", /图表前一段/);
      assert.ok(Math.abs(layout.previousGap - 6) <= 1,
        `The preceding block should keep its 6px gap (measured ${layout.previousGap}px)`);
      if (checkHandle) assert.ok(Math.abs(layout.handleTop) <= 5, "The frame and block handle start together");
      assert.ok(Math.abs(layout.controlsGap) <= 1 && Math.abs(layout.controlsRight) <= 1,
        "The switch floats above the frame and lines up with its right edge");
      assert.equal(layout.copyObscured, false, "The switch leaves the copy action unobscured");
      assert.equal(layout.diagramObscured, false, "The switch leaves the diagram unobscured");
    };
    const measureHeight = block => block.locator(".sk-mermaid-panes").evaluate(frame => frame.getBoundingClientRect().height);
    const checkHeight = async (block, height) => {
      assert.ok(Math.abs(await measureHeight(block) - height) <= 1, "The diagram frame keeps its height");
    };
    const checkPreviewWidth = async block => {
      const size = await block.locator(".sk-mermaid-preview:not(:disabled) img").evaluate(async image => {
        await image.decode();
        const rect = image.getBoundingClientRect();
        return {
          width: rect.width, height: rect.height, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
          available: image.closest(".sk-mermaid-scroll").clientWidth,
        };
      });
      assert.ok(Math.abs(size.width - size.available) <= 1, "The diagram fills the preview width");
      assert.ok(Math.abs(size.height - size.width * size.naturalHeight / size.naturalWidth) <= 1,
        "The rendered diagram preserves its aspect ratio");
      return size;
    };
    const checkFittedPreview = async block => {
      const layout = await block.locator(".sk-mermaid-preview:not(:disabled) img").evaluate(async image => {
        await image.decode();
        const pane = image.closest(".sk-mermaid-scroll");
        pane.scrollLeft = pane.scrollTop = 1000;
        return {
          fit: getComputedStyle(image).objectFit,
          width: image.getBoundingClientRect().width - pane.clientWidth,
          height: image.getBoundingClientRect().height - pane.clientHeight,
          scrollX: pane.scrollLeft, scrollY: pane.scrollTop,
          overflowX: pane.scrollWidth - pane.clientWidth,
          overflowY: pane.scrollHeight - pane.clientHeight,
        };
      });
      assert.equal(layout.fit, "contain");
      assert.ok(Math.abs(layout.width) <= 1 && Math.abs(layout.height) <= 1, JSON.stringify(layout));
      assert.equal(layout.scrollX, 0);
      assert.equal(layout.scrollY, 0);
      assert.ok(layout.overflowX <= 1 && layout.overflowY <= 1, JSON.stringify(layout));
    };

    await openDocument(page, document.id);
    await moveToBlank(page);
    await page.keyboard.insertText("图表前一段");
    await addFromToolbar(page, "Mermaid图表");
    const first = await checkEmptyChart(page, document.id);
    assert.equal(await first.getAttribute("data-view"), "diagram");
    assert.equal(await first.locator("textarea").count(), 0);

    await openDocument(peer, document.id);
    await peer.locator(".sk-mermaid").getByText("输入 Mermaid 源码生成图表", { exact: true }).waitFor();
    const beforeView = updates.length;
    const codeView = first.getByRole("button", { name: "纯代码", exact: true });
    await page.mouse.move(0, 0);
    await waitForControls(page, false);
    await first.getByRole("button", { name: "双列", exact: true }).focus();
    await page.keyboard.press("Shift+Tab");
    await waitForControls(page, true);
    await page.keyboard.press("Enter");
    assert.equal(await first.locator("img").count(), 0);
    assert.equal(await first.locator(".sk-code-source-language").innerText(), "Mermaid");
    assert.equal(await first.locator(".sk-code-highlight").count(), 0);
    assert.equal(await first.locator("textarea").inputValue(), "");
    assert.ok(await codeView.evaluate(button => button === document.activeElement));
    await checkFrame(first);
    await first.locator("textarea").focus();
    await waitForControls(page, false);
    const { x, y, width, height } = await first.locator(".sk-mermaid-views").boundingBox();
    const switchX = x + width / 2, switchY = y + height / 2;
    await page.mouse.move(switchX, y + height + 10);
    await waitForControls(page, true);
    await page.mouse.move(switchX, switchY, { steps: 8 });
    await waitForControls(page, true);
    await page.mouse.click(switchX, switchY);
    assert.equal(await first.getAttribute("data-view"), "split");
    assert.equal(await peer.locator(".sk-mermaid").first().getAttribute("data-view"), "diagram");
    await page.mouse.move(0, 0);
    await waitForControls(page, false);
    pass("mode switching works with content hover, direct pointer movement and keyboard focus");
    assert.equal(updates.length, beforeView);
    const input = first.locator("textarea");
    await input.fill(mermaid);
    await input.press("End");
    await input.press("Enter");
    assert.equal(await input.inputValue(), mermaid + "\n");
    await input.fill(mermaid);
    await page.waitForFunction(() => {
      const image = document.querySelector(".sk-mermaid-preview:not(:disabled) img");
      return image?.complete && image.naturalWidth > 0 && decodeURIComponent(image.src.split(",")[1]).includes("完成");
    });
    await input.fill("flowchart LR\n  Broken[");
    await first.getByText("预览未更新", { exact: true }).waitFor();
    assert.equal(await input.inputValue(), "flowchart LR\n  Broken[");
    await input.fill(mermaid);
    await first.locator(".sk-mermaid-preview:not(:disabled)").waitFor();
    await save(page);
    await view(peer.locator(".sk-mermaid").first(), "双列");
    await peer.waitForFunction(code => document.querySelector(".sk-mermaid textarea")?.value === code, mermaid);
    await peer.locator(".sk-mermaid textarea").first().focus();
    await peer.locator(".sk-mermaid textarea").first().press("End");
    await page.locator(".remote-caret").first().waitFor();
    await first.getByRole("button", { name: "复制代码" }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), mermaid);
    await checkFrame(first);
    await waitForControls(page, true);
    await page.screenshot({ path: output + "/rich-text-split.png" });
    assert.equal(await first.locator(".sk-mermaid-image-actions").count(), 0);
    const imageMenu = page.locator(".sk-media-context-menu");
    await first.locator(".sk-mermaid-preview img").click({ button: "right" });
    await imageMenu.getByRole("button", { name: "复制图片", exact: true }).click();
    await page.waitForFunction(async () => {
      const items = await navigator.clipboard.read();
      return items.some(item => item.types.includes("image/png"));
    });
    assert.ok(await first.locator(".sk-mermaid-scroll").evaluate(element => element.scrollWidth <= element.clientWidth + 1),
      "A short flowchart should fit the split pane without scrolling");
    const splitLayout = await first.locator(".sk-mermaid-panes").evaluate(frame => {
      const code = frame.querySelector(".sk-code-source"), preview = frame.querySelector(".sk-mermaid-figure");
      return {
        outerBorder: getComputedStyle(frame).borderLeftWidth,
        codeBorder: getComputedStyle(code).borderLeftWidth,
        divider: getComputedStyle(code).borderInlineEndWidth,
        bottomDifference: Math.abs(code.getBoundingClientRect().bottom - preview.getBoundingClientRect().bottom),
      };
    });
    assert.deepEqual(splitLayout, { outerBorder: "1px", codeBorder: "0px", divider: "1px", bottomDifference: 0 });
    await input.fill(shortMermaid);
    const short = await checkPreviewWidth(first);
    assert.ok(short.naturalWidth < short.available, "The short fixture needs to scale up");
    const shortHeight = await measureHeight(first);
    await input.fill(shortMermaid + "\n" + Array.from({ length: 40 }, (_, index) => `  %% 第 ${index + 1} 行`).join("\n"));
    await checkPreviewWidth(first);
    await checkHeight(first, shortHeight);
    await input.evaluate(element => { element.scrollTop = 0; });
    await input.hover();
    await page.mouse.wheel(0, 160);
    await page.waitForFunction(() => document.querySelector(".sk-mermaid textarea").scrollTop > 0);
    const scroll = await input.evaluate(async element => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const numbers = element.parentElement.querySelector(".sk-code-line-numbers");
      return { inputTop: element.scrollTop, gutterTop: new DOMMatrix(getComputedStyle(numbers).transform).m42,
        lines: numbers.textContent.split("\n").length };
    });
    assert.ok(scroll.inputTop > 0);
    assert.equal(scroll.gutterTop, -scroll.inputTop);
    assert.equal(scroll.lines, 42);
    await first.screenshot({ path: output + "/mermaid-short-preview-long-source.png" });
    await view(first, "纯代码");
    await checkHeight(first, shortHeight);
    assert.ok(await input.evaluate(element => element.scrollHeight > element.clientHeight));
    await view(first, "纯图表");
    await checkFittedPreview(first);
    await checkHeight(first, shortHeight);
    pass("short preview fills its pane, source scrolls independently, and switching modes keeps the frame height");

    await view(first, "纯代码");
    await input.fill(mermaid);
    await save(page);
    await first.hover();
    await waitForControls(page, true);
    await page.screenshot({ path: output + "/mermaid-code-only.png" });
    await page.reload();
    await imageReady(page, ".sk-mermaid-preview img");
    assert.equal(await first.getAttribute("data-view"), "diagram");
    await first.hover();
    await waitForControls(page, true);
    await checkFrame(first);
    assert.equal(await first.locator(".sk-mermaid-panes").evaluate(frame => getComputedStyle(frame).backgroundColor),
      "rgba(0, 0, 0, 0)", "The page background shows around the diagram");
    await page.screenshot({ path: output + "/mermaid-diagram-only.png" });
    pass("native chart, three local modes, reload, code copy, peer source and cursor");

    const touchContext = await browser.newContext({
      storageState: await context.storageState(),
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    });
    try {
      const touch = await touchContext.newPage();
      touch.on("pageerror", error => errors.push(error.message));
      await openDocument(touch, document.id);
      const touchChart = touch.locator(".sk-mermaid").first();
      await checkFittedPreview(touchChart);
      const touchHeight = await measureHeight(touchChart);
      await touchChart.getByRole("button", { name: "双列" }).tap();
      await checkPreviewWidth(touchChart);
      await checkHeight(touchChart, touchHeight);
      await checkFrame(touchChart, { checkHandle: false });
      assert.equal(await touchChart.locator(".sk-mermaid-panes").evaluate(frame =>
        getComputedStyle(frame).gridTemplateColumns.split(" ").length), 1);
      await touch.screenshot({ path: output + "/mermaid-touch-split.png" });
      await touchChart.getByRole("button", { name: "纯代码" }).tap();
      await checkFrame(touchChart, { checkHandle: false });
      await checkHeight(touchChart, touchHeight);
    } finally {
      await touchContext.close();
    }
    pass("frame starts beside its handle and the controls float above it on desktop and touch");

    assert.equal(await first.locator(".sk-mermaid-image-actions").count(), 0);
    await first.locator(".sk-mermaid-preview img").click({ button: "right" });
    const download = page.waitForEvent("download");
    await imageMenu.getByRole("button", { name: "下载图片", exact: true }).click();
    const result = await download;
    assert.equal(result.suggestedFilename(), "mermaid.svg");
    assert.match(await fs.readFile(await result.path(), "utf8"), /<svg[\s>]/);
    await result.saveAs(output + "/mermaid.svg");
    await first.locator(".sk-mermaid-preview").press("Enter");
    await page.locator(".document-image-preview").waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".document-image-preview").waitFor({ state: "hidden" });
    pass("shared image menu copies PNG, downloads SVG, and the chart opens in the viewer");

    const paragraph = page.getByText("图表前一段", { exact: true });
    const chartImage = first.locator(".sk-mermaid-preview img");
    const selectedChart = first.locator(".sk-mermaid-figure.is-selected");
    const viewer = page.locator(".document-image-preview");
    const beforeSelection = updates.length;
    for (const mode of ["双列", "纯图表"]) {
      await view(first, mode);
      await paragraph.click();
      await chartImage.click();
      await selectedChart.waitFor();
      assert.equal(await viewer.count(), 0);
      assert.equal(await selectedChart.evaluate(figure => getComputedStyle(figure).outlineColor), "rgb(51, 112, 255)");
      await page.mouse.click(10, 25);
      await selectedChart.waitFor({ state: "detached" });
      await chartImage.click();
      await selectedChart.waitFor();
      assert.equal(await viewer.count(), 0);
      await page.screenshot({ path: output + `/mermaid-selected-${await first.getAttribute("data-view")}.png` });
      await chartImage.click();
      await viewer.waitFor();
      await page.keyboard.press("Escape");
      await viewer.waitFor({ state: "hidden" });
    }
    assert.equal(updates.length, beforeSelection);
    pass("the first click outlines the diagram, the second opens the viewer, and clicking away resets selection without content updates");

    await view(first, "双列");
    await first.locator("textarea").fill(wideMermaid);
    await page.waitForFunction(() => {
      const viewport = document.querySelector(".sk-mermaid-scroll");
      const image = viewport?.querySelector("button:not(:disabled) img");
      return image?.complete && viewport.scrollWidth > viewport.clientWidth;
    });
    const previewPane = first.locator(".sk-mermaid-scroll");
    assert.ok(await previewPane.evaluate(element => {
      element.scrollLeft = element.scrollWidth;
      return element.scrollLeft > 0;
    }), "Wide diagrams should stay readable through horizontal scrolling");
    await view(first, "纯图表");
    await checkFittedPreview(first);
    await page.screenshot({ path: output + "/mermaid-wide-fitted.png" });
    await view(first, "双列");
    await first.locator("textarea").fill(tallMermaid);
    await checkPreviewWidth(first);
    const tallHeight = await measureHeight(first);
    assert.ok(await previewPane.evaluate(element => {
      element.scrollTop = element.scrollHeight;
      return element.scrollTop > 0;
    }), "Tall diagrams should stay readable through vertical scrolling");
    await view(first, "纯图表");
    await checkFittedPreview(first);
    await checkHeight(first, tallHeight);
    await page.screenshot({ path: output + "/mermaid-tall-fitted.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await checkFittedPreview(first);
    await page.setViewportSize({ width: 1440, height: 960 });
    await view(first, "双列");
    await first.locator("textarea").fill(mermaid);
    await first.locator(".sk-mermaid-preview:not(:disabled)").waitFor();
    await view(first, "纯图表");
    await save(page);
    pass("wide and tall diagrams scroll in split mode and fit in diagram-only mode on desktop and narrow screens");

    const sourceQuote = "评论应跟随源码 🙂";
    const source = [mermaid, ...Array.from({ length: 40 }, (_, i) => `  %% ${i + 1}`), `  %% ${sourceQuote}`].join("\n");
    const commentDoc = await request("/resources", {
      title: "Mermaid 评论验收", kind: "document", format: "rich_text",
      initialContent: { schemaVersion: 2, children: [
        { id: "comment-title", type: "paragraph", title: "h1", children: [{ text: "Mermaid 评论验收" }] },
        { id: "numbered-heading", type: "paragraph", title: "h2", list: "ol", children: [{ text: "标题与编号" }] },
        { id: "comment-chart", type: "mermaid", code: source, children: [{ text: "" }] },
        { id: "comment-tail", type: "paragraph", children: [{ text: "图表后方的文字" }] },
      ] },
    }, "POST");
    const rolePassword = "isolated-mermaid-comment-role-2026";
    const reviewer = await request("/admin/users", { login: "mermaid-reviewer", password: rolePassword, displayName: "Reviewer" }, "POST");
    const viewerUser = await request("/admin/users", { login: "mermaid-reader", password: rolePassword, displayName: "Reader" }, "POST");
    await request(`/resources/${commentDoc.id}/permissions`, {
      version: commentDoc.version, accessMode: "custom", visibility: "invited",
      grants: [{ userId: reviewer.id, role: "commenter" }, { userId: viewerUser.id, role: "reader" }],
    }, "PUT");
    const ownerTab = await context.newPage();
    const otherContexts = [];
    const commentUpdates = [];
    const observeComments = tab => {
      tab.on("pageerror", error => errors.push(error.message));
      tab.on("websocket", socket => socket.on("framesent", ({ payload }) => {
        try { if (JSON.parse(String(payload)).type === "update") commentUpdates.push(tab); } catch {}
      }));
    };
    const openWithRole = async login => {
      const roleContext = await browser.newContext({ locale: "zh-CN", viewport: { width: 1440, height: 960 } });
      otherContexts.push(roleContext);
      const result = await roleContext.request.post(origin + "/api/v1/auth/login", {
        headers: { origin }, data: { login, password: rolePassword },
      });
      assert.equal(result.status(), 200, await result.text());
      const tab = await roleContext.newPage();
      observeComments(tab);
      await tab.goto(origin + "/#/r/" + commentDoc.id);
      return tab;
    };
    const commentChart = tab => tab.locator('[data-block-id="comment-chart"] .sk-mermaid');
    const sidebar = tab => tab.locator("aside.content-comments");
    const selectSource = async (tab, quote) => {
      const input = commentChart(tab).locator("textarea");
      await input.focus();
      await input.evaluate((element, quote) => {
        const start = element.value.indexOf(quote);
        if (start < 0) throw new Error("Missing source quote");
        element.setSelectionRange(start, start + quote.length);
        if (start > element.value.length / 2) element.scrollTop = element.scrollHeight;
      }, quote);
      return input;
    };
    const submit = async (tab, message) => {
      await sidebar(tab).getByRole("textbox", { name: "评论内容" }).fill(message);
      await sidebar(tab).getByRole("button", { name: "发送评论", exact: true }).click();
      const thread = sidebar(tab).locator("[data-anchor]").filter({ hasText: message });
      await thread.waitFor();
      return thread;
    };
    try {
      observeComments(ownerTab);
      await openDocument(ownerTab, commentDoc.id);
      const observedAt = Date.now();
      const reviewTab = await openWithRole("mermaid-reviewer");
      const readerTab = await openWithRole("mermaid-reader");
      for (const tab of [ownerTab, reviewTab]) {
        const typography = await tab.locator('[data-block-id="numbered-heading"] .sk-attribute-list').evaluate(list => ({
          number: getComputedStyle(list.querySelector("span")).fontSize,
          title: getComputedStyle(list.querySelector("h2")).fontSize,
          align: getComputedStyle(list).alignItems,
        }));
        assert.equal(typography.number, typography.title);
        assert.equal(typography.align, "baseline");
      }
      await view(commentChart(ownerTab), "双列");
      await selectSource(ownerTab, sourceQuote);
      await ownerTab.locator(".code-comment-floating .doca-comment-trigger").click();
      const sourceThread = await submit(ownerTab, "Mermaid 源码评论");
      const sourceAnchor = JSON.parse(await sourceThread.getAttribute("data-anchor"));
      assert.equal(sourceAnchor.quote, sourceQuote);
      assert.equal(sourceAnchor.blockId, "comment-chart");

      await view(commentChart(reviewTab), "纯代码");
      const readonlyInput = await selectSource(reviewTab, "审核");
      assert.ok(await readonlyInput.evaluate(element => element.readOnly));
      await reviewTab.keyboard.press("ControlOrMeta+Alt+m");
      await submit(reviewTab, "阅读态源码评论");
      await view(commentChart(reviewTab), "纯图表");
      await commentChart(reviewTab).locator(".sk-mermaid-preview:not(:disabled)").click({ modifiers: ["Shift"] });
      await reviewTab.locator(".selection-comment-floating .doca-comment-trigger").click();
      const wholeThread = await submit(reviewTab, "Mermaid 整图评论");
      const wholeAnchor = JSON.parse(await wholeThread.getAttribute("data-anchor"));
      assert.equal(wholeAnchor.kind, "block");
      assert.equal(wholeAnchor.blockId, "comment-chart");
      assert.equal(wholeAnchor.quote, source.slice(0, 200));

      await view(commentChart(readerTab), "纯代码");
      await selectSource(readerTab, "审核");
      const readerAction = readerTab.locator(".code-comment-floating .doca-comment-trigger");
      await readerAction.waitFor();
      assert.ok(await readerAction.isDisabled());
      const denied = await readerTab.request.post(`${origin}/api/v1/resources/${commentDoc.id}/comments`, {
        headers: { origin }, data: {
          richBody: { version: 1, blocks: [{ type: "paragraph", children: [{ type: "text", text: "Reader must be denied" }] }] },
          parentId: null, anchor: JSON.stringify(sourceAnchor),
        },
      });
      assert.equal(denied.status(), 403);

      await ownerTab.reload();
      await commentChart(ownerTab).waitFor();
      if (!(await sidebar(ownerTab).isVisible())) {
        await ownerTab.getByRole("button", { name: "展开内容评论", exact: true }).click();
      }
      const wholeQuote = sidebar(ownerTab).locator("[data-anchor]").filter({ hasText: "Mermaid 整图评论" }).locator(".comment-quote");
      await wholeQuote.click();
      assert.equal(await commentChart(ownerTab).getAttribute("data-view"), "diagram");
      await sourceThread.locator(".comment-quote").click();
      const revealed = commentChart(ownerTab).locator("textarea");
      assert.equal(await commentChart(ownerTab).getAttribute("data-view"), "code");
      assert.ok(await revealed.evaluate(element => element.scrollTop > 0));
      const sourceMark = ownerTab.locator(".comment-range-mark.active").first();
      await sourceMark.waitFor();
      await ownerTab.screenshot({ path: output + "/mermaid-source-comment.png" });
      const { x, y, width, height } = await sourceMark.boundingBox();
      await sidebar(ownerTab).getByText("Mermaid 整图评论", { exact: true }).click();
      await ownerTab.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await ownerTab.mouse.click(x + width / 2, y + height / 2);
      await sourceThread.and(ownerTab.locator(".selection-thread.active")).waitFor();
      await delay(Math.max(0, 60_000 - (Date.now() - observedAt)));
      assert.equal(commentUpdates.length, 0, "Views, selections and threads preserve document content");

      const editorPeer = await context.newPage();
      await openDocument(editorPeer, commentDoc.id);
      await view(commentChart(editorPeer), "纯代码");
      const editorSource = commentChart(editorPeer).locator("textarea");
      await editorSource.fill("%% peer prefix\n" + source);
      await save(editorPeer);
      await ownerTab.waitForFunction(() => document.querySelector(".sk-mermaid textarea")?.value.startsWith("%% peer prefix"));
      await sourceThread.locator(".comment-quote").click();
      await ownerTab.locator(".comment-range-mark.active").first().waitFor();
      await editorSource.fill("%% peer prefix\n" + source.replace(sourceQuote, ""));
      await save(editorPeer);
      await sourceThread.waitFor({ state: "detached" });
      await sidebar(ownerTab).getByText("Mermaid 整图评论", { exact: true }).waitFor();
      await view(commentChart(editorPeer), "纯图表");
      await editorPeer.locator('[data-block-id="comment-tail"]').click();
      await commentChart(editorPeer).locator(".sk-mermaid-preview:not(:disabled)").click();
      await commentChart(editorPeer).locator(".sk-mermaid-figure.is-selected").waitFor();
      await editorPeer.keyboard.press("Delete");
      await commentChart(editorPeer).waitFor({ state: "detached" });
      await save(editorPeer);
      await sidebar(ownerTab).getByText("Mermaid 整图评论", { exact: true }).waitFor({ state: "detached" });
      await editorPeer.close();
      assert.equal(commentUpdates.length, 0, "Remote source edits produce zero client writes");
      pass("numbered heading typography, Mermaid source and block threads, authorization, navigation and peer edits");
    } finally {
      await ownerTab.close();
      await Promise.all(otherContexts.map(roleContext => roleContext.close()));
    }

    const slashDoc = await request("/resources", { title: "Mermaid 斜杠菜单验收", kind: "document", format: "rich_text" }, "POST");
    const slash = await context.newPage();
    await openDocument(slash, slashDoc.id);
    await moveToBlank(slash);
    await slash.keyboard.type("/mermaid");
    await slash.locator(".sk-slash-menu").getByRole("button", { name: /Mermaid图表/ }).click();
    await checkEmptyChart(slash, slashDoc.id);

    const plusDoc = await request("/resources", { title: "Mermaid 加号菜单验收", kind: "document", format: "rich_text" }, "POST");
    const plus = await context.newPage();
    await openDocument(plus, plusDoc.id);
    await moveToBlank(plus);
    const emptyBlock = plus.locator(".sk-block-frame").filter({ has: plus.locator(".sk-grip.is-empty") }).last();
    await emptyBlock.hover();
    await emptyBlock.locator(".sk-grip.is-empty").click();
    await plus.locator(".sk-block-menu-portal").getByRole("button", { name: /Mermaid图表/ }).click();
    await checkEmptyChart(plus, plusDoc.id);
    pass("toolbar, slash and left add menu create native charts with empty source");

    await moveToBlank(page);
    await addFromToolbar(page, "流程图");
    await page.locator(".sk-block-flowchart img").waitFor();
    await save(page);
    const readFlowchart = async () => (await request("/ai/resources/" + document.id + "/preview")).value.find(block => block.type === "flowchart");
    const old = await readFlowchart();
    const flow = page.locator(".sk-block-flowchart");
    await flow.hover();
    await flow.getByRole("button", { name: "编辑流程图" }).click();
    const draw = page.locator(".sk-diagram-modal");
    const drawTools = draw.locator(".sk-draw-toolbar");
    const drawing = draw.locator(".sk-x6-canvas");
    const openFlowImport = drawTools.getByRole("button", { name: "插入 Mermaid 流程图" });
    assert.equal(await openFlowImport.innerText(), "Mermaid");
    assert.ok((await openFlowImport.boundingBox()).x < 200, "Flowchart import should be near the leading toolbar tools");
    await page.screenshot({ path: output + "/rich-flowchart-toolbar.png" });
    await openFlowImport.click();
    const flowDialog = page.locator("dialog.sk-mermaid-import");
    await flowDialog.locator("textarea").fill("flowchart TD\n  A --> B");
    await flowDialog.getByRole("button", { name: "插入", exact: true }).click();
    await flowDialog.locator('[role="alert"]').waitFor();
    await flowDialog.getByRole("button", { name: "取消", exact: true }).click();
    await flowDialog.waitFor({ state: "detached" });
    assert.equal(await drawing.locator(".x6-node").count(), old.nodes.length);
    assert.equal(await drawing.locator(".x6-edge").count(), old.edges.length);
    await openFlowImport.click();
    await flowDialog.locator("textarea").fill(mermaid);
    await flowDialog.getByRole("button", { name: "插入", exact: true }).click();
    await flowDialog.waitFor({ state: "detached" });
    await page.screenshot({ path: output + "/rich-flowchart-import.png" });
    await drawTools.getByRole("button", { name: "撤销", exact: true }).click();
    assert.equal(await drawing.locator(".x6-node").count(), old.nodes.length);
    assert.equal(await drawing.locator(".x6-edge").count(), old.edges.length);
    await drawTools.getByRole("button", { name: "重做", exact: true }).click();
    await draw.getByRole("button", { name: "保存并返回文档" }).click();
    await draw.waitFor({ state: "detached" });
    await save(page);
    const imported = await readFlowchart();
    assert.equal(imported.nodes.length, old.nodes.length + 3);
    assert.equal(imported.edges.length, old.edges.length + 2);
    for (const node of old.nodes) {
      assert.deepEqual(imported.nodes.find(item => item.id === node.id), node);
    }
    for (const edge of old.edges) {
      assert.deepEqual(imported.edges.find(item => item.id === edge.id), edge);
    }
    pass("rich-text drawing import appends editable nodes and edges, supports undo, and preserves existing geometry");

    const board = await request("/resources", { title: "Mermaid 画布验收", kind: "document", format: "canvas" }, "POST");
    const canvas = await context.newPage();
    canvas.on("pageerror", error => errors.push(error.message));
    await canvas.goto(origin + "/#/r/" + board.id);
    const canvasApp = canvas.locator("[data-aidcanvas]");
    await canvasApp.locator(".canvas-view canvas").first().waitFor();
    const { CanvasModel } = await import("@smartdoca/canvas/model");
    const readCanvas = async () => {
      const result = await request("/ai/resources/" + board.id + "/preview");
      const surface = result.surface;
      const model = CanvasModel.restore({
        codec: "aidcanvas-yjs", schemaVersion: 1, epochId: surface.epochId,
        update: new Uint8Array(Buffer.from(surface.update, "base64")),
      });
      try { return model.getValue().scene.children; }
      finally { model.dispose(); }
    };
    const directImport = canvasApp.locator(".board-view-controls").getByRole("button", { name: "插入 Mermaid 流程图", exact: true });
    await directImport.waitFor();
    assert.equal(await directImport.innerText(), "Mermaid");
    assert.ok((await directImport.boundingBox()).x < 200, "Canvas import should be next to the upper-left menu");
    await canvas.screenshot({ path: output + "/canvas-mermaid-entry.png" });
    const openCanvasImport = async (fromMenu = false) => {
      if (fromMenu) {
        await canvasApp.getByRole("button", { name: "主菜单", exact: true }).click();
        await canvasApp.getByRole("menuitem", { name: "插入 Mermaid 流程图" }).click();
      } else {
        await directImport.click();
      }
      return canvasApp.locator("dialog.canvas-mermaid-import");
    };
    const canvasImport = async (code, fromMenu) => {
      const dialog = await openCanvasImport(fromMenu);
      await dialog.locator("textarea").fill(code);
      await dialog.getByRole("button", { name: "插入", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
      await save(canvas);
    };
    await canvasImport("graph LR\n  Old[已有] --> Keep[保留]", true);
    const original = await readCanvas();
    const canceled = await openCanvasImport();
    await canceled.locator("textarea").fill("flowchart TD\n  A --> B");
    await canceled.getByRole("button", { name: "插入", exact: true }).click();
    await canceled.locator('[role="alert"]').waitFor();
    await canceled.getByRole("button", { name: "取消", exact: true }).click();
    await canceled.waitFor({ state: "detached" });
    assert.deepEqual(await readCanvas(), original);
    await canvasImport(mermaid);
    const scene = await readCanvas();
    assert.equal(scene.length, original.length + 1);
    for (const node of original) assert.deepEqual(scene.find(candidate => candidate.id === node.id), node);
    const newGroup = scene.find(node => !original.some(candidate => candidate.id === node.id));
    assert.equal(newGroup.children.filter(child => child.data?.kind === "diagram-node").length, 3);
    assert.equal(newGroup.children.filter(child => child.data?.kind === "connector").length, 2);
    await canvas.screenshot({ path: output + "/canvas-mermaid-import.png" });
    pass("Canvas menu and direct import add a group and leave all existing scene nodes unchanged");

    const gallery = await request("/resources", { title: "Mermaid 常用图型", kind: "document", format: "rich_text" }, "POST");
    const samples = await context.newPage();
    samples.on("pageerror", error => errors.push(error.message));
    const sampleBlockSelector = ".sk-block-mermaid[data-block-id]";
    const sampleByBlockId = new Map();
    const getSampleBlock = id => samples.locator(`${sampleBlockSelector}[data-block-id="${id}"] .sk-mermaid`);
    const verifyExample = async (block, example) => {
      const image = block.locator(".sk-mermaid-preview:not(:disabled) img");
      const rendered = await image.evaluate(async (image, label) => {
        await image.decode();
        const svg = new DOMParser().parseFromString(decodeURIComponent(image.src.split(",")[1]), "image/svg+xml").documentElement;
        return image.naturalWidth > 0 && svg.localName === "svg" && svg.textContent.includes(label);
      }, example.label);
      assert.ok(rendered, `${example.name} should render its sample label`);
    };
    await openDocument(samples, gallery.id);
    for (const example of examples) {
      await moveToBlank(samples);
      await samples.keyboard.insertText(example.name);
      await samples.keyboard.press("Enter");
      await addFromToolbar(samples, "Mermaid图表");
      const existing = [...sampleByBlockId.keys()].map(id => `:not([data-block-id="${id}"])`).join("");
      const id = await samples.locator(sampleBlockSelector + existing).getAttribute("data-block-id");
      assert.ok(id, "The inserted Mermaid chart should have a stable block ID");
      sampleByBlockId.set(id, example);
      const block = getSampleBlock(id);
      await view(block, "双列");
      const code = example.source.join("\n");
      await block.locator("textarea").fill(code);
      await verifyExample(block, example);
      if (example.key === "sequence") {
        assert.ok(await block.locator(".sk-mermaid-scroll").evaluate(element => element.scrollWidth <= element.clientWidth + 1),
          "A four-participant sequence should fit the split preview");
        await block.screenshot({ path: output + "/sequence-split.png" });
      }
      await view(block, "纯图表");
    }
    await save(samples);
    const stored = await request("/ai/resources/" + gallery.id + "/preview");
    const storedSources = new Map(stored.value.filter(block => block.type === "mermaid")
      .map(block => [block.id, block.code]));
    assert.equal(storedSources.size, examples.length);
    for (const [id, example] of sampleByBlockId) {
      assert.equal(storedSources.get(id), example.source.join("\n"), `${example.name} should retain its source`);
    }
    await openDocument(samples, gallery.id);
    for (const [id, example] of sampleByBlockId) {
      const block = getSampleBlock(id);
      await verifyExample(block, example);
      assert.equal(await block.getAttribute("data-view"), "diagram");
    }
    pass(`common Mermaid sample renders and restores all ${examples.length} chart types`);

    const [keyboardId, menuId] = sampleByBlockId.keys();
    const keyboardBlock = getSampleBlock(keyboardId);
    await keyboardBlock.locator(".sk-mermaid-preview img").click();
    await keyboardBlock.locator(".sk-mermaid-figure.is-selected").waitFor();
    await samples.keyboard.press("Delete");
    await keyboardBlock.waitFor({ state: "detached" });

    const menuBlock = getSampleBlock(menuId);
    await samples.mouse.click(10, 25);
    await menuBlock.locator(".sk-mermaid-figure.is-selected").waitFor({ state: "detached" });
    await menuBlock.locator(".sk-mermaid-preview img").click();
    await menuBlock.locator(".sk-mermaid-figure.is-selected").waitFor();
    assert.equal(await samples.locator(".document-image-preview").count(), 0);
    await samples.locator(`${sampleBlockSelector}[data-block-id="${menuId}"] > .sk-block-gutter .sk-grip`).click();
    await samples.locator(".sk-block-menu-portal").getByRole("button", { name: "删除当前模块", exact: true }).click();
    await menuBlock.waitFor({ state: "detached" });
    await save(samples);
    const remaining = (await request("/ai/resources/" + gallery.id + "/preview")).value
      .filter(block => block.type === "mermaid").map(block => block.id);
    assert.deepEqual(remaining.sort(), [...sampleByBlockId.keys()].slice(2).sort());
    pass("Delete and the block menu each remove only the intended Mermaid block");

    assert.deepEqual(errors, []);
    await fs.writeFile(output + "/browser-report.json", JSON.stringify({
      checks, errors, document: document.id, board: board.id, gallery: gallery.id,
      examples: examples.map(example => example.name),
    }, null, 2) + "\n");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
