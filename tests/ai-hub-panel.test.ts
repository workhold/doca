// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { policyContext } from "./fixtures/hub-policy-context.js";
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
let login = "one";
let previewFails = false;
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
async function details() {
  await click(
    document.querySelector<HTMLButtonElement>(
      ".ai-hub-migration-notice div button",
    ),
  );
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
  login = "one";
  previewFails = false;
  localStorage.clear();
  activeImportId = null;
  legacyAvailable = true;
  skippedItems = false;
  api.mockImplementation(async (path, method, body) => {
    if (path === prefix + "/connections")
      return {
        connections: [],
        models: [],
        services: [],
        policyContext,
        policy: null,
      };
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
    if (path === prefix + "/legacy/preview" && previewFails)
      throw Error("internal-only");
    if (path === prefix + "/legacy/preview")
      return {
        hasLegacy: true,
        noticeScope: login,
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
  await click(
    document.querySelector<HTMLInputElement>(
      ".hub-first-policy input[type=radio]",
    ),
  );
  await click(
    document.querySelector<HTMLButtonElement>(
      ".hub-first-policy button.primary",
    ),
  );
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
  await details();
  expect(button(messages["aiHub.rollbackImport"])?.disabled).toBe(true);
  await click(
    document.querySelector<HTMLInputElement>(
      "[role=dialog] input[type=checkbox]",
    ),
  );
  await click(button(messages["aiHub.rollbackImport"]));
  expect(api).toHaveBeenCalledWith(prefix + "/legacy/rollback", "POST", {
    importId: "receipt",
    confirm: true,
  });
  expect(button(messages["aiHub.rollbackImport"])).toBeUndefined();
  await details();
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
  await details();
  expect(button(messages["aiHub.rollbackImport"])).toBeDefined();
});

async function checkManualSetup() {
  await details();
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
  await details();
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
  await details();
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog.textContent).toContain(messages["aiHub.legacySkippedHint"]);
  expect(dialog.textContent).not.toContain("legacy_items_skipped");
  await click(button(messages["aiHub.legacyImport"], dialog));
  expect(document.body.textContent).toContain(messages["aiHub.legacyPartial"]);
  await click(button(messages["aiHub.refresh"]));
  await details();
  expect(button(messages["aiHub.rollbackImport"])).toBeDefined();
  expect(button(messages["aiHub.connectionsTitle"])).toBeDefined();
  expect(
    document.querySelector(".ai-hub-legacy-preview-dialog")?.textContent,
  ).toContain(messages["aiHub.legacySkippedHint"]);
});

it("keeps a revision conflict distinct from unavailable legacy candidates", async () => {
  await render();
  await details();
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

it("keeps dismissed legacy notices scoped to the login and refreshes only the selected skill tab", async () => {
  await render();
  expect(document.querySelector("h2")?.textContent).toBe("AI 能力");
  const notice = () => document.querySelector(".ai-hub-migration-notice");
  expect(notice()?.textContent).toContain("下一版本旧配置将全面下线");
  await click(notice()?.querySelector<HTMLButtonElement>(".icon"));
  expect(notice()).toBeNull();
  await click(button(messages["aiHub.refresh"]));
  expect(notice()).toBeNull();
  await click(button("Doca Skill"));
  api.mockClear();
  await click(button(messages["aiHub.refresh"]));
  expect(api.mock.calls.map(([path]) => path)).toEqual([
    prefix + "/official-skills",
  ]);
  await click(button("Doca AI Hub"));
  expect(notice()).toBeNull();
  login = "other-session";
  await click(button(messages["aiHub.refresh"]));
  expect(notice()).toBeTruthy();
});
it("keeps operational cards available when the legacy preview fails", async () => {
  previewFails = true;
  await render();
  expect(document.querySelectorAll("[data-slot]")).toHaveLength(6);
  expect(button(messages["aiHub.addConnection"])).toBeTruthy();
  expect(document.body.textContent).not.toContain("internal-only");
});

const historyPath = "/admin/ai/hub/embedding-rebuilds";
const retainedIndex = {
  operationId: "previous",
  updatedAt: "2026-01-01",
  status: "completed",
  retained: true,
  swapConfirmed: true,
};

it("renders settings without waiting for rebuild history and retries just the failed section", async () => {
  const original = api.getMockImplementation()!;
  let reject!: (error: Error) => void;
  const pending = new Promise((_, fail) => {
    reject = fail;
  });
  let reads = 0;
  api.mockImplementation((url, ...args) =>
    url === historyPath
      ? ++reads === 1
        ? pending
        : Promise.resolve({ items: [] })
      : original(url, ...args),
  );
  await render();
  expect(document.querySelectorAll(".ai-hub-card")).toHaveLength(4);
  expect(button(messages["aiHub.skillsTab"])).toBeTruthy();
  await act(async () => reject(Error("private-upstream-detail")));
  expect(document.body.textContent).not.toContain("private-upstream-detail");
  expect(document.querySelectorAll("[data-slot]")).toHaveLength(6);
  expect(
    document.querySelector(".ai-hub-operations [role=alert]"),
  ).toBeTruthy();
  api.mockClear();
  await click(button(messages["shell.retry"]));
  expect(api.mock.calls.map(([url]) => url)).toEqual([historyPath]);
  expect(button(messages["aiHub.cleanupOldIndex"])).toBeUndefined();
});

it("rechecks the embedding binding before exposing cleanup when the first history read missed a cutover", async () => {
  const original = api.getMockImplementation()!;
  let first = true;
  api.mockImplementation(async (url, ...args) => {
    if (url === historyPath) {
      if (first) {
        first = false;
        throw Error("history unavailable");
      }
      return { items: [retainedIndex] };
    }
    return original(url, ...args);
  });
  await render();
  api.mockClear();
  await click(button(messages["shell.retry"]));
  expect(api.mock.calls.map(([url]) => url)).toEqual([
    historyPath,
    prefix + "/slots",
  ]);
  expect(button(messages["aiHub.cleanupOldIndex"])?.disabled).toBe(false);
});

it("discards a late poll after cancellation and rechecks slot bindings on recovery without replacing policy", async () => {
  vi.useFakeTimers();
  try {
    const original = api.getMockImplementation()!;
    let resolve!: (result: unknown) => void;
    const pending = new Promise((done) => {
      resolve = done;
    });
    let reads = 0;
    api.mockImplementation(async (url, ...args) => {
      if (url === historyPath) {
        reads++;
        if (reads === 1)
          return {
            items: [
              retainedIndex,
              {
                operationId: "active",
                status: "building",
                updatedAt: "2026-01-02",
              },
            ],
          };
        if (reads === 2) return pending;
        if (reads === 3) throw Error("status unavailable");
        return { items: [retainedIndex] };
      }
      if (url === historyPath + "/active/cancel") return {};
      if (url === prefix + "/slots" && reads >= 4)
        return { slots: [{ slot: "embedding", fallbackConfigured: true }] };
      return original(url, ...args);
    });
    await render();
    expect(button(messages["aiHub.cleanupOldIndex"])?.disabled).toBe(true);
    api.mockClear();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(api.mock.calls.map(([url]) => url)).toEqual([historyPath]);
    await click(button(messages["common.cancel"]));
    expect(api).toHaveBeenCalledWith(historyPath + "/active/cancel", "POST");
    await act(async () => resolve({ items: [retainedIndex] }));
    expect(button(messages["aiHub.cleanupOldIndex"])).toBeUndefined();
    await click(button(messages["shell.retry"]));
    expect(
      document.querySelector("[data-slot=embedding]")?.textContent,
    ).toContain(messages["aiHub.fallback.embedding"]);
    expect(
      api.mock.calls.some(([url]) => url === prefix + "/connections"),
    ).toBe(false);
    expect(button(messages["aiHub.cleanupOldIndex"])?.disabled).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("blocks cleanup of previously retained indexes as soon as a new rebuild is queued", async () => {
  const original = api.getMockImplementation()!;
  let queued = false;
  let reject!: (error: Error) => void;
  const pending = new Promise((_, fail) => {
    reject = fail;
  });
  api.mockImplementation(async (url, method, body) => {
    if (url === historyPath)
      return queued ? pending : { items: [retainedIndex] };
    if (url === prefix + "/connections")
      return {
        ...(await original(url)),
        connections: [{ id: "c", enabled: true, name: "Local" }],
        models: [
          {
            id: "m",
            connectionId: "c",
            alias: "M",
            enabled: true,
            capabilities: ["embedding"],
            verifiedCapabilities: ["embedding"],
          },
        ],
      };
    if (url === prefix + "/slots/embedding" && method === "PUT") {
      if (!body.confirmRebuild) throw Error("ai_hub_rebuild_required");
      queued = true;
      return { operationId: "next" };
    }
    return original(url, method, body);
  });
  await render();
  expect(button(messages["aiHub.cleanupOldIndex"])?.disabled).toBe(false);
  await click(
    document.querySelector<HTMLButtonElement>("[data-slot=embedding] button"),
  );
  await click(
    document.querySelector<HTMLInputElement>(
      ".hub-slot-dialog input[type=checkbox]",
    ),
  );
  const submit = () =>
    click(
      document.querySelector<HTMLButtonElement>(
        ".hub-slot-dialog footer .primary",
      ),
    );
  await submit();
  await submit();
  expect(document.body.textContent).toContain(messages["aiHub.rebuildQueued"]);
  expect(button(messages["aiHub.cleanupOldIndex"])).toBeUndefined();
  await act(async () => reject(Error("history unavailable")));
  expect(button(messages["aiHub.cleanupOldIndex"])).toBeUndefined();
});

it("does not restart a rebuild poll after leaving Hub while cancellation is in flight", async () => {
  const original = api.getMockImplementation()!;
  let finish!: () => void;
  const pending = new Promise<void>((done) => {
    finish = done;
  });
  api.mockImplementation(async (url, ...args) => {
    if (url === historyPath)
      return {
        items: [
          { operationId: "active", status: "queued", updatedAt: "2026-01-02" },
        ],
      };
    if (url === historyPath + "/active/cancel") return pending;
    return original(url, ...args);
  });
  await render();
  await click(button(messages["common.cancel"]));
  await click(button(messages["aiHub.skillsTab"]));
  api.mockClear();
  await act(async () => finish());
  expect(api).not.toHaveBeenCalled();
});

it("moves a single summary capability through declaration and probe, then supports explicit inheritance", async () => {
  const conn = {
    id: "gw",
    enabled: true,
    name: "Demo",
    protocol: "openai_compatible",
  };
  const model = {
    id: "one",
    connectionId: "gw",
    enabled: true,
    alias: "One",
    upstreamModel: "one",
    capabilities: ["chat"],
    verifiedCapabilities: ["chat"],
    revision: 6,
  };
  let binding = {
    slot: "search_summary",
    modelId: null as string | null,
    revision: 2,
  };
  api.mockImplementation(async (url, method, body) => {
    if (url === prefix + "/connections")
      return {
        connections: [conn],
        models: [{ ...model }],
        services: [],
        policyContext,
        policy: null,
      };
    if (url === prefix + "/slots") return { slots: [binding] };
    if (url === prefix + "/legacy/preview") return { hasLegacy: false };
    if (url.endsWith("/embedding-rebuilds")) return { items: [] };
    if (url === prefix + "/models/one" && method === "PATCH") {
      model.capabilities = body.capabilities;
      model.revision++;
      return {};
    }
    if (url === prefix + "/models/one/probe" && method === "POST") {
      model.verifiedCapabilities = [...model.verifiedCapabilities, body.slot];
      model.revision++;
      return { ok: true, slot: body.slot, elapsedMs: 38 };
    }
    if (url === prefix + "/slots/search_summary" && method === "PUT") {
      binding = {
        ...binding,
        revision: binding.revision + 1,
        modelId: body.modelId,
      };
      return binding;
    }
    throw Error("unexpected");
  });
  const open = () =>
    click(
      document.querySelector<HTMLButtonElement>(
        "[data-slot=search_summary] button",
      ),
    );
  const radio = (index: number) =>
    click(
      document.querySelectorAll<HTMLInputElement>(
        ".hub-slot-dialog .ant-radio-input, .hub-slot-dialog .ant-radio-wrapper input",
      )[index],
    );
  await render();
  await open();
  await radio(1);
  await click(button(messages["aiHub.addCapability"]));
  expect(api).toHaveBeenCalledWith(prefix + "/models/one", "PATCH", {
    revision: 6,
    capabilities: ["chat", "search_summary"],
  });
  expect(document.querySelector("[data-group=readyGroup]")).toBeNull();
  await click(
    document.querySelector<HTMLButtonElement>(
      "[data-group=pendingGroup] button",
    ),
  );
  expect(api).toHaveBeenCalledWith(prefix + "/models/one/probe", "POST", {
    revision: 7,
    slot: "search_summary",
  });
  expect(
    document.querySelector("[data-group=readyGroup]")?.textContent,
  ).toContain("One");
  expect(
    document.querySelector("[role=dialog] [role=status]")?.textContent,
  ).toContain("38");
  const confirm = () =>
    document.querySelector<HTMLButtonElement>(
      ".hub-slot-dialog footer .primary",
    );
  expect(confirm()?.disabled).toBe(true);
  await click(
    document.querySelector<HTMLInputElement>(
      ".hub-slot-dialog input[type=checkbox]",
    ),
  );
  await click(confirm());
  expect(api).toHaveBeenCalledWith(prefix + "/slots/search_summary", "PUT", {
    revision: 2,
    modelId: "one",
    confirmExternal: true,
  });
  await open();
  await radio(0);
  await click(confirm());
  expect(api).toHaveBeenCalledWith(prefix + "/slots/search_summary", "PUT", {
    revision: 3,
    modelId: null,
    confirmExternal: true,
  });
});

it("shows a sanitized reference error inside the archive dialog", async () => {
  const original = api.getMockImplementation()!;
  api.mockImplementation(async (url, method, body) => {
    if (url === prefix + "/connections")
      return {
        connections: [{ id: "ref", enabled: true, name: "ref" }],
        models: [],
        policyContext,
        policy: null,
        services: [],
      };
    if (method === "DELETE")
      throw {
        payload: {
          message: "ai_hub_reference_exists",
          detail: "secret-upstream-body",
        },
      };
    return original(url, method, body);
  });
  await render();
  await click(button(messages["aiHub.archive"]));
  await click(
    document.querySelector<HTMLButtonElement>(
      ".ai-hub-confirm footer .primary",
    ),
  );
  expect(
    document.querySelector(".ai-hub-confirm [role=alert]")?.textContent,
  ).toBe(messages["aiHub.referenceExists"]);
  expect(document.body.textContent).not.toContain("secret-upstream-body");
});
