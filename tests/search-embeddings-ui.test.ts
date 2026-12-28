// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LocaleProvider } from "@web/shared/i18n.js";
import { SearchSettings } from "@web/features/search/search-settings.js";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@web/shared/api.js", () => ({ api: request }));
vi.mock("@web/features/admin/service-credentials.js", () => ({
  ServiceCredentials: () => null,
}));

let root: Root;
let settings: {
  generation: number;
  enabled: boolean;
  indexing: boolean;
  capabilities: { ready: boolean; version: string; error: string };
  [key: string]: unknown;
};
let modelId: string | null;
const saveButton = () =>
  document.querySelector<HTMLButtonElement>(
    ".search-embedding-settings form button.primary",
  )!;
const render = () =>
  act(async () =>
    root.render(
      createElement(LocaleProvider, {
        initialLocale: "en",
        children: createElement(SearchSettings),
      }),
    ),
  );

const originalScroll = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "scrollIntoView",
);
beforeEach(() => {
  // jsdom has no scrolling implementation for the real Select popover.
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  vi.stubGlobal("localStorage", jsdom.window.localStorage);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  settings = {
    generation: 1,
    enabled: true,
    endpoint: "http://localhost:7700",
    index_name: "doca",
    indexing: false,
    progress: { chunks: 37, vectors: 21, failed: 3 },
    capabilities: { ready: true, version: "1.40", error: "" },
    image_recognition_enabled: false,
    reconcile_interval_hours: 6,
    reconciliation: {
      phase: "idle",
      nextAt: "2026-01-01",
      scanned: 0,
      differences: 0,
      pending: 0,
    },
    embedding: { status: "disabled" },
  };
  modelId = null;
  request.mockImplementation(
    async (
      path: string,
      method: string,
      payload: { modelId: string | null },
    ) => {
      if (path === "/admin/search") return { ...settings };
      if (path === "/admin/search/rag/rerank")
        return {
          modelId: method === "PUT" ? payload.modelId : null,
          models: [
            { id: "one", alias: "R1", vendor: "Local" },
            { id: "two", alias: "R2", vendor: "External" },
          ],
          revision: 5,
        };
      if (path !== "/admin/search/embeddings") throw new Error(path);
      if (method === "PUT") {
        settings = {
          ...settings,
          generation: settings.generation + 1,
          indexing: true,
          embedding: { status: "building", name: "Local" },
        };
        modelId = payload.modelId;
        return { generation: settings.generation, modelId };
      }
      return {
        enabled: true,
        generation: settings.generation,
        modelId,
        minScore: 0.7,
        aiRevision: 5,
        models: [
          {
            id: "private",
            name: "Local",
            model: "text-model",
            vendor: "Ollama",
            dimensions: 3,
            issue: "",
          },
        ],
      };
    },
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  if (originalScroll)
    Object.defineProperty(
      HTMLElement.prototype,
      "scrollIntoView",
      originalScroll,
    );
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  vi.unstubAllGlobals();
  request.mockReset();
});

it("explains re-selection, selects an existing model only, and shows the rebuild lock", async () => {
  await render();
  expect(document.body.textContent).toContain("Select an existing model again");
  expect(document.body.textContent).toContain(
    "document chunks and search queries",
  );
  expect(
    document.querySelector(".search-embedding-settings textarea"),
  ).toBeNull();
  const trigger = document.querySelector<HTMLButtonElement>(
    ".search-embedding-settings .select-trigger",
  )!;
  await act(async () => trigger.click());
  const local = Array.from(
    document.querySelectorAll<HTMLElement>('[role="option"]'),
  ).find((e) => e.textContent?.includes("Local"))!;
  await act(async () => local.click());
  expect(saveButton().disabled).toBe(false);
  await act(async () => saveButton().click());
  expect(request).toHaveBeenCalledWith("/admin/search/embeddings", "PUT", {
    modelId: "private",
    aiRevision: 5,
    generation: 1,
  });
  expect(saveButton().disabled).toBe(true);
  expect(document.body.textContent).toContain("Building index");
  expect(request.mock.calls.some(([path]) => path.endsWith("/status"))).toBe(
    false,
  );
});

it("shows the capability diagnostic and database fallback when the search engine cannot serve vectors", async () => {
  settings.capabilities = {
    ready: false,
    version: "1.0",
    error: "Test capability missing",
  };
  await render();
  expect(document.body.textContent).toContain("Test capability missing");
  expect(document.body.textContent).toContain("database full-text search");
  expect(saveButton().disabled).toBe(true);
});

it("shows host chunk counts and the combined probe only when it passed", async () => {
  await render();
  const status = document.querySelector(".search-index-status")!;
  expect(
    Array.from(status.querySelectorAll("dd"), (el) => el.textContent),
  ).toEqual(["0", "0", "0", "37", "21", "3"]);
  for (const capability of ["userProvided", "distinct", "hybrid", "/similar"])
    expect(status.textContent).toContain(capability);
});

it("requires fresh consent for each rerank model and allows disabling without consent", async () => {
  await render();
  const card = document.querySelector(
    '[aria-labelledby="search-rerank-heading"]',
  );
  expect(card).toBeTruthy();
  const submit = () =>
    card!.querySelector<HTMLButtonElement>("button.primary")!;
  const confirm = () =>
    card!.querySelector<HTMLInputElement>('input[type="checkbox"]');
  const select = async (index: number) => {
    await act(async () =>
      card!.querySelector<HTMLButtonElement>('[role="combobox"]')!.click(),
    );
    await act(async () =>
      document.querySelectorAll<HTMLElement>('[role="option"]')[index]!.click(),
    );
  };
  await select(1);
  expect(submit().disabled).toBe(true);
  expect(card!.textContent).toContain("R1");
  await act(async () => confirm()!.click());
  expect(submit().disabled).toBe(false);
  await select(2);
  expect(confirm()!.checked).toBe(false);
  expect(confirm()!.closest("label")?.textContent).toContain("External");
  expect(submit().disabled).toBe(true);
  await act(async () => confirm()!.click());
  await act(async () => submit().click());
  expect(submit().disabled).toBe(true);
  await select(0);
  expect(confirm()).toBeNull();
  await act(async () => submit().click());
  expect(request.mock.calls.filter(([, method]) => method === "PUT")).toEqual([
    [
      "/admin/search/rag/rerank",
      "PUT",
      { modelId: "two", revision: 5, confirmExternal: true },
    ],
    [
      "/admin/search/rag/rerank",
      "PUT",
      { modelId: null, revision: 5, confirmExternal: false },
    ],
  ]);
});
