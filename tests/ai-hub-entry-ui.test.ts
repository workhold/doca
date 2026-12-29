// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { aiProviders } from "@core/modules/ai/providers.js";
import { LocaleProvider } from "@web/shared/i18n.js";
import {
  HubEntryDialog,
  type HubEntryInitial,
} from "@web/features/ai/hub-entry.js";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@web/shared/api.js", () => ({ api }));
const saved = vi.fn();
const close = vi.fn();
const key = "test-key-" + crypto.randomUUID();
let root: Root;
beforeEach(() => {
  vi.stubGlobal("FormData", jsdom.window.FormData);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("localStorage", jsdom.window.localStorage);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  api.mockReset();
  saved.mockReset();
  close.mockReset();
});

function mount(initial?: HubEntryInitial) {
  return act(async () =>
    root.render(
      createElement(LocaleProvider, {
        initialLocale: "en",
        children: createElement(HubEntryDialog, {
          providers: aiProviders,
          gateways: [
            "magpie",
            "new-api",
            "bifrost",
            "litellm",
            "openai-compatible",
          ],
          initial,
          close,
          saved,
        }),
      }),
    ),
  );
}
const field = (name: string) =>
  document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
async function fill(name: string, value: string) {
  const element = field(name);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const click = (selector: string) =>
  act(async () => document.querySelector<HTMLElement>(selector)!.click());
const save = () => click(".ai-hub-entry button.primary");

it("uses a direct provider preset, writes an immutable entry and never binds on save", async () => {
  const result = {
    id: "entry",
    model: "example",
    alias: "Example",
    hasKey: true,
  };
  api.mockResolvedValue(result);
  await mount({
    provider: "openai",
    model: "example",
    capabilities: ["chat", "vision"],
  });
  expect(document.querySelector('input[value="rerank"]')).toBeNull();
  expect(field("origin").value).toBe("https://api.openai.com");
  expect(field("basePath").value).toBe("/v1");
  expect(field("apiKey").type).toBe("password");
  await fill("apiKey", key);
  await fill("alias", "Example");
  expect(document.body.innerHTML).not.toContain(key);
  await save();
  expect(api).toHaveBeenCalledTimes(1);
  expect(api.mock.calls[0]?.slice(0, 3)).toEqual([
    "/admin/ai/hub/models",
    "POST",
    expect.objectContaining({
      source: "direct",
      provider: "openai",
      origin: "https://api.openai.com",
      basePath: "/v1",
      apiKey: key,
      alias: "Example",
      model: "example",
      capabilities: ["chat", "vision"],
      apiMode: "responses",
    }),
  ]);
  expect(api.mock.calls[0]?.[2]).not.toHaveProperty("gateway");
  expect(saved).toHaveBeenCalledWith(result);
  expect(field("apiKey").value).toBe("");
});

it("scopes transient discovery to the requested gateway and clears its credential on a new destination", async () => {
  api.mockResolvedValue({
    models: [{ id: "directory-model" }],
    truncated: false,
  });
  await mount({
    source: "gateway",
    gateway: "litellm",
    origin: "https://gateway.invalid",
    basePath: "/proxy/v1",
  });
  expect(document.body.textContent).toContain("sends the key");
  await click(".ai-hub-entry .hub-discover");
  expect(api).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "gateway address",
  );
  await fill("apiKey", key);
  await click(".ai-hub-entry .hub-discover");
  expect(api.mock.calls[0]?.slice(0, 3)).toEqual([
    "/admin/ai/hub/discover",
    "POST",
    {
      origin: "https://gateway.invalid",
      basePath: "/proxy/v1",
      apiKey: key,
      gateway: "litellm",
    },
  ]);
  expect(saved).not.toHaveBeenCalled();
  expect(document.body.innerHTML).not.toContain(key);
  await fill("basePath", "/v1");
  expect(field("apiKey").value).toBe("");
  await fill("apiKey", key);
  await fill("origin", "https://another.invalid");
  expect(field("apiKey").value).toBe("");
  await fill("apiKey", key);
  await click('input[value="direct"]');
  expect(field("apiKey").value).toBe("");
  expect(api).toHaveBeenCalledTimes(1);
});

it("requires vector dimensions and keeps dedicated embedding and rerank capabilities exclusive", async () => {
  await mount({
    source: "gateway",
    model: "vector",
    gateway: "magpie",
    origin: "https://gateway.invalid",
  });
  await fill("alias", "Vector");
  await fill("apiKey", key);
  await click('input[value="embedding"]');
  expect(
    document.querySelector<HTMLInputElement>('input[value="chat"]')?.checked,
  ).toBe(false);
  await save();
  expect(api).not.toHaveBeenCalled();
  await fill("dimensions", "512");
  api.mockRejectedValueOnce(
    Object.assign(new Error(key), { status: 400, payload: { message: key } }),
  );
  await save();
  expect(api.mock.calls[0]?.[2]).toMatchObject({
    source: "gateway",
    gateway: "magpie",
    provider: "compatible",
    dimensions: 512,
    capabilities: ["embedding"],
  });
  expect(api.mock.calls[0]?.[2]).not.toHaveProperty("apiMode");
  expect(document.body.innerHTML).not.toContain(key);
  await click('input[value="rerank"]');
  expect(field("dimensions")).toBeNull();
  api.mockResolvedValue({ id: "rerank" });
  await save();
  expect(api.mock.calls[1]?.[2].capabilities).toEqual(["rerank"]);
  expect(api.mock.calls[1]?.[2]).not.toHaveProperty("dimensions");
});

it("permits a keyless Ollama entry", async () => {
  await mount({
    provider: "ollama",
    model: "example",
    capabilities: ["rerank"],
  });
  await fill("alias", "Local");
  api.mockResolvedValue({ id: "local" });
  await save();
  expect(api.mock.calls[0]?.[2]).toMatchObject({
    source: "direct",
    provider: "ollama",
    origin: "http://127.0.0.1:11434",
    capabilities: ["rerank"],
  });
  expect(api.mock.calls[0]?.[2]).not.toHaveProperty("apiKey");
});

it("discards a delayed gateway directory and wipes the write-only key on cancel", async () => {
  let deliver!: (value: unknown) => void;
  api.mockImplementation(
    () =>
      new Promise((resolve) => {
        deliver = resolve;
      }),
  );
  await mount({
    source: "gateway",
    gateway: "bifrost",
    origin: "https://gateway.invalid",
  });
  await fill("apiKey", key);
  await click(".ai-hub-entry .hub-discover");
  expect(field("origin").disabled).toBe(true);
  expect(field("apiKey").readOnly).toBe(true);
  const signal = api.mock.calls[0]?.[3] as AbortSignal;
  expect(signal.aborted).toBe(false);
  await click('.ai-hub-entry footer button[type="button"]');
  expect(close).toHaveBeenCalledOnce();
  expect(signal.aborted).toBe(true);
  await act(async () => deliver({ models: [{ id: "late" }], truncated: true }));
  expect(document.querySelector('.ai-hub-entry [role="status"]')).toBeNull();
  expect(field("apiKey").value).toBe("");
  expect(saved).not.toHaveBeenCalled();
});

it("keeps a saved gateway directory on first key entry and forgets transient IDs when the key changes", async () => {
  await mount({
    source: "gateway",
    gateway: "new-api",
    origin: "https://gateway.invalid",
    discovered: ["catalog-id"],
  });
  const status = () => document.querySelector('.ai-hub-entry [role="status"]');
  await fill("apiKey", key);
  expect(status()).not.toBeNull();
  api.mockResolvedValue({ models: [{ id: "found" }], truncated: false });
  await click(".ai-hub-entry .hub-discover");
  expect(status()).not.toBeNull();
  await fill("apiKey", key + "2");
  expect(status()).toBeNull();
  expect(saved).not.toHaveBeenCalled();
});

it("removes embedding dimensions when switching a compatible direct model back to inference", async () => {
  await mount({
    provider: "compatible",
    origin: "https://direct.invalid",
    model: "example",
    capabilities: ["embedding"],
  });
  await fill("dimensions", "512");
  await fill("apiKey", key);
  await click('input[value="vision"]');
  await click('input[value="search_summary"]');
  expect(field("dimensions")).toBeNull();
  api.mockResolvedValue({ id: "inference" });
  await save();
  const dto = api.mock.calls[0]?.[2];
  expect(dto).toMatchObject({
    source: "direct",
    provider: "compatible",
    capabilities: ["vision", "search_summary"],
  });
  expect(dto).not.toHaveProperty("dimensions");
  expect(dto).not.toHaveProperty("gateway");
});
