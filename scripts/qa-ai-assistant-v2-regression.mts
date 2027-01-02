// Run after pnpm build: node --import tsx scripts/qa-ai-assistant-v2-regression.mts
import { seedHubRuntime, grant } from "../tests/fixtures/hub-runtime.js";
// Set DOCA_QA_BROWSER for a non-default Chrome/Chromium executable.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join, resolve, sep } from "node:path";
import { test } from "node:test";
import { chromium, type Page } from "playwright-core";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";
import { aiDefaults } from "../packages/core/src/modules/ai/config.js";
import { completionResponse, responsesResponse } from "../tests/ai-mock.js";

const output = resolve(
  process.env.DOCA_QA_OUTPUT ?? "artifacts/verification/ai-assistant-v2/retest-automatic",
);
assert(output.startsWith(resolve("artifacts") + sep));
const protocols = ["openai", "google", "anthropic"] as const;
const compatibleOrigin = "https://127.0.0.1:39136";
const answer = "本地模拟模型已收到消息。";
const retryTitle = "AssistantRetryApprovalFixture";
const messages = /\/api\/v1\/ai\/sessions\/[^/]+\/messages$/;
const providerCalls: { protocol: string; effort?: string; thinking?: string; budget?: number }[] = [];

// Stub the provider transport after the real runner and SDK serialize their options.
const modelFetch: typeof fetch = async (url, init) => {
  const endpoint = new URL(String(url));
  const protocol = endpoint.origin === compatibleOrigin
    ? "compatible"
    : protocols.find((name) => endpoint.hostname === name + ".invalid");
  assert(protocol, "Unexpected provider endpoint");
  const body = JSON.parse(String(init?.body));
  providerCalls.push({
    protocol,
    effort: protocol === "compatible"
      ? body.reasoning_effort
      : body.reasoning?.effort ?? body.generationConfig?.thinkingConfig?.thinkingLevel,
    thinking: body.thinking?.type,
    budget: body.thinking?.budget_tokens,
  });
  if (protocol === "compatible") {
    assert.equal(endpoint.pathname, "/v1/chat/completions");
    assert(["compatible-chat", "deepseek-flash"].includes(body.model));
    assert(!Object.hasOwn(body, "reasoning"));
    const probe = body.tools?.some((tool: { function: { name: string } }) => tool.function.name === "doca_health");
    const message = probe ? {
      role: "assistant",
      content: null,
      tool_calls: [{ id: "qa-probe", type: "function", function: { name: "doca_health", arguments: "{}" } }],
    } : { role: "assistant", content: answer };
    return completionResponse({
      id: "chatcmpl-qa",
      object: "chat.completion",
      created: 1,
      model: body.model,
      choices: [{ index: 0, finish_reason: probe ? "tool_calls" : "stop", message }],
      usage: { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40 },
    }, body.stream);
  }
  if (protocol === "openai" && Array.isArray(body.input) && JSON.stringify(body.input).includes(retryTitle)) {
    // Reproduce an upstream mistaking a previous tool receipt for a live approval.
    const waiting = body.input.some(
      (item: { type: string; output?: unknown }) =>
        item.type === "function_call_output" && JSON.stringify(item.output)?.includes("requiresApproval"),
    );
    const create = {
      id: "call_" + randomBytes(8).toString("hex"),
      type: "function",
      function: {
        name: "document_create",
        arguments: JSON.stringify({
          title: retryTitle,
          kind: "document",
          format: "markdown",
          markdown: "# " + retryTitle,
        }),
      },
    };
    return responsesResponse(
      waiting ? { content: "已提交创建审批，正在等待你确认。" } : { tool_calls: [create] },
      body.model,
      body.stream,
    );
  }
  if (protocol === "openai") return responsesResponse({ content: answer }, body.model, body.stream);
  const events =
    protocol === "google"
      ? [
          {
            candidates: [
              { content: { role: "model", parts: [{ text: answer }] }, finishReason: "STOP", index: 0 },
            ],
            usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 10, totalTokenCount: 40 },
          },
        ]
      : [
          {
            type: "message_start",
            message: {
              id: "msg_test",
              type: "message",
              role: "assistant",
              model: body.model,
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: { input_tokens: 30, output_tokens: 0 },
            },
          },
          { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
          { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: answer } },
          { type: "content_block_stop", index: 0 },
          {
            type: "message_delta",
            delta: { stop_reason: "end_turn", stop_sequence: null },
            usage: { output_tokens: 10 },
          },
          { type: "message_stop" },
        ];
  const stream = events
    .map(
      (event) =>
        ("type" in event ? "event: " + event.type + "\n" : "") + "data: " + JSON.stringify(event) + "\n\n",
    )
    .join("");
  return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
};

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const composer = (page: Page) => page.locator('[contenteditable="true"]:visible,textarea:visible').first();
async function send(page: Page, text = "请只回复收到。") {
  await composer(page).fill(text);
  const [response] = await Promise.all([
    page.waitForResponse((r) => messages.test(r.url()) && r.request().method() === "POST"),
    button(page, "发送").click(),
  ]);
  return response;
}

async function captureCompatiblePicker(page: Page, deepseek: boolean) {
  const picker = page.locator(".ai-model-pop");
  const choices = picker.getByRole("menuitemradio");
  await picker.getByRole("menuitemradio", { checked: true }).click({ trial: true });
  assert.deepEqual(await choices.allInnerTexts(), deepseek ? ["自动", "低", "高", "最高"] : ["自动", "低", "中", "高"]);
  const geometry = await picker.evaluate((card) => {
    const surface = getComputedStyle(card.closest(".ant-popover-container")!);
    const bounds = card.getBoundingClientRect();
    const flyout = card.querySelector('[role="menu"]')!.getBoundingClientRect();
    return {
      padding: surface.padding,
      shadow: surface.boxShadow,
      background: surface.backgroundColor,
      filter: getComputedStyle(card.closest(".ant-popover")!).filter,
      cardShadow: getComputedStyle(card).boxShadow,
      leftFlyout: flyout.right <= bounds.left && flyout.left >= 0 && bounds.right <= innerWidth,
      visible: [bounds, flyout].every(({ top, bottom }) => top >= 0 && bottom <= innerHeight),
      obscured: Array.from(card.querySelectorAll("button")).filter((el) => {
        const { left, top, width, height } = el.getBoundingClientRect();
        return !el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      }).map((el) => el.innerText),
    };
  });
  await page.screenshot({ path: join(output, deepseek ? "deepseek-reasoning.png" : "compatible-reasoning.png"), animations: "disabled" });
  assert.equal(geometry.padding, "0px");
  assert.equal(geometry.shadow, "none");
  assert.equal(geometry.filter, "none");
  assert.equal(geometry.background, "rgba(0, 0, 0, 0)");
  assert.notEqual(geometry.cardShadow, "none");
  assert(geometry.leftFlyout && geometry.visible, JSON.stringify(geometry));
  assert.deepEqual(geometry.obscured, []);
}

async function checkHistorySurface(page: Page, name: string) {
  const card = page.locator(".ai-v2-history-popover.ai-v2-nav-card");
  await card.getByRole("button", { name: "新建会话" }).hover({ trial: true });
  const metrics = await card.evaluate((element) => {
    const container = element.closest(".ant-popover-container")!;
    const overlay = element.closest(".ant-popover")!;
    const style = getComputedStyle(container);
    return {
      outer: container.getBoundingClientRect().toJSON(),
      inner: element.getBoundingClientRect().toJSON(),
      padding: style.padding,
      border: style.borderWidth,
      background: style.backgroundColor,
      shadow: style.boxShadow,
      filter: getComputedStyle(overlay).filter,
      arrows: Array.from(overlay.querySelectorAll(".ant-popover-arrow"))
        .filter((node) => node.checkVisibility({ visibilityProperty: true, opacityProperty: true })).length,
    };
  });
  await writeFile(join(output, name + ".json"), JSON.stringify(metrics, null, 2));
  await page.screenshot({ path: join(output, name + ".png"), animations: "disabled" });
  assert.deepEqual(metrics.outer, metrics.inner);
  assert.equal(metrics.padding, "0px");
  assert.equal(metrics.border, "0px");
  assert.equal(metrics.background, "rgba(0, 0, 0, 0)");
  assert.equal(metrics.shadow, "none");
  assert.equal(metrics.filter, "none");
  assert.equal(metrics.arrows, 0);
}

await test("AI assistant V2 in the built Web shell", async (t) => {
  const staticDirectory = resolve("apps/web/dist");
  const entry = join(staticDirectory, "index.html");
  const bundle = await readFile(entry, "utf8");
  t.diagnostic("Web entry " + bundle.match(/src="([^"]+\.js)"/)?.[1]);
  await mkdir(output, { recursive: true });
  const runtime = await mkdtemp(join(output, "runtime-"));
  process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
  process.env.DOCA_AI_HUB_ALLOWED_ORIGINS = [compatibleOrigin, ...protocols.map(p => "https://" + p + ".invalid")].join(",");
  process.env.DOCA_FILE_STORE_ID = "local";
  process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
    version: 1,
    stores: { local: { provider: "local", root: join(runtime, "objects") } },
  });
  // No template, release, model or web requests may leave the fixture.
  const offline = async (): Promise<never> => {
    throw Error("Offline assistant QA");
  };
  const { createApp } = await import("../apps/server/src/app/create-app.js");
  const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
  const credentials = { login: "assistantqa", password: "Qa1!" + randomBytes(16).toString("hex") };
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const address = probe.address();
  assert(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const app = await createApp(db, {
    origin,
    staticDirectory,
    pluginDirectory: join(runtime, "plugins"),
    releaseCheck: { fetch: offline },
    templateCheck: { fetch: offline },
    ai: { memory: { driver: "sqlite", url: ":memory:" }, fetch: modelFetch, webFetch: offline },
  });
  t.after(async () => {
    await app.close();
    await db.destroy();
    await rm(runtime, { recursive: true, force: true });
    assert(
      (await readFile(entry, "utf8")) === bundle,
      "Web build changed during QA. Rerun on a stable build.",
    );
  });
  const owner = await createUser(db, { ...credentials, displayName: "Assistant QA" }, { bootstrap: true });
  await app.listen({ host: "127.0.0.1", port: address.port });
  const browser = await chromium.launch({
    ...(process.env.DOCA_QA_BROWSER
      ? { executablePath: process.env.DOCA_QA_BROWSER }
      : { channel: "chrome" }),
    args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
  });
  t.diagnostic("Browser " + browser.version());
  t.after(() => browser.close());

  // Reuse only the synthetic login cookies. Each scenario starts with empty browser storage.
  const session = await browser.newContext();
  const auth = await session.request.post(origin + "/api/v1/auth/login", {
    headers: { origin },
    data: credentials,
  });
  assert.equal(auth.status(), 200);
  const storageState = await session.storageState();
  await session.close();
  const run = (name: string, check: (page: Page) => Promise<void>, width = 1280, hasTouch = false) =>
    t.test(name, async () => {
      const context = await browser.newContext({
        storageState,
        viewport: { width, height: 800 },
        hasTouch,
        locale: "zh-CN",
        serviceWorkers: "block",
      });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await context.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
      );
      try {
        await page.goto(origin + "/#/ai", { waitUntil: "domcontentloaded" });
        await button(page, "选择 AI 模型").waitFor();
        await check(page);
        assert.deepEqual(errors, []);
      } finally {
        await page.screenshot({ path: join(output, name + ".png") }).catch(() => {});
        await context.close();
      }
    });

  let revision = 0;
  for (const protocol of protocols) {
    const config = await seedHubRuntime(
      db,
      {
        ...aiDefaults,
        memoryEnabled: false,
        // One synthetic upstream has search configured. webFetch remains offline in all cases.
        webSearch: protocol === "google" ? { provider: "tavily", apiKey: randomBytes(16).toString("hex") } : undefined,
        defaultModel: protocol,
        vendors: [
          {
            id: protocol,
            name: protocol,
            provider: protocol,
            enabled: true,
            baseUrl: "https://" + protocol + ".invalid/v1",
            apiKey: "synthetic",
          },
        ],
        models: [
          {
            id: protocol,
            vendorId: protocol,
            // Exercise the full model-label width in the subsequent breakpoint checks.
            alias: protocol === "anthropic" ? "Claude Sonnet 4.5 (preview)" : protocol,
            enabled: true,
            tools: true,
            model: { openai: "gpt-5", google: "gemini-3-pro", anthropic: "claude-sonnet-4-5" }[protocol],
            ...(protocol === "openai" ? { apiMode: "responses" } : {}),
            maxInput: 256000,
            maxOutput: 20000,
          },
        ],
      },
      revision,
    );
    revision = config.revision;
    if (protocol === "openai") await run("retry-approval", async (page) => {
      await page.setViewportSize({ width: 1280, height: 1000 });
      const first = await send(page, "请创建一篇 Markdown 文档，标题为 " + retryTitle + "，先申请审批。");
      assert.equal(first.status(), 200);
      const original = (await first.json()).id;
      const card = page.locator(".ai-approval-card");
      const rejected = page.locator(".ai-approval-state.rejected");
      const waiting = page.getByText("已提交操作审批，等待确认", { exact: true });
      const reject = async (id: string) => {
        await card.getByRole("button", { name: "批准并继续" }).waitFor();
        assert.equal(await card.count(), 1);
        assert.equal(await waiting.count(), 1);
        const [decision] = await Promise.all([
          page.waitForResponse((r) => r.url().endsWith("/ai/jobs/" + id + "/approval")),
          card.getByRole("button", { name: /^拒\s*绝$/ }).click(),
        ]);
        assert.equal(decision.status(), 200);
        assert.equal(decision.request().postDataJSON().approved, false);
        await card.waitFor({ state: "hidden" });
      };
      await reject(original);
      await rejected.waitFor();
      assert.equal(await waiting.count(), 0);
      const [retry] = await Promise.all([
        page.waitForResponse((r) => r.url() === first.url() && r.request().method() === "POST"),
        button(page, "重试任务").click(),
      ]);
      assert.equal(retry.status(), 200);
      assert.equal(retry.request().postDataJSON().retryOf, original);
      const next = (await retry.json()).id;
      assert.notEqual(next, original);
      await card.waitFor();
      await rejected.waitFor();
      const pending = await db.selectFrom("ai_jobs").select(["status", "result"])
        .where("id", "=", next).executeTakeFirstOrThrow();
      assert.equal(pending.status, "awaiting_approval");
      assert.equal(JSON.parse(pending.result).progress.approvals[0].state, "pending");
      await page.screenshot({ path: join(output, "retry-approval-pending.png"), animations: "disabled" });
      await reject(next);
      await rejected.nth(1).waitFor();
      assert.equal(await waiting.count(), 0);
      const jobs = await db.selectFrom("ai_jobs").select(["status", "result"])
        .where("id", "in", [original, next]).execute();
      assert.equal(jobs.length, 2);
      for (const job of jobs) {
        assert.equal(job.status, "cancelled");
        assert.equal(JSON.parse(job.result).progress.approvals[0].state, "rejected");
      }
      assert.equal(await db.selectFrom("ai_operations").select("id")
        .where("job_id", "in", [original, next]).executeTakeFirst(), undefined);
      assert.equal(await db.selectFrom("resources").select("id")
        .where("title", "=", retryTitle).executeTakeFirst(), undefined);
    });
    await checkReasoning(protocol, grant(protocol));
    if (protocol === "google") {
      await run("tools-online-chip", async (page) => {
        const close = button(page, "关闭联网搜索");
        await page.locator(".ai-v2-skill-pills").getByRole("button", { name: "文档创作" }).click();
        await close.waitFor();
        const remove = button(page, "移除技能：文档创作");
        await remove.waitFor();
        await page.screenshot({ path: join(output, "online-chip.png"), animations: "disabled" });
        await close.click();
        await close.waitFor({ state: "hidden" });
        assert(await remove.isVisible());
        await button(page, "更多工具").click();
        const search = page.getByRole("switch", { name: "联网搜索" });
        assert.equal(await search.isChecked(), false);
        await search.click();
        await page.keyboard.press("Escape");
        await close.waitFor();
        await remove.click();
        await remove.waitFor({ state: "hidden" });
        assert(await close.isVisible());
      });
      await run("tools-more-1280", async (page) => {
        await checkToolsMenu(page, "1280", true);
        const first = await send(page);
        assert.equal(first.status(), 200);
        const body = first.request().postDataJSON();
        assert.equal(body.webSearch, false);
        assert.deepEqual(body.skillIds, ["spreadsheet"]);
        await page.getByText(answer, { exact: true }).first().waitFor();
        await page.locator(".ai-v2-skill-tag").waitFor({ state: "hidden" });
        await button(page, "更多工具").click();
        const search = page.getByRole("switch", { name: "联网搜索", exact: true });
        assert.equal(await search.isChecked(), false);
        await search.click();
        assert(await search.isChecked());
        await page.keyboard.press("Escape");
        const second = await send(page, "请再次回复收到。");
        assert.equal(second.status(), 200);
        assert.equal(second.request().postDataJSON().webSearch, true);
        await page.getByText(answer, { exact: true }).nth(1).waitFor();
      });
    }
  }

  async function checkReasoning(protocol: typeof protocols[number] | "compatible", modelId: string, deepseek = false) {
    const explicit = deepseek ? ["low", "high", "max"] : ["medium"];
    for (const mode of ["initial", ...explicit, "back-to-auto"]) {
      const name = (deepseek ? "deepseek" : protocol) + "-" + mode;
      const label = mode === "low" ? "低" : mode === "max" ? "最高" : deepseek ? "高" : "中";
      await run(name, async (page) => {
        await button(page, "选择 AI 模型").click();
        const effort = page.getByText("推理强度", { exact: true });
        const checked = page.getByRole("menuitemradio", { checked: true });
        await effort.click();
        const initial = await checked.innerText();
        if (mode !== "initial") {
          await page.getByRole("menuitemradio", { name: label, exact: true }).click();
          await effort.click();
          assert.equal(await checked.innerText(), label);
          if (mode === "back-to-auto") {
            await page.getByRole("menuitemradio", { name: "自动", exact: true }).click();
            await effort.click();
          }
        }
        const selected = await checked.innerText();
        if (protocol === "compatible" && mode === (deepseek ? "max" : "medium")) await captureCompatiblePicker(page, deepseek);
        await button(page, "选择 AI 模型").click();
        const start = providerCalls.length;
        const response = await send(page);
        const body = response.request().postDataJSON();
        if (response.ok()) await page.getByText(answer, { exact: true }).first().waitFor();
        const calls = providerCalls.slice(start);
        const evidence = {
          initial,
          selected,
          model: body.modelId,
          reasoning: body.reasoning,
          status: response.status(),
          error: response.ok() ? null : (await response.json()).message,
          calls,
        };
        await writeFile(join(output, name + ".json"), JSON.stringify(evidence, null, 2));
        assert.equal(body.modelId, modelId);
        assert.equal(response.status(), 200, JSON.stringify(evidence));
        assert.equal(calls[0]?.protocol, protocol);
        if (explicit.includes(mode)) {
          assert.equal(selected, label);
          assert.deepEqual(body.reasoning, { kind: protocol, level: mode });
          if (protocol === "anthropic") assert.equal(calls[0].budget, 4096);
          else assert.equal(calls[0].effort, mode);
        } else {
          assert.equal(selected, "自动", JSON.stringify(evidence));
          assert(!Object.hasOwn(body, "reasoning"), JSON.stringify(evidence));
          if (protocol === "anthropic") {
            // The single-attempt Hub path lets the provider decide. Neither
            // disable thinking nor inject the retired adapter's 1,024-token hint.
            assert.equal(calls[0].thinking, undefined);
            assert.equal(calls[0].budget, undefined);
          } else {
            assert.equal(calls[0].effort, undefined);
          }
        }
      });
    }
  }

  await run("single-post-on-invalid-request", async (page) => {
    const posts: { id: string; text: string }[] = [];
    let retry = false;
    const context = page.context();
    context.setDefaultTimeout(8000);
    const text = "请保留这条待发送消息。";
    const message = "本地校验未通过";
    await context.route(messages, (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const { id, text } = route.request().postDataJSON();
      posts.push({ id, text });
      if (retry) return route.fallback();
      return route.fulfill({ status: 400, json: { message } });
    });
    assert.equal((await send(page, text)).status(), 400);
    await page.getByText("发送失败", { exact: true }).waitFor();
    await page.getByText(text, { exact: true }).waitFor();
    await page.getByText(message, { exact: false }).first().waitFor();
    await page.waitForTimeout(2500); // Include a full background queue polling interval after failure.
    assert(await button(page, "重新发送").isEnabled());
    assert.equal(posts.length, 1);
    // The failed POST never set a server-side title. Reopen the newest unsent session.
    const reopen = async (tab: Page) => {
      await button(tab, "最近对话").click();
      await button(tab, "新对话").first().click();
      await tab.getByText(text, { exact: true }).waitFor();
      await tab.waitForTimeout(2500);
      return posts.length;
    };
    const other = await context.newPage();
    await other.goto(origin + "/#/ai", { waitUntil: "domcontentloaded" });
    const afterNewTab = await reopen(other);
    await page.reload({ waitUntil: "domcontentloaded" });
    const afterReload = await reopen(page);
    await writeFile(
      join(output, "paused-delivery.json"),
      JSON.stringify({ afterNewTab, afterReload, posts }, null, 2),
    );
    assert.deepEqual({ afterNewTab, afterReload }, { afterNewTab: 1, afterReload: 1 });
    // Both tabs can observe the queue. Either may deliver after the explicit action.
    await page.screenshot({ path: join(output, "paused-after-reload.png") });
    assert(
      await page.getByText("发送失败", { exact: true }).first().isVisible(),
      "Restored rejection must show 发送失败",
    );
    assert(
      !(await page.getByText("即将发出").first().isVisible()),
      "A paused message must not promise automatic delivery",
    );
    const resume = button(page, "重新发送");
    assert(
      (await resume.isVisible()) && (await resume.isEnabled()),
      "Restored rejection must allow 重新发送",
    );
    retry = true;
    const [sent] = await Promise.all([
      context.waitForEvent("response", (r) => messages.test(r.url()) && r.request().method() === "POST"),
      resume.click(),
    ]);
    assert.equal(sent.status(), 200);
    await page.getByText(answer, { exact: true }).first().waitFor();
    await page.waitForTimeout(2500);
    assert.equal(posts.length, 2);
    assert.deepEqual(posts[1], posts[0]);
    await writeFile(
      join(output, "explicit-retry.json"),
      JSON.stringify({ status: sent.status(), posts }, null, 2),
    );
  });

  await run("escape-returns-focus", async (page) => {
    const trigger = button(page, "最近对话");
    const dialog = page.getByRole("dialog", { name: "最近对话", exact: true });
    await trigger.click();
    await dialog.waitFor();
    await checkHistorySurface(page, "history-full");
    assert.equal(await trigger.getAttribute("aria-expanded"), "true");
    const inside = dialog.getByRole("button", { name: "新建会话", exact: true });
    await inside.focus();
    assert(await inside.evaluate((el) => el === document.activeElement));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500); // A transient Ant Design exit animation can hide and reopen the dialog.
    assert.equal(await dialog.isVisible(), false);
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert(await trigger.evaluate((el) => el === document.activeElement));
  });

  await run("read-copy", async (page) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    assert.equal((await send(page, "这是提问，不应被复制。")).status(), 200);
    const reply = page.locator(".ai-response-bubble").last();
    const text = reply.getByText(answer, { exact: true });
    const copy = reply.locator(".ant-bubble-footer button");
    await text.waitFor();
    await copy.waitFor();
    const line = await text.boundingBox();
    const control = await copy.boundingBox();
    assert(line && control);
    assert(
      control.y >= line.y + line.height - 1 && Math.abs(control.x - line.x) < 12,
      JSON.stringify({ line, control }),
    );
    await page.screenshot({ path: join(output, "copy-before-hover.png") });
    await copy.hover();
    await copy.click();
    await copy.getByText("已复制", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), answer);
    await page.mouse.move(5, 5);
    await page.screenshot({ path: join(output, "copy-success.png") });
    await copy.getByText("复制", { exact: true }).waitFor();
    assert.equal(await page.getByRole("tooltip").count(), 0);
    assert(await copy.evaluate((el) => document.activeElement === el));
    await page.context().clearPermissions();
    await page.context().grantPermissions([], { origin });
    assert.equal(
      await page.evaluate(async () => (await navigator.permissions.query({ name: "clipboard-write" as PermissionName })).state),
      "denied",
    );
    await copy.press("Enter");
    await page.getByRole("alert").getByText("复制失败", { exact: true }).waitFor();
    assert.equal(await copy.innerText(), "复制");
  });

  const title = "AssistantReference 提案";
  const doc = await createContent(db).create(
    { ...owner, admin: 1 },
    {
      title,
      kind: "document",
      format: "markdown",
      markdown: "# " + title,
    },
  );
  for (const [input, width] of [["wheel", 768], ["touch", 390], ["sidebar", 1280]] as const) {
    await run("read-" + input, async (page) => {
      const result = await send(page, "请展示完整的执行过程。");
      assert.equal(result.status(), 200);
      await page.getByText(answer, { exact: true }).first().waitFor();
      const jobId = result.request().postDataJSON().id;
      const job = await db.selectFrom("ai_jobs").selectAll()
        .where("id", "=", jobId).executeTakeFirstOrThrow();
      assert.equal(job.status, "completed");
      // Only lengthen the fixture's recorded steps. Reopen it via the normal conversation API.
      const saved = JSON.parse(job.result);
      saved.progress.events = Array.from({ length: 24 }, (_, i) => ({
        kind: "reasoning",
        id: String(i),
        status: "success",
        at: job.created_at,
        text: "测试步骤 " + (i + 1),
      }));
      await db.updateTable("ai_jobs").set({ result: JSON.stringify(saved) }).where("id", "=", jobId).execute();
      const route = input === "sidebar" ? "/r/" + doc.id : "/ai";
      await page.goto(origin + "/#" + route + "?session=" + job.session_id);
      await page.reload();
      if (input === "sidebar") await page.locator(".ai-document-open .ai-document-panel").waitFor();
      const heading = page.locator(".ai-completed-process .ant-collapse-header");
      await heading.click();
      const steps = page.locator(".ai-process-events .ant-think-status-wrapper");
      await steps.last().waitFor();
      await steps.first().click();
      await page.getByText("测试步骤 1", { exact: true }).waitFor();
      await page.waitForTimeout(600); // Both the outer collapse and nested step animate their height.
      const box = page.locator(".ai-bubble-scroll");
      const height = await box.evaluate((el) => el.scrollHeight - el.clientHeight);
      assert(height > 100, "Expanded steps must overflow the message scroller");
      const bounds = await box.boundingBox();
      const footer = await page.locator(".ai-composer").boundingBox();
      assert(bounds && footer && bounds.y + bounds.height <= footer.y);
      const x = bounds.x + bounds.width / 3;
      const cdp = input === "touch" ? await page.context().newCDPSession(page) : null;
      const scroll = async (direction: 1 | -1) => {
        if (!cdp) {
          await page.mouse.move(x, bounds.y + bounds.height / 2);
          await page.mouse.wheel(0, height * direction);
          return;
        }
        // Send a real vertical swipe to Chromium rather than assigning scrollTop.
        for (let i = 0; i <= 10; i++) {
          const y = bounds.y + bounds.height * (0.5 + direction * (0.35 - i * 0.07));
          await cdp.send("Input.dispatchTouchEvent", {
            type: i ? "touchMove" : "touchStart",
            touchPoints: [{ x, y }],
          });
        }
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      };
      await page.screenshot({ path: join(output, input + "-expanded.png") });
      const scrollUntilVisible = async (direction: 1 | -1, target: typeof heading) => {
        await scroll(direction);
        if (cdp) await scroll(direction);
        await page.waitForFunction((el) => {
          const list = el!.closest(".ai-bubble-scroll")!.getBoundingClientRect();
          const row = el!.getBoundingClientRect();
          return row.bottom <= list.bottom + 1 && row.top >= list.top - 1;
        }, await target.elementHandle());
      };
      await scrollUntilVisible(1, page.locator(".ai-response-bubble").last());
      await page.screenshot({ path: join(output, input + "-answer.png") });
      await scrollUntilVisible(-1, heading);
      assert.deepEqual(await page.locator(".ai-composer").boundingBox(), footer);
      await heading.click();
      await steps.first().waitFor({ state: "hidden" });
      await cdp?.detach();
    }, width, input === "touch");
  }

  async function checkToolsMenu(page: Page, name: string, searchAvailable: boolean) {
    const more = button(page, "更多工具");
    const plus = button(page, "上传文件或图片");
    const tools = page.locator(".ai-v2-tools-menu:visible");
    const reference = page.getByRole("menuitem", { name: "引用知识库或文档", exact: true });
    const tags = page.locator(".ai-v2-skill-tag");
    if (name !== "sidebar") {
      const pills = page.locator(".ai-v2-skill-pills button");
      await pills.nth(3).waitFor();
      assert.equal(await pills.count(), 4);
    }
    await more.click();
    const search = tools.getByRole("switch", { name: "联网搜索", exact: true });
    await search.waitFor();
    assert.equal(await search.isEnabled(), searchAvailable);
    assert.equal(await search.isChecked(), searchAvailable);
    if (!searchAvailable) assert(await tools.getByText("管理员尚未配置联网搜索").isVisible());
    if (searchAvailable) {
      await search.click();
      assert.equal(await search.isChecked(), false);
    }
    const writing = tools.getByRole("checkbox", { name: "文档创作", exact: true });
    const spreadsheet = tools.getByRole("checkbox", { name: "表格与公式", exact: true });
    await writing.check();
    await spreadsheet.check();
    await tags.nth(1).waitFor();
    assert.equal(await tags.count(), 2);
    assert(await tags.getByText("文档创作", { exact: true }).isVisible());
    assert(await tags.getByText("表格与公式", { exact: true }).isVisible());
    assert.equal(await tools.getByText(/^(插件|知识库|上传文件或图片|引用知识库或文档)$/).count(), 0);
    const box = await tools.boundingBox();
    const viewport = page.viewportSize()!;
    assert(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height,
      JSON.stringify({ box, viewport }));
    const toggle = await search.boundingBox();
    assert(toggle && toggle.y >= box.y && toggle.y + toggle.height <= box.y + box.height);
    await page.screenshot({ path: join(output, "tools-menu-" + name + ".png"), animations: "disabled" });
    await writing.uncheck();
    assert(await spreadsheet.isChecked());
    await tags.getByText("文档创作", { exact: true }).waitFor({ state: "hidden" });
    assert.equal(await tags.count(), 1);
    assert(await tags.getByText("表格与公式", { exact: true }).isVisible());
    await page.keyboard.press("Escape");
    await tools.waitFor({ state: "hidden" });
    await more.and(page.locator(":focus")).waitFor();
    // Switching directly between the two triggers must leave one usable surface.
    await plus.click();
    await reference.waitFor();
    await more.click();
    await reference.waitFor({ state: "hidden" });
    assert(await spreadsheet.isChecked());
    assert.equal(await search.isChecked(), false);
    await plus.click();
    await tools.waitFor({ state: "hidden" });
    await reference.waitFor();
    await page.keyboard.press("Escape");
    await reference.waitFor({ state: "hidden" });
    await plus.and(page.locator(":focus")).waitFor();
  }

  await run("tools-more-390", async (page) => {
    await checkToolsMenu(page, "390", false);
    // A skill-only draft must be actionable without inserting placeholder text.
    const [result] = await Promise.all([
      page.waitForResponse((r) => messages.test(r.url()) && r.request().method() === "POST"),
      composer(page).press("Enter"),
    ]);
    assert.equal(result.status(), 200);
    assert.equal(result.request().postDataJSON().webSearch, false);
    assert.equal(result.request().postDataJSON().text, "请按已选技能处理当前请求。");
    assert.deepEqual(result.request().postDataJSON().skillIds, ["spreadsheet"]);
    await page.getByText(answer, { exact: true }).first().waitFor();
  }, 390);

  await run("tools-shortcuts-and-upload", async (page) => {
    const pills = page.locator(".ai-v2-skill-pills");
    const writing = pills.getByRole("button", { name: "文档创作", exact: true });
    const tags = page.locator(".ai-v2-skill-tag");
    await writing.click();
    await tags.waitFor();
    await button(page, "更多工具").click();
    const choice = page.getByRole("checkbox", { name: "文档创作", exact: true });
    await choice.waitFor();
    assert(await choice.isChecked());
    await page.keyboard.press("Escape");
    await tags.getByRole("button", { name: "移除技能：文档创作", exact: true }).click();
    await tags.waitFor({ state: "hidden" });
    await writing.click();
    await tags.waitFor();
    await composer(page).press("Backspace");
    await tags.waitFor({ state: "hidden" });
    await button(page, "上传文件或图片").click();
    await page.getByRole("menuitem", { name: "上传文件或图片" }).click();
    await page.locator(".file-source-dialog").waitFor();
    await page.locator(".ai-v2-tool-menu").waitFor({ state: "hidden" });
  });

  const sheetTitle = "AssistantReference 表格";
  const sheet = await createContent(db).create(
    { ...owner, admin: 1 }, { kind: "document", format: "spreadsheet", title: sheetTitle },
  );
  async function openSidebar(page: Page, fromSearch: boolean) {
    if (fromSearch) {
      await page.locator(".sidebar-search").click();
      const query = page.locator(".search-dialog .search-input input");
      await query.fill(sheetTitle);
      await query.press("Enter");
      await page.locator(".search-result", { hasText: sheetTitle }).click();
      await page.locator(".document-find-panel").waitFor();
      assert(page.url().includes("#/r/" + sheet.id + "?find="));
    } else {
      await page.goto(origin + "/#/r/" + doc.id);
      await page.reload();
    }
    await page.locator(".ai-document-trigger").click();
    const panel = page.locator(".ai-document-open .ai-document-panel");
    const resizer = panel.locator(".ai-panel-resizer");
    for (let i = 0; i < 3; i++) await resizer.press("Shift+ArrowRight");
    await panel.locator(".ai-v2-composer-left").hover({ trial: true });
    assert.equal((await panel.boundingBox())?.width, 360);
    assert.equal(await panel.locator(".ai-v2-composer-left button").count(), 2);
    assert.equal(await panel.locator(".ai-v2-skill-pills").count(), 0);
    return panel;
  }

  await run("history-sidebar-find-360", async (page) => {
    const panel = await openSidebar(page, true);
    const find = page.locator(".document-find-panel");
    const history = panel.getByRole("button", { name: "最近对话", exact: true });
    const bar = await find.boundingBox();
    const sidebar = await panel.boundingBox();
    const trigger = await history.boundingBox();
    await writeFile(join(output, "find-360.json"), JSON.stringify({ bar, sidebar, trigger }, null, 2));
    assert(bar && sidebar && trigger && bar.x + bar.width <= sidebar.x, JSON.stringify({ bar, sidebar, trigger }));
    await history.click();
    await checkHistorySurface(page, "history-sidebar-360");
    assert(await find.isVisible());
  });

  await run("tools-more-sidebar", async (page) => {
    await openSidebar(page, false);
    await checkToolsMenu(page, "sidebar", false);
  });

  for (const width of [1280, 390, 360]) {
    await run(
      "reference-plus-" + width,
      async (page) => {
        const sidebar = width === 360 ? await openSidebar(page, false) : null;
        const url = page.url();
        const searches: URL[] = [];
        page.on("request", (request) => {
          const endpoint = new URL(request.url());
          if (endpoint.pathname.endsWith("/search/documents") || endpoint.pathname.endsWith("/files/search"))
            searches.push(endpoint);
        });
        const item = page.getByRole("menuitem", { name: "引用知识库或文档", exact: true });
        const trigger = button(page, "上传文件或图片");
        const viewport = page.viewportSize()!;
        const panels = page.locator(".ai-v2-reference-picker");
        const menu = page.locator(".ai-v2-tool-menu:visible").first();
        const refs = page.locator(".ai-composer .ai-inline-reference-document");
        const input = panels.getByRole("textbox", { name: "搜索文档" });
        const open = async () => {
          await trigger.click();
          await item.hover({ trial: true });
          assert.deepEqual(await menu.getByRole("menuitem").allInnerTexts(), ["上传文件或图片", "引用知识库或文档"]);
          await item.click();
          await input.hover({ trial: true });
          assert.equal(await panels.count(), 1);
          assert.equal(await page.locator(".search-panel-compact").count(), 0);
          await menu.waitFor({ state: "hidden" });
          await trigger.click({ trial: true, timeout: 2000 });
        };
        await open();
        await input.focus();
        await page.keyboard.press("Escape");
        await panels.waitFor({ state: "detached" });
        await trigger.and(page.locator(":focus")).waitFor();
        await open();
        await page.mouse.click(viewport.width - 6, viewport.height - 8);
        await panels.waitFor({ state: "detached" });
        assert.equal(await refs.count(), 0);
        await open();
        const options = panels.getByRole("checkbox");
        // Keep the first selection even when the next search removes it from view.
        const first = panels.getByRole("checkbox", { name: /提案/ });
        const second = panels.getByRole("checkbox", { name: /表格/ });
        await input.fill(title);
        await first.check();
        await input.fill(sheetTitle);
        await second.check();
        assert.equal(await first.count(), 0);
        await input.fill("AssistantReference");
        await options.nth(1).waitFor();
        assert.equal(await options.count(), 2);
        assert(await first.isChecked() && await second.isChecked());
        const confirm = panels.getByRole("button", { name: /确认引用\s*[（(]2[)）]/ });
        await confirm.hover({ trial: true });
        const bounds = await panels.evaluate((panel) =>
          (panel.closest(".ant-popover") ?? panel).getBoundingClientRect().toJSON());
        const area = await sidebar?.boundingBox();
        await writeFile(join(output, "reference-plus-" + width + ".json"), JSON.stringify({ bounds, area }, null, 2));
        await page.screenshot({ path: join(output, "reference-plus-" + width + "-search.png"), animations: "disabled" });
        assert(bounds.x >= 0 && bounds.y >= 0 && bounds.right <= viewport.width && bounds.bottom <= viewport.height,
          JSON.stringify({ width, bounds, viewport }));
        if (sidebar) assert(area && bounds.width <= 336 && bounds.x >= area.x && bounds.right <= area.x + area.width,
          JSON.stringify({ bounds, area }));
        assert.equal(await refs.count(), 0);
        if (width === 390) await input.press("Enter");
        else await confirm.click();
        await panels.waitFor({ state: "detached" });
        await refs.nth(1).waitFor();
        assert.equal(await refs.count(), 2);
        for (const name of [title, sheetTitle]) assert.equal(await refs.filter({ hasText: name }).count(), 1);
        assert.equal(page.url(), url);
        assert(searches.some(({ searchParams }) => searchParams.get("scope") === "recent" && !searchParams.get("q")));
        assert(searches.some(({ searchParams }) => searchParams.get("q") === "AssistantReference"));
        assert(searches.every(({ pathname, searchParams }) =>
          pathname.endsWith("/search/documents") && searchParams.get("mode") === "keyword"));
      },
      width === 360 ? 1280 : width,
    );
  }

  await run("empty-center-1280", async (page) => {
    const title = page.locator(".assistant-welcome").getByText("今天有什么想法？", { exact: true });
    const pills = page.locator(".ai-v2-skill-pills button");
    await pills.nth(3).waitFor();
    assert.equal(await pills.count(), 4);
    const heading = await title.boundingBox();
    const field = await page.locator(".ai-composer .ant-sender").boundingBox();
    const icon = await page.locator(".assistant-welcome svg").boundingBox();
    const subtitle = await page.locator(".assistant-welcome .ant-welcome-description").boundingBox();
    const firstPill = await pills.first().boundingBox();
    assert(heading && field && icon && subtitle && firstPill);
    const gaps = [
      heading.y - (icon.y + icon.height),
      subtitle.y - (heading.y + heading.height),
      field.y - (subtitle.y + subtitle.height),
      firstPill.y - (field.y + field.height),
    ];
    assert(gaps.every((gap) => gap >= 0 && gap <= 28), JSON.stringify(gaps));
    const delta = Math.abs(heading.x + heading.width / 2 - field.x - field.width / 2);
    await writeFile(join(output, "empty-center-1280.json"), JSON.stringify({ delta, heading, field, gaps }, null, 2));
    assert(delta <= 2, String(delta));
  });

  async function checkShortcuts(page: Page, sidebar: boolean) {
    if (sidebar) await openSidebar(page, false);
    const suffix = sidebar ? "-360" : "";
    const field = page.locator('.ai-composer [contenteditable="true"]:visible, .ai-composer textarea:visible').first();
    const list = page.locator(".ai-v2-shortcuts");
    const options = list.getByRole("option");
    const posted: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && messages.test(request.url())) posted.push(request.url());
    });
    await field.click();
    for (const input of ["a@", "b.com https:/", "/a.com/", "b"]) {
      await page.keyboard.type(input);
      assert.equal(await list.count(), 0);
    }
    await field.fill("");
    const ime = await page.context().newCDPSession(page);
    await ime.send("Input.imeSetComposition", { text: "/文", selectionStart: 2, selectionEnd: 2 });
    await page.waitForTimeout(150);
    assert.equal(await list.count(), 0);
    await ime.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
    await ime.detach();
    await field.fill("");
    await page.keyboard.type("/");
    await options.nth(1).waitFor();
    await page.keyboard.press("ArrowDown");
    assert.equal(await options.nth(1).getAttribute("data-active"), "true");
    await page.keyboard.press("ArrowUp");
    assert.equal(await options.first().getAttribute("data-active"), "true");
    await page.keyboard.insertText("文档创作");
    await options.filter({ hasText: "文档创作" }).waitFor();
    assert.equal(await options.count(), 1);
    await page.screenshot({ path: join(output, "shortcut-skill" + suffix + ".png"), animations: "disabled" });
    await page.keyboard.press("Enter");
    const remove = button(page, "移除技能：文档创作");
    await remove.waitFor();
    await list.waitFor({ state: "hidden" });
    await page.keyboard.insertText("/文档创作");
    await options.filter({ hasText: "文档创作" }).waitFor();
    await page.keyboard.press("Enter");
    await remove.waitFor({ state: "hidden" });
    await page.keyboard.type("/");
    await list.waitFor();
    await page.keyboard.press("Escape");
    await list.waitFor({ state: "hidden" });
    await field.fill("");
    await page.keyboard.type("@");
    await list.waitFor();
    await page.keyboard.press("Escape");
    await list.waitFor({ state: "hidden" });
    await field.fill("");
    await page.keyboard.insertText("请参考 进行比对");
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
    await page.keyboard.insertText("@AssistantReference");
    await options.nth(1).waitFor();
    assert.equal(await options.count(), 2);
    const expected = (await options.nth(1).innerText()).includes(sheetTitle) ? sheetTitle : title;
    await page.keyboard.press("ArrowDown");
    await page.screenshot({ path: join(output, "shortcut-document" + suffix + ".png"), animations: "disabled" });
    await page.keyboard.press("Enter");
    await page.locator(".ai-composer .ai-inline-reference-document").filter({ hasText: expected }).waitFor();
    await list.waitFor({ state: "hidden" });
    const text = await field.innerText();
    assert(text.includes("请参考") && !text.includes("@AssistantReference"), text);
    assert(text.indexOf(expected) > text.indexOf("请参考") && text.indexOf("进行比对") > text.indexOf(expected), text);
    assert.deepEqual(posted, []);
  }
  await run("composer-shortcuts", (page) => checkShortcuts(page, false));
  await run("composer-shortcuts-360", (page) => checkShortcuts(page, true));

  for (const width of [1280, 768, 720, 640, 540, 480, 455, 454, 420, 375, 320]) {
    await run(
      "tools-width-" + width,
      async (page) => {
        const chat = page.getByRole("region", { name: "AI 助手", exact: true });
        const size = await chat.boundingBox();
        assert(size);
        if (width < 500) assert.equal(size.width, width, "Check the actual chat container breakpoint");
        const left = chat.locator(".ai-v2-composer-left");
        const plus = button(page, "上传文件或图片");
        const more = button(page, "更多工具");
        assert.equal(await left.locator("button").count(), 2);
        assert(await plus.isVisible() && await more.isVisible());
        assert.equal(await left.getByRole("menuitem").count(), 0);
        const chevron = button(page, "选择 AI 模型").locator("svg");
        assert((await chevron.evaluate((node) => node.getBoundingClientRect().width)) >= 14);
        // isVisible() alone accepts clipped buttons and overlapping hit targets.
        await composer(page).fill("布局检查");
        const controls = [
          plus,
          more,
          button(page, "当前会话写入审批"),
          button(page, "选择 AI 模型"),
          button(page, "发送"),
        ];
        const bounds = await Promise.all(
          controls.map((control) =>
            control.evaluate((el) => {
              const { left, right, top, height } = el.getBoundingClientRect();
              const clickable = [left + 2, (left + right) / 2, right - 2].every((x) =>
                el.contains(document.elementFromPoint(x, top + height / 2)),
              );
              return { name: el.getAttribute("aria-label") || el.textContent, left, right, clickable };
            }),
          ),
        );
        await writeFile(join(output, "tools-width-" + width + ".json"), JSON.stringify(bounds, null, 2));
        for (const [index, box] of bounds.entries()) {
          assert(box.clickable, box.name + " clipped or obscured");
          if (index) assert(bounds[index - 1]!.right <= box.left, box.name + " overlaps adjacent button");
        }
      },
      width,
    );
  }

  // Bind last so the other scenarios still exercise the original unbound model.
  // Only the upstream response is simulated; the admin endpoints and probe are real.
  const admin = await browser.newContext({
    storageState,
    viewport: { width: 1280, height: 1000 },
    locale: "zh-CN",
    serviceWorkers: "block",
  });
  try {
    const hub = async (path: string, data: object, method = "POST") => {
      const response = await admin.request.fetch(origin + "/api/v1/admin/ai/hub/unified" + path, {
        method, headers: { origin }, data,
      });
      const result = await response.json();
      assert.equal(response.status(), 200, path + " " + result.message);
      return result;
    };
    const connection = await hub("/connections", {
      source: "direct",
      providerFamily: "compatible",
      protocol: "openai_compatible",
      origin: compatibleOrigin,
      basePath: "/v1",
      name: "Offline compatible",
      credential: randomBytes(16).toString("hex"),
    });
    const model = await hub("/connections/" + connection.id + "/models", {
      upstreamModel: "compatible-chat",
      alias: "兼容推理模型",
      capabilities: ["chat"],
      contextLimit: 256000,
      maxOutput: 20000,
    });
    assert.equal(model.reasoning, false);
    const edit = await admin.newPage();
    edit.setDefaultTimeout(8000);
    await edit.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    await edit.goto(origin + "/#/admin?tab=ai");
    await edit.getByRole("article").filter({ hasText: "Offline compatible" })
      .getByRole("button", { name: "编辑模型", exact: true }).click();
    const optIn = edit.getByRole("checkbox", { name: "支持思考/推理档位" });
    assert.equal(await optIn.isChecked(), false);
    await optIn.check();
    await edit.screenshot({ path: join(output, "compatible-setting.png"), animations: "disabled" });
    const [saved] = await Promise.all([
      edit.waitForResponse((r) => r.request().method() === "PATCH" && r.url().endsWith("/models/" + model.id)),
      edit.locator(".ai-hub-model-dialog button[type=submit]").click(),
    ]);
    assert.equal(saved.status(), 200);
    const updated = await saved.json();
    assert.equal(updated.reasoning, true);
    await edit.close();
    const verified = await hub("/models/" + model.id + "/probe", { slot: "chat", revision: updated.revision });
    await hub("/slots/chat", { modelId: model.id, revision: 1, confirmExternal: true }, "PUT");
    const options = await admin.request.get(origin + "/api/v1/ai/options");
    assert.equal(options.status(), 200);
    const { defaultModel, models } = await options.json();
    assert.equal(defaultModel, "hub:" + model.id + ":c:2");
    assert.deepEqual(models.find((m: { id: string }) => m.id === defaultModel)?.reasoning, {
      kind: "compatible", levels: ["low", "medium", "high"],
    });
    await checkReasoning("compatible", defaultModel);
    await run("compatible-disabled-draft", async (page) => {
      const sent: unknown[] = [];
      page.on("request", (request) => {
        if (request.method() === "POST" && messages.test(request.url())) sent.push(request.postDataJSON());
      });
      await button(page, "选择 AI 模型").click();
      await page.getByText("推理强度", { exact: true }).click();
      await page.getByRole("menuitemradio", { name: "低", exact: true }).click();
      await button(page, "选择 AI 模型").click();
      const before = providerCalls.length;
      await hub("/models/" + model.id, { revision: verified.revision, reasoning: false }, "PATCH");
      const text = "模型配置变更后请保留此草稿";
      const rejected = await send(page, text);
      assert.equal(rejected.status(), 400);
      assert.equal((await rejected.json()).message, "unsupported_reasoning_level");
      await page.getByText(text, { exact: true }).waitFor();
      await page.getByText("发送失败", { exact: true }).waitFor();
      await page.getByText("当前模型不支持所选推理强度", { exact: false }).first().waitFor();
      assert.equal(await page.getByText("unsupported_reasoning_level").count(), 0);
      await page.waitForTimeout(2500);
      assert.equal(sent.length, 1);
      assert.equal(providerCalls.length, before);
    });
    const deepseek = await hub("/connections/" + connection.id + "/models", {
      upstreamModel: "deepseek-flash",
      alias: "DeepSeek 测试模型",
      capabilities: ["chat"],
      contextLimit: 256000,
      maxOutput: 20000,
    });
    const enabled = await hub("/models/" + deepseek.id, { revision: deepseek.revision, reasoning: true }, "PATCH");
    await hub("/models/" + deepseek.id + "/probe", { slot: "chat", revision: enabled.revision });
    await hub("/slots/chat", { modelId: deepseek.id, revision: 2, confirmExternal: true }, "PUT");
    const deepseekOptions = await admin.request.get(origin + "/api/v1/ai/options");
    assert.equal(deepseekOptions.status(), 200);
    const current = await deepseekOptions.json();
    assert.equal(current.defaultModel, "hub:" + deepseek.id + ":c:3");
    assert.deepEqual(current.models.find((m: { id: string }) => m.id === current.defaultModel)?.reasoning, {
      kind: "compatible", levels: ["low", "high", "max"],
    });
    await checkReasoning("compatible", current.defaultModel, true);
  } finally {
    await admin.close();
  }

  // Isolate the long-list fixture from the preceding default-skill scenarios.
  await db.insertInto("user_preferences").values({
    user_id: owner.id, avatar: "A", theme: "dark", density: "comfortable",
    default_sort: "updated_at", sort_order: "desc", version: 1,
  }).onConflict((oc) => oc.column("user_id").doUpdateSet({ theme: "dark" })).execute();
  const longName = "QA".repeat(39);
  await db.insertInto("ai_skills").values(Array.from({ length: 24 }, (_, index) => ({
    id: "composer-qa-" + index, user_id: owner.id, enabled: index === 0 ? 0 : 1,
    name: index === 1 ? longName : "QA " + index, description: "QA", content: "QA",
    formats: "[]", revision: 1, updated_at: new Date().toISOString(),
  }))).execute();
  await run("tools-many-dark", async (page) => {
    await button(page, "更多工具").click();
    const menu = page.locator(".ai-v2-tools-menu");
    const list = menu.locator(".ai-v2-tool-options");
    const long = list.getByRole("checkbox", { name: longName, exact: true });
    await long.waitFor();
    assert.equal(await list.getByRole("checkbox", { name: "QA 0", exact: true }).count(), 0);
    assert(await list.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth));
    await long.check();
    for (let i = 1; i < 20; i++) await list.locator("input:not(:checked):enabled").first().check();
    assert.equal(await list.locator("input:checked").count(), 20);
    assert.equal(await list.locator("input:not(:checked):enabled").count(), 0);
    assert(await list.evaluate((el) => el.scrollTop > 0));
    assert(await menu.getByRole("switch").evaluate((el) => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }));
    await page.screenshot({ path: join(output, "tools-menu-many-dark.png"), animations: "disabled" });
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    const tags = page.locator(".ai-v2-skill-tags");
    assert(await tags.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight > el.clientHeight));
    await tags.getByRole("listitem").filter({ hasText: longName }).getByRole("button").click();
    assert.equal(await tags.getByRole("listitem").count(), 19);
  }, 390);
});
