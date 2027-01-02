// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { catalogs } from "@doca/i18n";
import { LocaleProvider } from "@web/shared/i18n.js";
import {
  ConnectionDialog,
  ModelDialog,
} from "@web/features/ai/hub-model-dialogs.js";
import type { Connection, Model } from "@web/features/ai/hub-view.js";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@web/shared/api.js", () => ({ api }));
const messages = catalogs.en;
type Key = keyof typeof messages;
const base = "/admin/ai/hub/unified";
const connection: Connection = {
  id: "gateway",
  source: "gateway",
  providerFamily: "compatible",
  gatewayKind: "openai-compatible",
  protocol: "openai_compatible",
  name: "My gateway",
  origin: "http://localhost:7997",
  basePath: "/v1",
  enabled: true,
  revision: 3,
  hasCredential: false,
};
const model: Model = {
  id: "model",
  connectionId: connection.id,
  upstreamModel: "chat-v1",
  alias: "Chat",
  capabilities: ["chat"],
  verifiedCapabilities: ["chat"],
  enabled: true,
  dimensions: null,
  inputRate: 1,
  outputRate: 1,
  imageRate: 1,
  contextLimit: 8192,
  maxOutput: 1024,
  memberSelectable: false,
  pdfEnabled: false,
  revision: 4,
};
const saved = vi.fn(async () => {});
const close = vi.fn();
const props = { saved, close };
const controls = () => document.querySelector('[role="dialog"]')!;
const submit = () =>
  controls().querySelector<HTMLButtonElement>("footer button.primary")!;
const button = (key: Key) =>
  Array.from(controls().querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === messages[key],
  )!;
const field = (key: Key) =>
  Array.from(controls().querySelectorAll("label"))
    .find((label) => label.firstChild?.textContent?.trim() === messages[key])!
    .querySelector<HTMLInputElement | HTMLTextAreaElement>("input,textarea")!;
const choice = (name: string) =>
  Array.from(controls().querySelectorAll("label"))
    .find((label) => label.textContent?.trim() === name)!
    .querySelector("input")!;
async function click(el: HTMLElement) {
  expect(el).toBeTruthy();
  await act(async () => el.click());
}
async function type(key: Key, value: string) {
  const input = field(key);
  const proto =
    input instanceof HTMLInputElement
      ? HTMLInputElement.prototype
      : HTMLTextAreaElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function select(key: Key, value: string) {
  await act(async () => {
    field(key).dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
  await click(
    Array.from(
      document.querySelectorAll<HTMLElement>(
        ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option",
      ),
    ).find((e) => e.textContent === value)!,
  );
}
let root: Root;
async function render(children: ReactElement) {
  await act(async () =>
    root.render(
      createElement(LocaleProvider, { initialLocale: "en", children }),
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
  vi.clearAllMocks();
  api.mockReset();
});

it("allows a local keyless connection and treats protocol discovery as advisory", async () => {
  await render(createElement(ConnectionDialog, props));
  await type("aiHub.connectionName", "local");
  expect(submit().disabled).toBe(true);
  await select("aiHub.providerFamily", "ollama");
  expect(submit().disabled).toBe(false);
  api.mockResolvedValueOnce({
    models: [],
    protocols: ["openai_responses"],
    truncated: false,
  });
  await click(button("aiHub.detectProtocol"));
  expect(api.mock.calls[0]![2]).toMatchObject({
    origin: "http://127.0.0.1:11434",
    protocol: "openai_compatible",
  });
  expect(controls().textContent).toContain(
    messages["aiHub.protocol.openai_responses"],
  );
  api.mockResolvedValueOnce(connection);
  await click(submit());
  expect(api.mock.calls[1]![2]).toMatchObject({
    protocol: "openai_compatible",
    name: "local",
  });
  expect(api.mock.calls[1]![2].credential).toBeUndefined();
  expect(saved).toHaveBeenCalledWith(connection.id);
});

it("only relaxes the key requirement for loopback and explicit RFC1918 upstreams", async () => {
  await render(createElement(ConnectionDialog, props));
  await select("aiHub.connectionKind", messages["aiHub.externalGateway"]);
  await select("aiHub.gatewayKind", "openai-compatible");
  await type("aiHub.connectionName", "local");
  for (const target of [
    "localhost",
    "127.0.0.1",
    "[::1]",
    "10.5.6.7",
    "172.31.12.9",
    "192.168.12.9",
  ]) {
    await type("aiHub.origin", "http://" + target + ":7997");
    expect(submit().disabled, target).toBe(false);
  }
  for (const target of [
    "localhost.test",
    "192.168.1.2.example",
    "172.32.1.1",
    "169.254.169.254",
    "user@localhost",
    "[::ffff:127.0.0.1]",
  ]) {
    await type("aiHub.origin", "http://" + target);
    expect(submit().disabled, target).toBe(true);
  }
});

it("keeps the new connection and successful candidates and retries only failed selections", async () => {
  await render(
    createElement(ConnectionDialog, { ...props, initialSlot: "vision" }),
  );
  await type("aiHub.connectionName", "test");
  await type("aiHub.apiKey", "synthetic-key");
  api.mockResolvedValueOnce({
    models: [{ id: "first" }, { id: "second" }, { id: "unselected" }],
    protocols: [],
    truncated: true,
  });
  await click(button("aiHub.discoverModels"));
  expect(controls().textContent).toContain(messages["aiHub.truncated"]);
  await click(choice("first"));
  await click(choice("second"));
  api
    .mockResolvedValueOnce(connection)
    .mockResolvedValueOnce({ id: "1" })
    .mockRejectedValueOnce({ payload: { message: "secret from provider" } });
  await click(submit());
  expect(saved).not.toHaveBeenCalled();
  expect(controls().textContent).not.toContain("secret from provider");
  expect(controls().querySelector("input[type=password]")).toBeNull();
  api.mockResolvedValueOnce({ id: "2" });
  await click(button("aiHub.batch.retryFailed"));
  expect(saved).toHaveBeenCalledWith(connection.id);
  const imports = api.mock.calls.slice(2);
  expect(imports.map(([, , body]) => body.upstreamModel)).toEqual([
    "first",
    "second",
    "second",
  ]);
  for (const [path, method, body] of imports) {
    expect([path, method]).toEqual([
      base + "/connections/gateway/models",
      "POST",
    ]);
    expect(body.capabilities).toEqual(["vision"]);
    expect(body.reasoning).toBe(false);
    expect(JSON.stringify(body)).not.toContain("synthetic-key");
  }
});

it("deduplicates manual bulk IDs and accepts blank aliases without granting capabilities", async () => {
  await render(
    createElement(ModelDialog, {
      ...props,
      connection,
      connections: [connection],
      initialSlot: "rerank",
    }),
  );
  await type("aiHub.modelId", "one, two, one");
  api.mockResolvedValue({ id: "candidate" });
  await click(submit());
  expect(
    api.mock.calls.map(([path, , body]) => [
      path,
      body.alias,
      body.capabilities,
    ]),
  ).toEqual([
    [base + "/connections/gateway/models", "one", ["rerank"]],
    [base + "/connections/gateway/models", "two", ["rerank"]],
  ]);
  expect(saved).toHaveBeenCalledOnce();
});

it("offers reasoning only for a compatible chat model and persists an explicit selection", async () => {
  await render(
    createElement(ModelDialog, {
      ...props,
      connection,
      connections: [connection],
      model,
    }),
  );
  const label = messages["aiHub.reasoning"];
  expect(choice(label).checked).toBe(false);
  expect(controls().textContent).toContain(messages["aiHub.reasoningHelp"]);
  await click(choice(label));
  expect(choice(label).checked).toBe(true);
  await click(choice(messages["aiHub.slot.chat"]));
  expect(controls().textContent).not.toContain(label);
  await click(choice(messages["aiHub.slot.chat"]));
  expect(choice(label).checked).toBe(false);
  await click(choice(label));
  api.mockResolvedValueOnce({});
  await click(submit());
  expect(api).toHaveBeenCalledWith(
    base + "/models/model",
    "PATCH",
    expect.objectContaining({ revision: model.revision, reasoning: true }),
  );
});

it("loads the saved effort setting and turns it off when removing chat", async () => {
  await render(
    createElement(ModelDialog, {
      ...props,
      connection,
      connections: [connection],
      model: { ...model, reasoning: true, capabilities: ["chat", "vision"] },
    }),
  );
  expect(choice(messages["aiHub.reasoning"]).checked).toBe(true);
  await click(choice(messages["aiHub.slot.chat"]));
  expect(controls().textContent).not.toContain(messages["aiHub.reasoningHelp"]);
  await click(submit());
  expect(api).toHaveBeenCalledWith(
    base + "/models/model",
    "PATCH",
    expect.objectContaining({ capabilities: ["vision"], reasoning: false }),
  );
});

it("resets effort on connection change and applies a new choice to each manual batch item", async () => {
  const target = { ...connection, id: "second", name: "Second gateway" };
  await render(
    createElement(ModelDialog, {
      ...props,
      connection,
      connections: [connection, target],
    }),
  );
  await type("aiHub.modelId", "one, two");
  const label = messages["aiHub.reasoning"];
  await click(choice(label));
  await select(
    "aiHub.connection",
    target.name + " · " + messages["aiHub.protocol.openai_compatible"],
  );
  expect(choice(label).checked).toBe(false);
  await click(choice(label));
  await click(submit());
  expect(
    api.mock.calls.map(([path, , body]) => [
      path,
      body.upstreamModel,
      body.reasoning,
    ]),
  ).toEqual([
    [base + "/connections/second/models", "one", true],
    [base + "/connections/second/models", "two", true],
  ]);
});

it.each([
  { ...connection, protocol: "openai_responses" },
  { ...connection, source: "direct" as const, providerFamily: "anthropic" },
])("hides the compatible setting on non-Chat adapters", async (native) => {
  await render(
    createElement(ModelDialog, {
      ...props,
      connection: native,
      connections: [native],
      model,
    }),
  );
  expect(controls().textContent).not.toContain(messages["aiHub.reasoning"]);
});

it("edits declared capabilities with revision and dimensions, never writing a verification result", async () => {
  await render(
    createElement(ModelDialog, {
      ...props,
      connection,
      connections: [connection],
      model,
    }),
  );
  expect(field("aiHub.modelId").disabled).toBe(true);
  await click(choice(messages["aiHub.slot.embedding"]));
  expect(submit().disabled).toBe(true);
  await type("aiHub.batch.dimensions", "512");
  api.mockResolvedValueOnce({});
  await click(submit());
  expect(api).toHaveBeenCalledWith(
    base + "/models/model",
    "PATCH",
    expect.objectContaining({
      capabilities: ["chat", "embedding"],
      revision: 4,
      dimensions: 512,
    }),
  );
  expect(api.mock.calls[0]![2]).not.toHaveProperty("verifiedCapabilities");
  expect(api.mock.calls[0]![2]).not.toHaveProperty("enabled");
});
it.each(["gemini", "anthropic"])(
  "restricts capability editing for %s",
  async (protocol) => {
    const target = { ...connection, protocol };
    await render(
      createElement(ModelDialog, {
        ...props,
        connection: target,
        connections: [target],
        model,
      }),
    );
    expect(controls().textContent).not.toContain(messages["aiHub.reasoning"]);
    expect(choice(messages["aiHub.slot.embedding"]).disabled).toBe(true);
    expect(choice(messages["aiHub.slot.rerank"]).disabled).toBe(true);
    expect(choice(messages["aiHub.slot.vision"]).disabled).toBe(false);
  },
);

it("rotates a key without sending another connection attribute", async () => {
  await render(createElement(ConnectionDialog, { ...props, connection }));
  expect(submit().disabled).toBe(true);
  expect(controls().querySelectorAll("input")).toHaveLength(1);
  await type("aiHub.apiKey", "synthetic-new");
  api.mockResolvedValueOnce({});
  await click(submit());
  expect(api).toHaveBeenCalledWith(
    base + "/connections/gateway/rotate",
    "POST",
    { credential: "synthetic-new", revision: 3 },
  );
});
it("does not lock an incompatible initial slot into the disabled capabilities of a new model", async () => {
  const target = {
    ...connection,
    id: "messages",
    name: "Messages",
    protocol: "anthropic",
  };
  await render(
    createElement(ModelDialog, {
      ...props,
      connection: target,
      connections: [target, connection],
      initialSlot: "embedding",
    }),
  );
  expect(choice(messages["aiHub.slot.embedding"]).disabled).toBe(true);
  expect(choice(messages["aiHub.slot.embedding"]).checked).toBe(false);
  await type("aiHub.modelId", "team-model");
  expect(submit().disabled).toBe(true);
  await select(
    "aiHub.connection",
    connection.name + " · " + messages["aiHub.protocol.openai_compatible"],
  );
  expect(choice(messages["aiHub.slot.embedding"]).checked).toBe(true);
  await type("aiHub.batch.dimensions", "512");
  expect(submit().disabled).toBe(false);
});
