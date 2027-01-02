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
const render = () =>
  act(async () =>
    root.render(
      createElement(LocaleProvider, {
        initialLocale: "en",
        children: createElement(SearchSettings),
      }),
    ),
  );

beforeEach(() => {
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
  request.mockImplementation(async (path: string, method: string) => {
    if (method === "PUT") throw new Error("unexpected model write");
    if (path === "/admin/search") return { ...settings };
    if (path === "/admin/search/rag/rerank")
      return {
        modelId: modelId ? "rank" : null,
        models: modelId
          ? [{ id: "rank", alias: "Ranker", vendor: "Local" }]
          : [],
        revision: 5,
      };
    if (path !== "/admin/search/embeddings") throw new Error(path);
    return {
      enabled: true,
      generation: settings.generation,
      modelId,
      minScore: 0.7,
      aiRevision: 5,
      models: modelId
        ? [
            {
              id: "private",
              name: "Local",
              model: "text-model",
              vendor: "Ollama",
              dimensions: 3,
              issue: "",
            },
          ]
        : [],
    };
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  request.mockReset();
});

it("directs administrators to AI Hub when search slots are empty", async () => {
  await render();
  for (const id of ["search-embedding-heading", "search-rerank-heading"]) {
    const card = document.querySelector('[aria-labelledby="' + id + '"]')!;
    expect(card.textContent).toContain("AI Hub");
    expect(
      card.querySelector('[role="combobox"],select,.select-trigger'),
    ).toBeNull();
  }
  expect(document.body.textContent).toContain("Keyword search only");
  expect(request.mock.calls.some(([, method]) => method === "PUT")).toBe(false);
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
  expect(
    document.querySelector(".search-embedding-settings .select-trigger"),
  ).toBeNull();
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

it("shows the Hub bindings read-only and keeps relevance editable", async () => {
  modelId = "private";
  settings.embedding = { status: "building" };
  await render();
  const embedding = document.querySelector(".search-embedding-settings")!;
  const rerank = document.querySelector(
    '[aria-labelledby="search-rerank-heading"]',
  )!;
  expect(embedding.textContent).toContain("Building index");
  expect(embedding.textContent).toContain("text-model");
  expect(embedding.querySelector('input[type="number"]')).toBeTruthy();
  expect(rerank.textContent).toContain("Ranker");
  for (const card of [embedding, rerank]) {
    expect(
      card.querySelector('[role="combobox"],select,.select-trigger'),
    ).toBeNull();
  }
});
