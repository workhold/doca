// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { catalogs } from "@doca/i18n";
import { LocaleProvider } from "@web/shared/i18n.js";
import { AIHubUnified } from "@web/features/ai/ai-hub-unified.js";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@web/shared/api.js", () => ({ api }));
const messages = catalogs.zh;
const slots = [
  "chat",
  "search_summary",
  "vision",
  "image_generation",
  "embedding",
  "rerank",
];
const prefix = "/admin/ai/hub/unified";
let root: Root;
let activeImportId: string | null;
let legacyAvailable: boolean;
let skippedItems: boolean;
const button = (label: string, container: ParentNode = document) =>
  Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === label,
  );
async function click(element?: HTMLElement | null) {
  expect(element).toBeTruthy();
  await act(async () => element!.click());
}
async function render() {
  await act(async () =>
    root.render(
      createElement(LocaleProvider, {
        initialLocale: "zh",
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
  activeImportId = null;
  legacyAvailable = true;
  skippedItems = false;
  api.mockImplementation(async (path, method, body) => {
    if (path === prefix + "/connections")
      return { connections: [], models: [], services: [], policy: null };
    if (path === prefix + "/slots")
      return {
        slots: slots.map((slot) => ({
          slot,
          modelId: null,
          legacyModelId: null,
          revision: 0,
          fallbackConfigured: slot === "chat",
        })),
      };
    if (path.endsWith("/embedding-rebuilds")) return { items: [] };
    if (path === prefix + "/official-skills")
      return { revision: 1, skills: [] };
    if (path === prefix + "/legacy/preview")
      return {
        available: legacyAvailable,
        activeImportId,
        digest: "source",
        revision: 3,
        vendors: [],
        models: [],
        warnings: [
          "legacy_credentials_are_imported_only_as_encrypted_records",
          "protocol_and_capabilities_require_probe",
          "unexpected_internal_warning",
          ...(skippedItems ? ["legacy_items_skipped"] : []),
        ],
      };
    if (path === prefix + "/legacy/rollback" && method === "POST") {
      activeImportId = null;
      return { id: body.importId, status: "rolled_back" };
    }
    if (path === prefix + "/legacy/import" && method === "POST") {
      activeImportId = "receipt";
      return {
        id: activeImportId,
        status: skippedItems ? "completed_with_warnings" : "completed",
      };
    }
    if (path === prefix + "/policy" && method === "PUT") return { revision: 1 };
    throw new Error(path);
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  api.mockReset();
});

it("keeps slots, services and policy available before the first connection", async () => {
  await render();
  expect(
    Array.from(
      document.querySelectorAll(".ai-hub-card h3"),
      (item) => item.textContent,
    ),
  ).toEqual([
    messages["aiHub.slotsTitle"],
    messages["aiHub.connectionsTitle"],
    messages["aiHub.servicesTitle"],
    messages["aiHub.policyTitle"],
  ]);
  const cards = document.querySelectorAll<HTMLElement>("[data-slot]");
  expect(cards).toHaveLength(6);
  expect(cards[0]?.textContent).toContain(messages["aiHub.fallback.chat"]);
  expect(cards[2]?.textContent).toContain(messages["aiHub.notConfigured"]);
  expect(
    button(messages["aiHub.addConnection"])?.closest(".ai-hub-empty"),
  ).toBeTruthy();
  expect(button(messages["aiHub.addService"])?.disabled).toBe(false);
  await click(button(messages["aiHub.saveStrategy"]));
  expect(api).toHaveBeenCalledWith(
    prefix + "/policy",
    "PUT",
    expect.objectContaining({ revision: 0 }),
  );
  await click(cards[2]?.querySelector("button"));
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog.textContent).toContain(messages["aiHub.setupModelHint"]);
  await click(button(messages["aiHub.addConnection"], dialog));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    messages["aiHub.addConnection"],
  );
  expect(
    api.mock.calls.some(
      ([path, method]) => path.includes("/slots/") && method === "PUT",
    ),
  ).toBe(false);
});

it("recovers an existing rollback action after a remount and clears it after rollback", async () => {
  activeImportId = "receipt";
  await render();
  await click(button(messages["aiHub.skillsTab"]));
  await click(button(messages["aiHub.title"]));
  await click(button(messages["aiHub.rollbackImport"]));
  expect(api).toHaveBeenCalledWith(prefix + "/legacy/rollback", "POST", {
    importId: "receipt",
    confirm: true,
  });
  expect(button(messages["aiHub.rollbackImport"])).toBeUndefined();
  await click(button(messages["aiHub.previewImport"]));
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  for (const key of [
    "aiHub.legacyEncryptedHint",
    "aiHub.legacyProbeHint",
    "aiHub.legacyUnknownHint",
  ] as const)
    expect(dialog.textContent).toContain(messages[key]);
  expect(dialog.textContent).not.toMatch(
    /encrypted_records|require_probe|unexpected_internal/,
  );
  expect(api.mock.calls.some(([path]) => path.endsWith("/legacy/import"))).toBe(
    false,
  );
  await click(button(messages["aiHub.legacyImport"], dialog));
  expect(api).toHaveBeenCalledWith(prefix + "/legacy/import", "POST", {
    sourceDigest: "source",
    sourceRevision: 3,
    confirm: true,
  });
  expect(button(messages["aiHub.rollbackImport"])).toBeDefined();
});

async function checkManualSetup() {
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.body.textContent).toContain(
    messages["aiHub.legacyManualOnly"],
  );
  expect(document.body.textContent).not.toMatch(
    /legacy_items_skipped|no_importable_items|internal_error/,
  );
  expect(button(messages["aiHub.previewImport"])).toBeUndefined();
  expect(button(messages["aiHub.rollbackImport"])).toBeUndefined();
  await click(button(messages["aiHub.connectionsTitle"]));
  expect(document.activeElement?.querySelector("h3")?.textContent).toBe(
    messages["aiHub.connectionsTitle"],
  );
}

it("directs administrators to Connections when no legacy item can be imported", async () => {
  legacyAvailable = false;
  skippedItems = true;
  await render();
  await checkManualSetup();
  expect(api.mock.calls.some(([, method]) => method === "POST")).toBe(false);
});

it("offers manual setup after all candidates fail live import checks", async () => {
  await render();
  await click(button(messages["aiHub.previewImport"]));
  api.mockRejectedValueOnce({
    status: 422,
    payload: {
      message: "ai_hub_legacy_no_importable_items",
      detail: "internal_error",
    },
  });
  await click(button(messages["aiHub.legacyImport"]));
  await checkManualSetup();
});

it("keeps partial import warnings and rollback available after reloading", async () => {
  skippedItems = true;
  await render();
  await click(button(messages["aiHub.previewImport"]));
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog.textContent).toContain(messages["aiHub.legacySkippedHint"]);
  expect(dialog.textContent).not.toContain("legacy_items_skipped");
  await click(button(messages["aiHub.legacyImport"], dialog));
  expect(document.body.textContent).toContain(messages["aiHub.legacyPartial"]);
  await click(button(messages["aiHub.refresh"]));
  expect(button(messages["aiHub.rollbackImport"])).toBeDefined();
  expect(button(messages["aiHub.connectionsTitle"])).toBeDefined();
  expect(document.querySelector(".ai-hub-migration")?.textContent).toContain(
    messages["aiHub.legacySkippedHint"],
  );
});

it("keeps a revision conflict distinct from unavailable legacy candidates", async () => {
  await render();
  await click(button(messages["aiHub.previewImport"]));
  api.mockRejectedValueOnce({
    status: 409,
    payload: { message: "ai_hub_legacy_revision_conflict" },
  });
  await click(button(messages["aiHub.legacyImport"]));
  const error = document.querySelector('[role="dialog"] [role="alert"]');
  expect(error?.textContent).toBe(messages["aiHub.conflict"]);
  expect(document.body.textContent).not.toContain(
    "ai_hub_legacy_revision_conflict",
  );
});
