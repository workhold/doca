import type { NavigationSlot, ResolvedNavigation } from "@smartdoca/web-plugin-registry";

export const compactWorkspaceQuery = "from=dsh&layout=compact";

/** Session-storage key of the per-tab flag that keeps a tab compact after its first compact route. */
export const compactWorkspaceFlag = "doca.dsh-compact";

/** Entries the compact header offers itself, so the more menu does not repeat them. */
const compactHeaderEntries = new Set(["doca.documents", "doca.libraries", "doca.search"]);

// Lower-case like the app's own resource id patterns.
const documentRoute = /^#\/(?:m\/)?r\/[a-f0-9-]{36}$/;
// Pages a user steps into from a document and comes back from: the flag waits for them.
const flagKeepingRoutes = new Set([
  "#/auth/complete",
  "#/auth/error",
  "#/account",
  "#/preferences",
  "#/mcp",
  "#/admin",
  "#/browser-assistant",
  "#/browser-connect",
  "#/desktop-connect",
  "#/offline",
]);
// The same for everything below these: a share being accepted, an admin plugin page.
const flagKeepingPrefixes = ["#/admin/", "#/s/"];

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

/** Routes that render inside the compact workspace shell: the two lists and document pages. */
export function isCompactWorkspaceSurface(hash: string): boolean {
  const { path } = splitHash(hash);
  return isCompactWorkspaceListRoute(path) || documentRoute.test(path);
}

export type CompactFlagTransition = "set" | "clear" | "keep";

/**
 * What a navigation does to the tab's compact flag. Decided by the hash path rather than
 * the rendered scope, which boots as home for a document URL: the marker sets the flag,
 * list routes, document routes and the settings and sign-in pages a user steps into
 * from them keep it, every other route clears it, and a list or document route whose
 * own params name another layout or source is an explicit opt-out that clears it too.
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
  if (flagKeepingRoutes.has(path) || flagKeepingPrefixes.some((prefix) => path.startsWith(prefix))) return "keep";
  return present ? "clear" : "keep";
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
