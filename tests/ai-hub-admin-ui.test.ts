// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, vi, it, expect } from "vitest";
import { aiProviders } from "@core/modules/ai/providers.js";
import { LocaleProvider } from "@web/shared/i18n.js";
import { AIAdmin } from "@web/features/ai/ai-admin.js";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@web/shared/api.js", () => ({ api }));
let root: Root;
const path = "/admin/ai/hub";
const ops = path + "/embedding-rebuilds";
const chat = {
  id: "hub:a",
  alias: "North",
  model: "north",
  source: "gateway",
  gateway: "magpie",
  provider: "compatible",
  origin: "https://model.invalid",
  basePath: "/v1",
  capabilities: ["chat", "vision", "search_summary"],
  hasKey: true,
  credentialRef: "never-render-this-ref",
};
const vector = {
  ...chat,
  id: "hub:b",
  alias: "Vector",
  model: "vec",
  capabilities: ["embedding"],
  dimensions: 4,
};
const slots = ["chat", "embedding", "rerank", "vision", "search_summary"];
const op = {
  operationId: "example",
  createdAt: "2026-11-01T10:00:00Z",
  updatedAt: "2026-11-01T10:10:00Z",
  targetModelId: vector.id,
  dimensions: 4,
  status: "building",
  retained: false,
  swapConfirmed: false,
};
let operations: (typeof op)[], revision: number;
let handler: (
  p: string,
  method: string,
  body: Record<string, unknown>,
) => unknown;
const query = (s: string) => document.querySelector<HTMLButtonElement>(s)!;
const click = async (s: string) => act(async () => query(s).click());
const text = () => document.body.textContent!;
const puts = () => api.mock.calls.filter(([, method]) => method === "PUT");
async function mount() {
  await act(async () =>
    root.render(
      createElement(LocaleProvider, {
        initialLocale: "en",
        children: createElement(AIAdmin),
      }),
    ),
  );
  expect(api.mock.calls.map(([p]) => p)).toEqual(["/admin/ai"]);
  const tab = Array.from(document.querySelectorAll("button")).find(
    (b) => b.textContent === "Doca AI Hub",
  );
  expect(tab).toBeDefined();
  await act(async () => tab!.click());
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
  operations = [];
  revision = 7;
  handler = () => {
    throw Error("unexpected");
  };
  api.mockImplementation(async (p, method = "GET", body) => {
    if (p === "/admin/ai")
      return { config: { vendors: [], models: [], revision: 1 } };
    if (p === path)
      return {
        providers: aiProviders,
        gateways: ["magpie"],
        models: [chat, vector],
        metadata: {
          status: "verified",
          revision,
          provenance: "bundled",
          fetchedAt: op.createdAt,
          models: [
            {
              provider: "openai",
              model: "snapshot-model",
              capabilities: ["chat"],
            },
          ],
        },
        slots: Object.fromEntries(
          slots.map((s) => [s, { modelId: null, revision }]),
        ),
      };
    if (p === path + "/diagnostics")
      return {
        slots: Object.fromEntries(
          slots.map((s) => [
            s,
            { status: "unbound", source: "legacy", revision },
          ]),
        ),
      };
    if (p === ops) return { items: operations };
    return handler(p, method, body);
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  api.mockReset();
});
it("loads Hub only on demand, tests one capability and never submits a stale grant again", async () => {
  handler = (p, _, body) => {
    if (p.endsWith("/probe")) return { ok: true, code: "ok", elapsedMs: 37 };
    if (p.endsWith("/slots/chat")) {
      revision++;
      throw Object.assign(Error("never-render-secret"), {
        status: 409,
        payload: { message: "ai_hub_revision_conflict" },
      });
    }
    throw Error(String(body));
  };
  await mount();
  expect(document.querySelectorAll(".ai-hub [data-slot]")).toHaveLength(5);
  expect(text()).toContain("Use Main chat");
  expect(text()).not.toContain("never-render-this-ref");
  await click('[data-slot="chat"] .hub-edit');
  expect(query(".hub-assign-dialog footer .primary").disabled).toBe(true);
  expect(text()).toContain("authorized tool context");
  await click(".hub-probe");
  expect(text()).toContain("37 ms");
  expect(api.mock.calls.find(([p]) => p.endsWith("/probe"))?.[2]).toEqual({
    modelId: chat.id,
    slot: "chat",
  });
  await click('.hub-assign-dialog input[type="checkbox"]');
  await click(".hub-assign-dialog footer .primary");
  expect(puts()[0]?.[2]).toEqual({
    modelId: chat.id,
    revision: 7,
    confirmExternal: true,
  });
  expect(text()).toContain("Settings changed");
  expect(text()).not.toContain("never-render-secret");
  await click(".hub-reload");
  await click('[data-slot="chat"] .hub-edit');
  expect(query(".hub-assign-dialog footer .primary").disabled).toBe(true);
  expect(puts()).toHaveLength(1);
});
it("uses a second confirmation for incompatible vectors and fences ambiguous swaps", async () => {
  handler = (p, _, body) => {
    if (p.endsWith("/slots/embedding")) {
      if (!body.confirmRebuild)
        throw { status: 409, payload: { message: "ai_hub_rebuild_required" } };
      operations = [op];
      return { status: "queued", operationId: op.operationId };
    }
    throw Error("unexpected");
  };
  await mount();
  await click('[data-slot="embedding"] .hub-edit');
  await click('.hub-assign-dialog input[type="checkbox"]');
  await click(".hub-assign-dialog footer .primary");
  expect(text()).toContain("requires a new index");
  expect(puts()).toHaveLength(1);
  expect(puts()[0]?.[2]).not.toHaveProperty("confirmRebuild");
  await click(".hub-assign-dialog footer .primary");
  expect(puts()[1]?.[2]).toEqual({
    modelId: vector.id,
    revision: 7,
    confirmExternal: true,
    confirmRebuild: true,
  });
  expect(text()).toContain("Building index");
  operations = [{ ...op, status: "ambiguous" }];
  await click(".hub-reload");
  expect(text()).toContain("Do not repeat");
  expect(query(".hub-cancel")).toBeNull();
  expect(query(".hub-cleanup")).toBeNull();
  expect(query('[data-slot="embedding"] .hub-edit').disabled).toBe(true);
});
it.each(["cancel", "cleanup"])(
  "requires a separate confirmation for %s",
  async (action) => {
    const cleanup = action === "cleanup";
    operations = [
      cleanup
        ? { ...op, status: "completed", retained: true, swapConfirmed: true }
        : op,
    ];
    handler = () => ({ retained: false });
    await mount();
    await click(cleanup ? ".hub-cleanup" : ".hub-cancel");
    expect(api.mock.calls.some(([p]) => p.startsWith(ops + "/"))).toBe(false);
    await click('[role="dialog"] footer .primary');
    const sent = api.mock.calls.find(([p]) => p.startsWith(ops + "/"));
    expect(sent?.[0]).toBe(
      ops + "/example/" + (cleanup ? "retained" : "cancel"),
    );
    expect(sent?.[1]).toBe(cleanup ? "DELETE" : "POST");
    expect(sent?.[2]).toEqual(cleanup ? { confirm: true } : undefined);
  },
);

it("refreshes metadata only on demand and keeps browsing the verified records when offline", async () => {
  handler = () => ({
    revision: ++revision,
    provenance: "bundled",
    status: "stale",
    fetchedAt: op.updatedAt,
    models: [
      { model: "snapshot-model", provider: "openai", capabilities: ["chat"] },
    ],
  });
  await mount();
  expect(text()).toContain("snapshot-model");
  expect(api.mock.calls.every(([, m]) => !m || m === "GET")).toBe(true);
  await click(".hub-refresh");
  expect(api.mock.calls.at(-1)?.slice(0, 3)).toEqual([
    path + "/metadata/refresh",
    "POST",
    { revision: 7 },
  ]);
  expect(text()).toContain("last verified snapshot");
  await click(".hub-use-model");
  expect(
    document.querySelector<HTMLInputElement>(".ai-hub-entry input[name=alias]")
      ?.value,
  ).toBe("snapshot-model");
  expect(puts()).toHaveLength(0);
});

it("does not dismiss an unrelated form on a late catalog conflict", async () => {
  let reject!: (reason: unknown) => void;
  handler = () =>
    new Promise((_, fail) => {
      reject = fail;
    });
  await mount();
  await click(".hub-refresh");
  await click(".hub-add");
  const dialog = query(".ai-hub-entry");
  expect(dialog).toBeTruthy();
  await act(async () =>
    reject({ status: 409, payload: { message: "ai_hub_revision_conflict" } }),
  );
  expect(query(".ai-hub-entry")).toBe(dialog);
  expect(text()).toContain("Settings changed");
  expect(query(".hub-refresh").disabled).toBe(true);
});

it("only sends the saved gateway model ID and never exposes upstream failures", async () => {
  handler = () => {
    throw Object.assign(Error("never-render-secret"), {
      status: 502,
      payload: {
        message: "ai_hub_discovery_failed",
        data: "never-render-secret",
      },
    });
  };
  await mount();
  await click(".hub-discover-saved");
  expect(api.mock.calls.some(([p]) => p.endsWith("/discover"))).toBe(false);
  await click(".hub-confirm-dialog footer .primary");
  expect(api.mock.calls.at(-1)?.slice(0, 3)).toEqual([
    path + "/discover",
    "POST",
    { modelId: chat.id },
  ]);
  expect(text()).toContain("Could not list models");
  expect(text()).not.toContain("never-render-secret");
});

it("reads the outcome before displaying the live slot and stops polling after the swap", async () => {
  vi.useFakeTimers();
  operations = [op];
  await mount();
  const requests = () => api.mock.calls.map(([p]) => p);
  expect(requests().indexOf(ops)).toBeLessThan(requests().indexOf(path));
  operations = [
    { ...op, status: "completed", retained: true, swapConfirmed: true },
  ];
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2600);
  });
  expect(requests().filter((p) => p === path)).toHaveLength(2);
  expect(query(".hub-cleanup")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5200);
  });
  expect(requests().filter((p) => p === ops)).toHaveLength(2);
});

it("renders an unsuccessful 200 probe without losing keyboard focus or authorizing a binding", async () => {
  handler = () => ({ ok: false, code: "timeout", elapsedMs: 2001 });
  await mount();
  await click('[data-slot="chat"] .hub-edit');
  query(".hub-probe").focus();
  await click(".hub-probe");
  expect(text()).toContain("Capability test timed out");
  expect(text()).not.toContain("Test passed");
  expect(document.activeElement).toBe(query(".hub-probe"));
  expect(query(".hub-assign-dialog footer .primary").disabled).toBe(true);
});
