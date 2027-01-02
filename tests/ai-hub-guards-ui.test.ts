// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { catalogs } from "@doca/i18n";
import { LocaleProvider } from "@web/shared/i18n.js";
import { FileRecognitionSettings } from "@web/features/admin/file-recognition-settings.js";
import { AIHubUnified } from "@web/features/ai/ai-hub-unified.js";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@web/shared/api.js", () => ({ api }));
const messages = catalogs.en;
type Label = keyof typeof messages;
const prefix = "/admin/ai/hub";
let root: Root;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const button = (key: Label, parent: ParentNode = document) =>
  Array.from(parent.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === messages[key],
  )!;
const label = (key: Label) =>
  Array.from(document.querySelectorAll("label")).find(
    (l) => l.firstChild?.textContent?.trim() === messages[key],
  )!;
const field = (key: Label) => label(key).querySelector("input")!;
async function type(key: Label, value: string) {
  await act(async () => {
    const input = field(key);
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(field(key).value).toBe(value);
}
async function click(element: HTMLElement) {
  expect(element).toBeTruthy();
  await act(async () => element.click());
}
async function options(key: Label) {
  await act(async () => {
    field(key).dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option",
    ),
  );
}
async function select(key: Label, value: string) {
  await click((await options(key)).find((o) => o.textContent === value)!);
}
const policyContext = {
  defaults: {
    display_mode: "real",
    history_rounds: 17,
    max_steps: 31,
    memory_enabled: true,
  },
  webSearch: { fallback: null, unavailable: false },
  webFetch: { fallback: "builtin", unavailable: false },
};
async function decideFirstPolicy(allow: boolean) {
  expect(
    api.mock.calls.filter(([url]) => url.endsWith("/policy")),
  ).toHaveLength(0);
  const prompt = document.querySelector<HTMLElement>(".hub-first-policy")!;
  expect(prompt).toBeTruthy();
  const save = prompt.querySelector<HTMLButtonElement>("button.primary")!;
  expect(save.disabled).toBe(true);
  await click(
    prompt.querySelectorAll<HTMLInputElement>("input[type=radio]")[
      allow ? 0 : 1
    ]!,
  );
  await click(save);
}
async function render({
  connections = [],
  models = [],
  policy = null,
  services = [],
  items = [],
}: {
  connections?: object[];
  models?: object[];
  policy?: object | null;
  services?: object[];
  items?: object[];
} = {}) {
  api.mockImplementation(async (path, method) => {
    if (path.endsWith("/connections") && !method)
      return { connections, models, policy, services, policyContext };
    if (path.endsWith("/slots")) return { slots: [] };
    if (path.endsWith("/embedding-rebuilds")) return { items };
    if (path.endsWith("/policy") && method === "PUT") return { revision: 1 };
    if (path.endsWith("/retained") && method === "DELETE") return {};
    throw Error(path);
  });
  await act(async () =>
    root.render(
      createElement(LocaleProvider, {
        initialLocale: "en",
        children: createElement(AIHubUnified),
      }),
    ),
  );
}
beforeEach(() => {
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
});

it("resets connection destinations and erases credentials on provider, protocol and origin changes", async () => {
  await render();
  await click(button("aiHub.addConnection"));
  await type("aiHub.apiKey", "never-transfer");
  await select("aiHub.providerFamily", "google");
  expect(field("aiHub.apiKey").value).toBe("");
  expect(field("aiHub.origin").value).toBe(
    "https://generativelanguage.googleapis.com",
  );
  expect(field("aiHub.basePath").value).toBe("/v1beta");
  expect(label("aiHub.protocol").textContent).toContain(
    messages["aiHub.protocol.gemini"],
  );
  await type("aiHub.apiKey", "gemini-only");
  await select("aiHub.providerFamily", "anthropic");
  expect(field("aiHub.apiKey").value).toBe("");
  expect(field("aiHub.origin").value).toBe("https://api.anthropic.com");
  expect(field("aiHub.basePath").value).toBe("/v1");
  expect(label("aiHub.protocol").textContent).toContain(
    messages["aiHub.protocol.anthropic"],
  );
  await type("aiHub.apiKey", "anthropic-only");
  await select("aiHub.protocol", messages["aiHub.protocol.openai_compatible"]);
  expect(field("aiHub.apiKey").value).toBe("");
  await type("aiHub.apiKey", "first-origin");
  await type("aiHub.origin", "https://other.example");
  expect(field("aiHub.apiKey").value).toBe("");
  await type("aiHub.apiKey", "first-path");
  await type("aiHub.basePath", "/api/v1");
  expect(field("aiHub.apiKey").value).toBe("");
  expect(api.mock.calls.every(([, method]) => !method)).toBe(true);
});

it("resets the gateway form and discards late discovery results from the previous destination", async () => {
  await render();
  await click(button("aiHub.addConnection"));
  await type("aiHub.apiKey", "direct-only");
  await select("aiHub.connectionKind", messages["aiHub.externalGateway"]);
  expect(field("aiHub.apiKey").value).toBe("");
  expect(field("aiHub.origin").value).toBe("");
  expect(label("aiHub.providerFamily").textContent).toContain("compatible");
  await select("aiHub.gatewayKind", "litellm");
  await select("aiHub.protocol", messages["aiHub.protocol.anthropic"]);
  await type("aiHub.origin", "https://first.example");
  await type("aiHub.basePath", "/api/v1");
  await type("aiHub.apiKey", "gateway-only");
  let resolve!: (data: unknown) => void;
  api.mockReturnValueOnce(
    new Promise((res) => {
      resolve = res;
    }),
  );
  await click(button("aiHub.discoverModels"));
  expect(api).toHaveBeenLastCalledWith(
    prefix + "/discover",
    "POST",
    expect.objectContaining({
      origin: "https://first.example",
      apiKey: "gateway-only",
    }),
    expect.any(AbortSignal),
  );
  const previous = api.mock.calls.at(-1)![3] as AbortSignal;
  await select("aiHub.gatewayKind", "bifrost");
  expect(previous.aborted).toBe(true);
  expect(field("aiHub.apiKey").value).toBe("");
  expect(field("aiHub.origin").value).toBe("");
  expect(field("aiHub.basePath").value).toBe("/v1");
  expect(label("aiHub.protocol").textContent).toContain(
    messages["aiHub.protocol.openai_compatible"],
  );
  expect(button("aiHub.discoverModels").disabled).toBe(true);
  expect(button("common.confirm", dialog()).disabled).toBe(true);
  await act(async () => resolve({ models: [{ id: "stale-model" }] }));
  expect(dialog().textContent).not.toContain("stale-model");
  await type("aiHub.origin", "https://second.example");
  await type("aiHub.apiKey", "new-gateway");
  await select("aiHub.connectionKind", messages["aiHub.directProvider"]);
  expect(field("aiHub.apiKey").value).toBe("");
  expect(field("aiHub.origin").value).toBe("https://api.deepseek.com");
});

it("restricts the service provider picker by kind, clearing the previous destination and key", async () => {
  await render();
  await click(button("aiHub.addService"));
  expect(
    (await options("aiHub.serviceProvider")).map((o) => o.textContent),
  ).toEqual(["tavily", "brave", "searxng"]);
  await click(document.querySelector<HTMLElement>('[title="brave"]')!);
  await type("aiHub.serviceBaseUrl", "https://search.example");
  await type("aiHub.apiKey", "search-only");
  await select("aiHub.serviceKind", messages["aiHub.webFetch"]);
  expect(field("aiHub.apiKey").value).toBe("");
  expect(field("aiHub.serviceBaseUrl").value).toBe("");
  expect(button("common.confirm", dialog()).disabled).toBe(true);
  expect(
    (await options("aiHub.serviceProvider")).map((o) => o.textContent),
  ).toEqual(["builtin", "firecrawl", "jina", "tavily"]);
});

it("requires a new service key when changing provider even with the same default URL", async () => {
  await render({
    services: [
      {
        id: "svc",
        kind: "web_search",
        provider: "tavily",
        baseUrl: null,
        hasCredential: true,
        enabled: true,
        revision: 1,
      },
    ],
  });
  await click(
    document.querySelector<HTMLButtonElement>(
      `[aria-label="${messages["aiHub.editService"]}"]`,
    )!,
  );
  await select("aiHub.serviceProvider", "brave");
  expect(button("common.confirm", dialog()).disabled).toBe(true);
  await type("aiHub.apiKey", "new-key");
  expect(button("common.confirm", dialog()).disabled).toBe(false);
});

const model = {
  connectionId: "conn",
  capabilities: ["image_generation"],
  verifiedCapabilities: ["image_generation"],
  enabled: true,
};
const imageFixture = {
  connections: [
    { id: "conn", enabled: true },
    { id: "disabled", enabled: false },
    { id: "archived", enabled: true, archivedAt: "2026-01-01" },
  ],
  models: [
    { ...model, id: "eligible", alias: "Eligible" },
    { ...model, id: "untested", alias: "Untested", enabled: false },
    { ...model, id: "removed", alias: "Removed", archivedAt: "2026-01-01" },
    { ...model, id: "text", alias: "Text", capabilities: ["chat"] },
    { ...model, id: "off", alias: "Inactive", connectionId: "disabled" },
    { ...model, id: "detached", alias: "Detached", connectionId: "archived" },
  ],
};

it.each(["generate", "reference", "edit"] as const)(
  "only offers active, verified image models for %s",
  async (operation) => {
    await render(imageFixture);
    await click(
      document.querySelector<HTMLButtonElement>(
        "[data-slot=image_generation] button",
      )!,
    );
    await click(dialog().querySelector("summary")!);
    const key = `aiHub.imageOverride.${operation}` as const;
    const choices = await options(key);
    expect(choices.map((o) => o.textContent)).toEqual(["Eligible"]);
    await click(choices[0]!);
    expect(button("aiHub.saveOverrides").disabled).toBe(true);
    await click(
      dialog().querySelector<HTMLInputElement>(
        ".hub-image-settings input[type=checkbox]",
      )!,
    );
    await click(button("aiHub.saveOverrides"));
    await decideFirstPolicy(false);
    const prop = {
      generate: "imageGenerateModelId",
      reference: "imageReferenceModelId",
      edit: "imageEditModelId",
    }[operation];
    expect(api).toHaveBeenCalledWith(
      prefix + "/unified/policy",
      "PUT",
      expect.objectContaining({
        [prop]: "eligible",
        displayMode: "real",
        historyRounds: 17,
        maxSteps: 31,
        memoryEnabled: true,
        chatMemberSwitchEnabled: false,
      }),
    );
  },
);

it("does not resubmit a stale image override when saving an unrelated change", async () => {
  await render({
    ...imageFixture,
    policy: { revision: 2, image_generate_model_id: "untested" },
  });
  const save = button("aiHub.saveStrategy");
  expect(save.disabled).toBe(true);
  expect(document.querySelector('[role="alert"]')).toBeTruthy();
  expect(document.querySelector(".ai-hub-subgrid")?.textContent).not.toContain(
    "untested",
  );
  await click(
    document.querySelector<HTMLButtonElement>(
      "[data-slot=image_generation] button",
    )!,
  );
  expect(
    dialog().querySelector(".hub-image-settings [role=alert]"),
  ).toBeTruthy();
  await select("aiHub.imageOverride.generate", "Eligible");
  await click(
    dialog().querySelector<HTMLInputElement>(
      ".hub-image-settings input[type=checkbox]",
    )!,
  );
  expect(button("aiHub.saveOverrides").disabled).toBe(false);
  expect(save.disabled).toBe(true);
});

const retained = {
  operationId: "retained-id",
  status: "completed",
  retained: true,
  swapConfirmed: true,
  updatedAt: "2026-02-01",
};

it("requires confirmation for a specific retained index and does not delete on cancel", async () => {
  const path = prefix + "/embedding-rebuilds/retained-id/retained";
  await render({ items: [retained] });
  await click(button("aiHub.cleanupOldIndex"));
  expect(api.mock.calls.some(([, method]) => method === "DELETE")).toBe(false);
  expect(dialog().textContent).toContain(messages["aiHub.cleanupHelp"]);
  await click(button("common.cancel", dialog()));
  expect(api.mock.calls.some(([, method]) => method === "DELETE")).toBe(false);
  await click(button("aiHub.cleanupOldIndex"));
  await click(button("common.confirm", dialog()));
  expect(api).toHaveBeenCalledWith(path, "DELETE", { confirm: true });
  expect(
    api.mock.calls.filter(([, method]) => method === "DELETE"),
  ).toHaveLength(1);
});

it("does not offer cleanup for an unconfirmed swap and redacts server errors", async () => {
  await render({
    items: [
      retained,
      { ...retained, operationId: "unconfirmed", swapConfirmed: false },
    ],
  });
  expect(document.querySelectorAll(".ai-hub-operation button")).toHaveLength(1);
  await click(button("aiHub.cleanupOldIndex"));
  api.mockRejectedValueOnce({
    payload: { message: "untrusted private upstream error" },
  });
  await click(button("common.confirm", dialog()));
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    messages["aiHub.requestFailed"],
  );
  expect(document.body.textContent).not.toContain(
    "untrusted private upstream error",
  );
});

it("cancels first policy activation without a write and preserves unrelated live settings on retry", async () => {
  await render();
  expect(field("aiHub.historyRounds").value).toBe("17");
  expect(field("aiHub.maxSteps").value).toBe("31");
  await click(button("aiHub.saveStrategy"));
  await click(button("common.cancel", dialog()));
  expect(
    api.mock.calls.filter(([url]) => url.endsWith("/policy")),
  ).toHaveLength(0);
  await click(button("aiHub.saveStrategy"));
  await decideFirstPolicy(true);
  expect(api).toHaveBeenCalledWith(
    prefix + "/unified/policy",
    "PUT",
    expect.objectContaining({
      revision: 0,
      displayMode: "real",
      historyRounds: 17,
      maxSteps: 31,
      memoryEnabled: true,
      chatMemberSwitchEnabled: true,
    }),
  );
});
it("shows only Hub defaults and asks for member choice before a first service assignment", async () => {
  await render({
    services: [
      { id: "search", kind: "web_search", provider: "tavily", enabled: true },
    ],
  });
  expect(label("aiHub.webSearch").textContent).toContain(
    messages["aiHub.notConfigured"],
  );
  expect(label("aiHub.webFetch").textContent).toContain(
    messages["aiHub.builtinFetch"],
  );
  await select("aiHub.webSearch", "tavily");
  await decideFirstPolicy(false);
  expect(api).toHaveBeenCalledWith(
    prefix + "/unified/policy",
    "PUT",
    expect.objectContaining({
      revision: 0,
      webSearchServiceId: "search",
      displayMode: "real",
      historyRounds: 17,
      maxSteps: 31,
      chatMemberSwitchEnabled: false,
    }),
  );
});
it("describes clearing a saved service and preserves the saved policy and choice", async () => {
  await render({
    policy: {
      revision: 3,
      history_rounds: 8,
      chat_member_switch_enabled: 1,
      web_search_service_id: "abc",
      memory_enabled: false,
    },
    services: [
      { id: "abc", kind: "web_search", provider: "tavily", enabled: true },
      { id: "new", kind: "web_search", provider: "searxng", enabled: true },
    ],
  });
  expect(label("aiHub.webSearch").textContent).toContain(
    messages["aiHub.notConfigured"],
  );
  expect(field("aiHub.historyRounds").value).toBe("8");
  await select("aiHub.webSearch", "searxng");
  expect(api).toHaveBeenCalledWith(
    prefix + "/unified/policy",
    "PUT",
    expect.objectContaining({
      revision: 3,
      webSearchServiceId: "new",
      historyRounds: 8,
      chatMemberSwitchEnabled: true,
      memoryEnabled: false,
    }),
  );
  expect(document.querySelector(".hub-first-policy")).toBeNull();
});

it("restores the unassigned search slot on cancel so the same provider can be selected again", async () => {
  await render({
    services: [
      { id: "search", kind: "web_search", provider: "tavily", enabled: true },
    ],
  });
  await select("aiHub.webSearch", "tavily");
  await click(button("common.cancel", dialog()));
  expect(label("aiHub.webSearch").textContent).toContain(
    messages["aiHub.notConfigured"],
  );
  await select("aiHub.webSearch", "tavily");
  await decideFirstPolicy(false);
  expect(api).toHaveBeenCalledWith(
    prefix + "/unified/policy",
    "PUT",
    expect.objectContaining({ webSearchServiceId: "search" }),
  );
});

it.each([false, true])(
  "mirrors only the Hub vision slot for recognition (bound %s)",
  async (bound) => {
    const path = "/admin/files/recognition";
    const config = {
      enabled: false,
      modelId: bound ? "hub:vision:v:1" : null,
      ocrEnabled: false,
      recognitionGroups: [],
      recognitionSources: [],
      searchGroups: [],
    };
    api.mockResolvedValue({
      revision: 4,
      config,
      models: bound
        ? [{ id: config.modelId, name: "Hub Vision", vision: true, pdf: false }]
        : [],
    });
    await act(async () =>
      root.render(
        createElement(LocaleProvider, {
          initialLocale: "en",
          children: createElement(FileRecognitionSettings),
        }),
      ),
    );
    const field = document.querySelector(".file-recognition-field")!;
    expect(field.textContent).toContain(
      bound ? "Hub Vision" : messages["recognition.noModels"],
    );
    expect(field.querySelector("select,.select-trigger")).toBeNull();
    const enable =
      document.querySelector<HTMLButtonElement>("button.service-row")!;
    expect(enable.disabled).toBe(!bound);
    if (bound) {
      await click(enable);
      await click(button("services.saveSettings"));
      expect(api).toHaveBeenCalledWith(path, "PUT", {
        revision: 4,
        config: { ...config, enabled: true },
      });
    }
  },
);
