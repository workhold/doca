// @vitest-environment jsdom
// @ts-expect-error jsdom is a runtime-only fixture dependency in this workspace.
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FilesExplorer } from "@web/features/files/files.js";
import type { FileFolder, FilePage } from "@web/shared/api.js";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@web/shared/api.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("@web/shared/api.js")>(),
  api,
}));
vi.mock("@web/shared/i18n.js", async () => {
  const { createTranslator } = await import("@doca/i18n");
  const t = createTranslator("en");
  return { useI18n: () => ({ t, locale: "en" }) };
});
vi.mock("@web/features/ai/ai-context.js", () => ({ useAI: () => null }));
vi.mock("@web/plugins/extensions.js", () => ({ PluginSlot: () => null }));
vi.mock("@web/features/creation-resources/pickers.js", () => ({ MaterialPicker: () => null }));

function folder(id: string, name: string): FileFolder {
  return { id, name, parent_id: null, type: "folder", virtual: false, locked: false, version: 1 };
}

function filePage(id: string, ...folders: FileFolder[]): FilePage {
  return { parent: { type: id === "root" ? "system" : "folder", id }, folders, files: [] };
}

const reports = folder("reports", "Reports");
const notes = folder("notes", "Notes");
const archive = folder("archive", "Archive");
let pages: Map<string, FilePage | Promise<FilePage>>;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let storageWindow: JSDOM["window"];

function holdFolder(id: string) {
  let resolve!: (page: FilePage) => void;
  let reject!: (error: Error) => void;
  pages.set(id, new Promise<FilePage>((done, fail) => { resolve = done; reject = fail; }));
  return { resolve, reject };
}

function entry(id: string) {
  return host.querySelector<HTMLButtonElement>(`.file-entry[data-id="${id}"]`);
}

function status() {
  return host.querySelector('[role="status"]');
}

async function render(view: "columns" | "list" | "grid") {
  localStorage.setItem("doca.files.view", view);
  await act(() => root.render(createElement(FilesExplorer)));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  storageWindow = new JSDOM("", { url: "https://doca.test" }).window;
  vi.stubGlobal("localStorage", storageWindow.localStorage);
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  window.history.replaceState(null, "", "#/files");
  pages = new Map([["root", filePage("root", reports, notes)]]);
  api.mockImplementation(async (path: string) => {
    if (path.startsWith("/me/page-state")) return { item: null };
    const url = new URL(path, location.origin);
    const page = pages.get(url.searchParams.get("parentId") ?? "");
    if (url.pathname === "/files" && page) return page;
    throw new Error(`Unexpected request ${path}`);
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  storageWindow.close();
  api.mockReset();
  vi.unstubAllGlobals();
});

it.each(["columns", "list", "grid"] as const)("shows the loading state when opening a folder in %s view", async (view) => {
  const pending = holdFolder(reports.id);
  await render(view);
  await act(() => {
    const row = entry(reports.id)!;
    if (view === "columns") row.click();
    else row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });

  expect(status()?.textContent).toBe("Loading folder…");
  expect(host.querySelector(".files-empty, .files-column-empty")).toBeNull();
  if (view === "columns") {
    expect(status()?.closest(".files-column")?.querySelector(".files-column-title")?.textContent).toBe(reports.name);
    expect(entry(notes.id)).not.toBeNull();
    expect(api.mock.calls.filter(([path]) => path === "/files?parentType=system&parentId=root")).toHaveLength(1);
  }

  await act(() => pending.resolve(filePage(reports.id, archive)));
  expect(status()).toBeNull();
  expect(entry(archive.id)).not.toBeNull();
});

it("keeps the new folder's loading state when an earlier response arrives", async () => {
  const earlier = holdFolder(reports.id);
  const current = holdFolder(notes.id);
  await render("columns");
  await act(() => entry(reports.id)!.click());
  await act(() => entry(notes.id)!.click());
  await act(() => earlier.resolve(filePage(reports.id, archive)));

  expect(status()?.closest(".files-column")?.querySelector(".files-column-title")?.textContent).toBe(notes.name);
  expect(entry(archive.id)).toBeNull();
  await act(() => current.resolve(filePage(notes.id)));
  expect(status()).toBeNull();
  expect(host.querySelector(".files-column-empty")?.textContent).toBe("This folder is empty");
});

it("shows errors and retries while keeping already loaded rows during refresh", async () => {
  const pending = holdFolder(reports.id);
  await render("columns");
  await act(() => entry(reports.id)!.click());
  await act(() => pending.reject(Object.assign(new Error("Temporary failure"), { status: 503 })));

  expect(status()).toBeNull();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Temporary failure");
  expect(host.querySelector(".files-column-empty")).toBeNull();

  const retry = holdFolder(reports.id);
  const refresh = host.querySelector<HTMLButtonElement>(".files-refresh")!;
  await act(() => refresh.click());
  expect(status()?.textContent).toBe("Loading folder…");
  await act(() => retry.resolve(filePage(reports.id, archive)));
  expect(entry(archive.id)).not.toBeNull();

  const update = holdFolder(reports.id);
  await act(() => refresh.click());
  expect(status()).toBeNull();
  expect(entry(archive.id)).not.toBeNull();
  await act(() => update.resolve(filePage(reports.id)));
  expect(entry(archive.id)).toBeNull();
  expect(host.querySelector(".files-column-empty")).not.toBeNull();
});

it("returns to the parent if the folder no longer exists", async () => {
  const pending = holdFolder(reports.id);
  await render("columns");
  await act(() => entry(reports.id)!.click());
  pages.set("root", filePage("root", notes));
  await act(() => pending.reject(Object.assign(new Error("Folder not found"), { status: 404 })));

  expect(status()).toBeNull();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelectorAll(".files-column")).toHaveLength(1);
  expect(entry(reports.id)).toBeNull();
  expect(entry(notes.id)).not.toBeNull();
});
