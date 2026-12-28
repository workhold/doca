// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createTranslator,
  encodeSystemError,
  locales,
  systemErrorMessage,
} from "@doca/i18n";
import { LocaleProvider } from "@web/shared/i18n.js";
import { SearchSettings } from "@web/features/search/search-settings.js";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@web/shared/api.js", () => ({ api: request }));
vi.mock("@web/features/admin/service-credentials.js", () => ({
  ServiceCredentials: () => null,
}));
vi.mock("@web/features/search/search-embeddings.js", () => ({
  SearchEmbeddingSettings: () => null,
}));

const path = "/admin/search/rag";
const card = () =>
  document.querySelector('[aria-labelledby="search-rag-heading"]');
const toggle = () =>
  card()?.querySelector<HTMLInputElement>('input[type="checkbox"]');
let root: Root;
let enabled: boolean;

beforeEach(() => {
  vi.stubGlobal("localStorage", jsdom.window.localStorage);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  enabled = false;
  request.mockImplementation(async (url, method, body) => {
    if (url === "/admin/search")
      return {
        enabled: false,
        progress: { chunks: 0, vectors: 0, failed: 0 },
        endpoint: "http://localhost:7700",
        index_name: "example",
        reconcile_interval_hours: 6,
        image_recognition_enabled: false,
        capabilities: { ready: false },
        reconciliation: {
          phase: "idle",
          scanned: 0,
          differences: 0,
          pending: 0,
        },
        embedding: { status: "disabled" },
      };
    if (url === path + "/query")
      return { enabled: method === "PUT" && body.enabled };
    if (url !== path) throw new Error(url);
    if (method === "PUT") enabled = body.enabled;
    return { enabled };
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  request.mockReset();
});

const render = () =>
  act(async () =>
    root.render(
      createElement(LocaleProvider, {
        initialLocale: "en",
        children: createElement(SearchSettings),
      }),
    ),
  );

it("uses the independent site switch without changing search, models or MCP grants", async () => {
  await render();
  expect(toggle()?.checked).toBe(false);
  expect(card()?.textContent).toContain("document outlines");
  expect(card()?.textContent).toContain("explicit MCP grants");
  await act(async () => toggle()!.click());
  expect(toggle()?.checked).toBe(true);
  await act(async () => root.render(null));
  await render();
  expect(toggle()?.checked).toBe(true);
  await act(async () => toggle()!.click());
  expect(toggle()?.checked).toBe(false);
  expect(request.mock.calls.filter(([, method]) => method === "PUT")).toEqual([
    [path, "PUT", { enabled: true }],
    [path, "PUT", { enabled: false }],
  ]);
});

it("disables the control during a write and requires a fresh read after a lost response", async () => {
  await render();
  expect(toggle()).toBeTruthy();
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  request.mockImplementationOnce(async () => {
    enabled = true;
    await pending;
    throw new Error("lost response");
  });
  await act(async () => toggle()!.click());
  expect(toggle()?.disabled).toBe(true);
  await act(async () => finish());
  expect(card()?.querySelector('[role="alert"]')).toBeTruthy();
  expect(toggle()).toBeNull();
  await act(async () => card()!.querySelector("button")!.click());
  expect(toggle()?.checked).toBe(true);
  expect(
    request.mock.calls.filter(([, method]) => method === "PUT"),
  ).toHaveLength(1);
});

it.each(locales)(
  "explains disabled, stale and unavailable retrieval states in %s",
  (locale) => {
    const t = createTranslator(locale);
    const states = [
      "rag_disabled",
      "rag_reference_stale",
      "rag_unavailable",
    ].map((code) => systemErrorMessage(encodeSystemError({ code }), t));
    expect(new Set(states).size).toBe(3);
    expect(states).not.toContain(t("ai.error.unknown"));
  },
);

it("allows explicit search summaries while retrieval tools remain disabled", async () => {
  await render();
  const query = document.querySelector<HTMLInputElement>(
    '[aria-labelledby="search-query-heading"] input[type="checkbox"]',
  );
  expect(query?.checked).toBe(false);
  await act(async () => query!.click());
  expect(query!.checked).toBe(true);
  expect(toggle()!.checked).toBe(false);
  expect(request.mock.calls.filter(([, method]) => method === "PUT")).toEqual([
    [path + "/query", "PUT", { enabled: true }],
  ]);
});

it.each(locales)(
  "distinguishes query, rerank and model failures in %s",
  (locale) => {
    const t = createTranslator(locale);
    const codes = [
      "rag_query_disabled",
      "rag_answer_invalid",
      "rag_query_failed",
      "rag_rerank_invalid",
      "rag_rerank_stale",
      "rag_rerank_confirmation",
      "model_rerank_invalid",
      "model_rerank_test_failed",
      "model_rerank_in_use",
    ];
    const messages = codes.map((code) =>
      systemErrorMessage(encodeSystemError({ code }), t),
    );
    expect(messages).not.toContain(t("ai.error.unknown"));
    expect(new Set(messages).size).toBe(codes.length);
  },
);
