// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LocaleProvider } from "@web/shared/i18n.js";
import { AIAdmin } from "@web/features/ai/ai-admin.js";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@web/shared/api.js", () => ({ api }));
let root: Root;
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

it("switches to a dedicated rerank role and clears incompatible chat and media assignments", async () => {
  const model = {
    id: "fixture",
    vendorId: "custom",
    enabled: true,
    alias: "R1",
    model: "fixture-model",
    tools: true,
    vision: true,
    pdf: true,
    maxInput: 32000,
    maxOutput: 1024,
  };
  const vendor = {
    id: "custom",
    name: "Custom",
    provider: "compatible",
    enabled: true,
    baseUrl: "https://model.invalid/v1",
    apiKey: null,
    hasKey: true,
  };
  let config = {
    revision: 1,
    vendors: [vendor],
    models: [model],
    defaultModel: model.id,
    mediaModel: model.id,
  };
  api.mockImplementation(async (path, method, body) => {
    if (path === "/admin/ai") return { config };
    if (path === "/admin/ai/management" && method === "PUT") {
      config = { ...body.config, revision: 2 };
      return { revision: 2 };
    }
    throw new Error(path);
  });
  await act(async () =>
    root.render(
      createElement(LocaleProvider, {
        initialLocale: "en",
        children: createElement(AIAdmin),
      }),
    ),
  );
  const click = async (element: HTMLElement) =>
    act(async () => element.click());
  const edit = () =>
    Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent === "Edit model",
    )!;
  await click(edit());
  const purpose = document.querySelector<HTMLElement>(
    '[aria-label="Model use"]',
  )!;
  await act(async () => {
    purpose.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
  const option = Array.from(
    document.querySelectorAll<HTMLElement>("[title]"),
  ).find((e) => e.title === "Rerank");
  expect(option).toBeDefined();
  await click(option!);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "/rerank",
  );
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "Input token rate",
  );
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain(
    "Output token rate",
  );
  await click(
    document.querySelector<HTMLButtonElement>("form button.primary")!,
  );
  expect(config).toMatchObject({
    defaultModel: "",
    mediaModel: "",
    models: [
      {
        id: model.id,
        rerank: true,
        embedding: false,
        tools: false,
        vision: false,
        pdf: false,
        imageGeneration: false,
      },
    ],
  });
  expect(document.querySelector(".ai-capability-tags")?.textContent).toBe(
    "Rerank",
  );
});
