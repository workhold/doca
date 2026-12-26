import type { NavigationSlot, ResolvedNavigation } from "@smartdoca/web-plugin-registry";

export const compactWorkspaceQuery = "layout=compact";

/** Session-storage key of the per-tab choice that keeps a tab compact, or ordinary, after a URL marker named it. */
export const compactWorkspaceFlag = "doca.dsh-compact";

/** What a tab chose with a URL marker; a tab without a choice follows its viewport. */
export type CompactTabChoice = "compact" | "regular";

// Phone-sized in either orientation; a desktop window narrowed is covered by the first clause only.
const compactViewportQuery = "(max-width: 480px), (pointer: coarse) and (max-width: 960px) and (max-height: 480px)";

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

/** The display a hash names, falling back to the address search when the hash says nothing about it — the same display the marker reads. */
function displayParams(hash: string, search: string): URLSearchParams {
  const { params } = splitHash(hash);
  return params.has("layout") ? params : new URLSearchParams(search);
}

/** The URL marker on any authenticated workspace route. The display is named by the pair
 * of source and layout: the layout value decides, and the source travels with it so the
 * site can present sources differently later. location.search applies only when the hash
 * names no layout. */
export function isCompactWorkspaceRoute(hash: string, search: string): boolean {
  const { path } = splitHash(hash);
  if (!isCompactWorkspaceWorkspaceRoute(hash) && !documentRoute.test(path)) return false;
  return displayParams(hash, search).get("layout") === "compact";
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
  // Before the first navigation there is no hash; the app opens the home route.
  const { path } = splitHash(hash || "#/home");
  if (isCompactWorkspaceExcludedRoute(hash)) return false;
  // Resource pages keep the strict UUID shape; the remaining authenticated routes
  // are dispatched by the workspace or an installed web plugin.
  if (path.startsWith("#/documents/") || path.startsWith("#/libraries/")) return false;
  if (path.startsWith("#/r/") || path.startsWith("#/m/r/")) return documentRoute.test(path);
  return true;
}

export type CompactFlagTransition = "set" | "clear" | "keep";

function namesOrdinaryDisplay(params: URLSearchParams): boolean {
  const layout = params.get("layout");
  return layout !== null && layout !== "compact";
}

/**
 * A layout value opts a tab into compact or ordinary browsing; `from` only records the
 * source. The preference survives ordinary authenticated workspace navigation; only an
 * explicit ordinary display marker or an auth/public/isolated route ends it.
 */
export function compactFlagTransition(hash: string, present: boolean, search = ""): CompactFlagTransition {
  const { path } = splitHash(hash);
  // The workspace routes and the mobile editor route both keep the tab's choice.
  if (isCompactWorkspaceWorkspaceRoute(hash) || documentRoute.test(path)) {
    if (isCompactWorkspaceRoute(hash, search)) return present ? "keep" : "set";
    return namesOrdinaryDisplay(displayParams(hash, search)) && present ? "clear" : "keep";
  }
  if (isCompactWorkspaceTransientRoute(hash)) return "keep";
  return present ? "clear" : "keep";
}

/** A workspace route whose layout value names the ordinary display: the explicit way out of compact browsing. */
export function isRegularDisplayRoute(hash: string, search = ""): boolean {
  const { path } = splitHash(hash);
  return (isCompactWorkspaceWorkspaceRoute(hash) || documentRoute.test(path)) && namesOrdinaryDisplay(displayParams(hash, search));
}

/** Whether a tab browses compact: its own choice, else the default of its viewport. */
export function isCompactTab(choice: CompactTabChoice | undefined, compactViewport: boolean): boolean {
  return choice === "compact" || (choice === undefined && compactViewport);
}

export function readCompactTabChoice(): CompactTabChoice | undefined {
  try {
    const stored = sessionStorage.getItem(compactWorkspaceFlag);
    return stored === "1" ? "compact" : stored === "0" ? "regular" : undefined;
  } catch { return undefined; }
}

export function writeCompactTabChoice(choice: CompactTabChoice | undefined) {
  try {
    if (choice) sessionStorage.setItem(compactWorkspaceFlag, choice === "compact" ? "1" : "0");
    else sessionStorage.removeItem(compactWorkspaceFlag);
  } catch {}
}

export function isCompactViewport(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(compactViewportQuery).matches;
}

/** Calls back when the viewport's default layout changes. */
export function subscribeCompactViewport(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(compactViewportQuery);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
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

// Compactness is a display choice. Only a link from DSH identifies a DSH tab.
// Internal links and the sign-in round trip can drop the source marker.
export function nextDshSource(hash: string, search: string, previous: boolean) {
  const { path } = splitHash(hash);
  if (isCompactWorkspaceTransientRoute(hash)) return previous;
  if (!isCompactWorkspaceWorkspaceRoute(hash) || isRegularDisplayRoute(hash, search)) return false;
  const params = displayParams(hash, search);
  if (params.has("from")) return params.get("from") === "dsh" && params.get("layout") === "compact";
  return previous;
}

/** DSH opens the current document URL in a new pane with separate sessionStorage. */
export function dshDocumentHash(hash: string, dsh: boolean) {
  if (!dsh) return hash;
  const { path, params } = splitHash(hash);
  if (!path.startsWith("#/r/") || !documentRoute.test(path)) return hash;
  if (params.has("from") && params.get("from") !== "dsh") return hash;
  if (params.has("layout") && params.get("layout") !== "compact") return hash;
  if (params.has("from") && params.has("layout")) return hash;
  if (!params.has("from")) params.set("from", "dsh");
  if (!params.has("layout")) params.set("layout", "compact");
  return path + "?" + params;
}

const sourceKey = "doca.source.dsh";

export function readDshSource() {
  try { return sessionStorage.getItem(sourceKey) === "1"; }
  catch { return false; }
}

export function rememberDshSource(active: boolean) {
  try {
    if (active) sessionStorage.setItem(sourceKey, "1");
    else sessionStorage.removeItem(sourceKey);
  } catch { /* React state is sufficient for navigation within the page. */ }
}
