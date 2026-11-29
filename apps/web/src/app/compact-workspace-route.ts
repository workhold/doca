import type { NavigationSlot, ResolvedNavigation } from "@smartdoca/web-plugin-registry";

export const compactWorkspaceQuery = "from=dsh&layout=compact";

/** Session-storage key of the per-tab flag that keeps a tab compact after its first compact route. */
export const compactWorkspaceFlag = "doca.dsh-compact";

/** Entries the compact header offers itself, so the more menu does not repeat them. */
const compactHeaderEntries = new Set(["doca.documents", "doca.libraries", "doca.search"]);

// Lower-case like the app's own resource id patterns.
const documentRoute = /^#\/(?:m\/)?r\/[a-f0-9-]{36}$/;
const standaloneRoute = /^#\/(?:auth|m|s|u|browser-connect|desktop-connect|offline)(?:\/|$)/;

function splitHash(hash: string) {
  const queryStart = hash.indexOf("?");
  return {
    path: queryStart === -1 ? hash : hash.slice(0, queryStart),
    params: new URLSearchParams(queryStart === -1 ? "" : hash.slice(queryStart + 1)),
  };
}

export function isCompactWorkspaceListRoute(path: string): boolean {
  return path === "#/documents" || path === "#/libraries";
}

/** The URL marker on a list route or a document route. Hash params name the display; location.search applies only when they say nothing about it. */
export function isCompactWorkspaceRoute(hash: string, search: string): boolean {
  const { path, params } = splitHash(hash);
  if (!isCompactWorkspaceListRoute(path) && !documentRoute.test(path)) return false;
  const display = params.has("from") || params.has("layout") ? params : new URLSearchParams(search);
  return display.get("from") === "dsh" && display.get("layout") === "compact";
}

/** Routes that render inside the compact workspace shell. */
export function isCompactWorkspaceSurface(hash: string): boolean {
  return isCompactWorkspaceWorkspaceRoute(hash);
}

/** Routes that are intentionally outside the authenticated workspace shell. */
export function isCompactWorkspaceExcludedRoute(hash: string): boolean {
  const { path } = splitHash(hash);
  return standaloneRoute.test(path);
}

/** Temporary flows entered from a compact tab and expected to return to it. */
export function isCompactWorkspaceTransientRoute(hash: string): boolean {
  const { path } = splitHash(hash);
  return path === "#/auth/complete"
    || path === "#/auth/error"
    || path === "#/browser-connect"
    || path === "#/desktop-connect"
    || path === "#/offline"
    || path.startsWith("#/s/");
}

/** A compact tab retains its browsing preference on every authenticated workspace route. */
export function isCompactWorkspaceWorkspaceRoute(hash: string): boolean {
  const { path } = splitHash(hash);
  if (!path || isCompactWorkspaceExcludedRoute(hash)) return false;
  // Resource pages keep the strict UUID shape; the remaining authenticated routes
  // are dispatched by the workspace or an installed web plugin.
  if (path.startsWith("#/documents/") || path.startsWith("#/libraries/")) return false;
  if (path.startsWith("#/r/") || path.startsWith("#/m/r/")) return documentRoute.test(path);
  return true;
}

export type CompactFlagTransition = "set" | "clear" | "keep";

/**
 * A DSH marker opts a tab into compact browsing. The preference survives ordinary
 * authenticated workspace navigation; only an explicit noncompact display marker or
 * an auth/public/isolated route ends it.
 */
export function compactFlagTransition(hash: string, present: boolean, search = ""): CompactFlagTransition {
  const { path, params } = splitHash(hash);
  if (isCompactWorkspaceRoute(hash, search)) return present ? "keep" : "set";
  if (isCompactWorkspaceListRoute(path) || documentRoute.test(path)) {
    const layout = params.get("layout");
    const from = params.get("from");
    if ((layout !== null && layout !== "compact") || (from !== null && from !== "dsh"))
      return present ? "clear" : "keep";
    return "keep";
  }
  if (isCompactWorkspaceTransientRoute(hash)) return "keep";
  if (!isCompactWorkspaceWorkspaceRoute(hash)) return present ? "clear" : "keep";
  return "keep";
}

export function readCompactWorkspaceFlag(): boolean {
  try { return sessionStorage.getItem(compactWorkspaceFlag) === "1"; } catch { return false; }
}

export function writeCompactWorkspaceFlag(present: boolean) {
  try {
    if (present) sessionStorage.setItem(compactWorkspaceFlag, "1");
    else sessionStorage.removeItem(compactWorkspaceFlag);
  } catch {}
}

/**
 * The two sections of the compact more menu: the site's pages (the sidebar and top
 * navigation slots) and the header's own destinations (the top-right and More slots).
 * NavigationArea decides icon-only display from the slot name, so every entry is
 * presented under the list slot as a labelled row; an entry repeated across slots is
 * listed once per section, and a destination that appears in both sections is offered
 * with the pages only.
 */
export function compactMenuNavigation(layout: ResolvedNavigation) {
  const rows = (slots: readonly NavigationSlot[]) => ({
    ...layout,
    layout: {
      ...layout.layout,
      placements: layout.layout.placements
        .filter((placement) => slots.includes(placement.slot) && !compactHeaderEntries.has(placement.entryId))
        .filter((placement, index, all) => all.findIndex((other) => other.entryId === placement.entryId) === index)
        .map((placement) => ({ ...placement, slot: "web.left" as const, display: "both" as const })),
    },
  });
  const pages = rows(["web.left", "web.leftMore", "web.top", "web.right"]);
  const listed = new Set(pages.layout.placements.map((placement) => placement.entryId));
  // A destination the site placed in both groups is offered once, with the pages.
  const tools = rows(["web.topRight", "web.more"]);
  tools.layout.placements = tools.layout.placements.filter((placement) => !listed.has(placement.entryId));
  return { pages, tools };
}
