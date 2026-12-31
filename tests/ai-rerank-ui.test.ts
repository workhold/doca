// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { policyContext } from "./fixtures/hub-policy-context.js";
import { catalogs } from "@doca/i18n";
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

it("keeps verified rerank models separate from chat and image grants in AI Hub", async () => {
  const base = "/admin/ai/hub/unified";
  const model = {
    id: "ranker",
    connectionId: "gateway",
    enabled: true,
    alias: "R1",
    upstreamModel: "fixture-rank",
    capabilities: ["rerank"],
    verifiedCapabilities: ["rerank"],
  };
  const slots = [
    { slot: "rerank", modelId: null as string | null, revision: 2 },
  ];
  api.mockImplementation(async (path, method, body) => {
    if (path === base + "/connections")
      return {
        connections: [
          { id: "gateway", enabled: true },
          { id: "disabled", enabled: false },
        ],
        models: [
          model,
          { ...model, id: "pending", alias: "Unverified", enabled: false },
          {
            ...model,
            id: "inactive",
            alias: "Inactive",
            connectionId: "disabled",
          },
        ],
        policy: null,
        policyContext,
        services: [],
      };
    if (path === base + "/legacy/preview")
      return { available: false, warnings: [] };
    if (path === "/admin/ai/hub/embedding-rebuilds") return { items: [] };
    if (path === base + "/slots") return { slots };
    if (path === base + "/slots/rerank" && method === "PUT") {
      slots[0] = { slot: "rerank", modelId: body.modelId, revision: 3 };
      return slots[0];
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
  const click = async (selector: string) => {
    const button = document.querySelector<HTMLElement>(selector);
    expect(button, selector).toBeTruthy();
    await act(async () => button!.click());
  };
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
  for (const slot of ["chat", "vision", "image_generation"]) {
    await click(`[data-slot="${slot}"] button`);
    expect(dialog().textContent).toContain(
      catalogs.en["aiHub.noEligibleModel"],
    );
    expect(dialog().querySelector(".primary")).toBeNull();
    await click('[role="dialog"] header button');
  }
  await click('[data-slot="rerank"] button');
  expect(dialog().textContent).toContain(
    catalogs.en["aiHub.slotNotice.rerank"],
  );
  const confirm = dialog().querySelector<HTMLButtonElement>("footer .primary")!;
  expect(confirm.disabled).toBe(true);
  const choices = dialog().querySelectorAll("[data-group=readyGroup] label");
  expect(choices).toHaveLength(1);
  expect(choices[0]?.textContent).toContain("fixture-rank");
  expect(
    dialog().querySelector("[data-group=pendingGroup]")?.textContent,
  ).toContain("Unverified");
  expect(dialog().textContent).not.toContain("Inactive");
  await click("[data-group=readyGroup] input");
  await click('[role="dialog"] input[type="checkbox"]');
  expect(confirm.disabled).toBe(false);
  await click('[role="dialog"] footer .primary');
  expect(api.mock.calls.filter(([, method]) => method === "PUT")).toEqual([
    [
      base + "/slots/rerank",
      "PUT",
      { revision: 2, modelId: "ranker", confirmExternal: true },
    ],
  ]);
  expect(document.querySelector('[data-slot="rerank"]')?.textContent).toContain(
    "R1",
  );
});
