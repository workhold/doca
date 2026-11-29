import { afterEach, describe, expect, it, vi } from "vitest";
import { builtinNavigation, resolveNavigation } from "../packages/web-plugin-registry/src/index.js";
import {
  compactFlagTransition,
  compactMenuNavigation,
  compactWorkspaceFlag,
  compactWorkspaceQuery,
  isCompactTab,
  isCompactViewport,
  isCompactWorkspaceRoute,
  isCompactWorkspaceSurface,
  isRegularDisplayRoute,
  readCompactTabChoice,
  subscribeCompactViewport,
  writeCompactTabChoice,
} from "@web/app/compact-workspace-route.js";

const documentId = "12345678-1234-4234-8234-123456789abc";

it.each([
  [`#/documents?${compactWorkspaceQuery}`, ""],
  [`#/libraries?${compactWorkspaceQuery}`, ""],
  [`#/r/${documentId}?${compactWorkspaceQuery}`, ""],
  [`#/m/r/${documentId}?comment=thread-1&${compactWorkspaceQuery}`, ""],
  [`#/r/${documentId}`, `?${compactWorkspaceQuery}`],
  ["#/documents", `?${compactWorkspaceQuery}`],
  ["#/documents?other=value", `?${compactWorkspaceQuery}`],
  [`#/documents?${compactWorkspaceQuery}`, "?from=web&layout=full"],
  // The layout alone names the display; `from` only records the source. Every
  // workspace route honours it, not only the lists and documents.
  ["#/documents?layout=compact", ""],
  [`#/r/${documentId}?layout=compact`, ""],
  ["#/documents?from=app&layout=compact", ""],
  ["#/documents?from=web&layout=compact", ""],
  ["#/documents?layout=compact", "?from=dsh"],
  ["#/home?layout=compact", ""],
  ["#/knowledge-books?layout=compact", ""],
])("shows the compact workspace for %s with query %s", (hash, search) => {
  expect(isCompactWorkspaceRoute(hash, search)).toBe(true);
});

it.each([
  ["#/documents", ""],
  ["#/libraries", ""],
  // A source alone names no display.
  ["#/documents?from=dsh", ""],
  ["#/documents?from=web", ""],
  ["#/documents?from=dsh&layout=compact?extra", ""],
  ["#/documents?layout=full", `?${compactWorkspaceQuery}`],
  [`#/documents/nested?${compactWorkspaceQuery}`, ""],
  [`#/r/not-a-document?${compactWorkspaceQuery}`, ""],
  [`#/r/${documentId}/history?${compactWorkspaceQuery}`, ""],
  // Document ids are lower-case, as in the app's own resource id patterns.
  [`#/r/${documentId.toUpperCase()}?${compactWorkspaceQuery}`, ""],
  ["#/preferences?layout=full", ""],
])("keeps the normal layout for %s with query %s", (hash, search) => {
  expect(isCompactWorkspaceRoute(hash, search)).toBe(false);
});

it.each([
  ["#/documents", true],
  [`#/documents?${compactWorkspaceQuery}`, true],
  ["#/libraries", true],
  ["#/home", true],
  ["#/files", true],
  ["#/groups", true],
  ["#/tickets", true],
  ["#/account", true],
  [`#/r/${documentId}?comment=thread-1`, true],
  [`#/m/r/${documentId}`, false],
  ["#/auth/complete", false],
  [`#/r/${documentId}/history`, false],
  // Before the first navigation there is no hash; the app opens the home route.
  ["", true],
])("decides whether %s renders inside the compact workspace shell", (hash, expected) => {
  expect(isCompactWorkspaceSurface(hash)).toBe(expected);
});

describe("compact flag transition", () => {
  it.each([
    [`#/documents?${compactWorkspaceQuery}`, ""],
    [`#/libraries?${compactWorkspaceQuery}`, ""],
    [`#/r/${documentId}?${compactWorkspaceQuery}`, ""],
    [`#/m/r/${documentId}?${compactWorkspaceQuery}`, ""],
    ["#/documents", `?${compactWorkspaceQuery}`],
  ])("sets the flag on the marker route %s with query %s", (hash, search) => {
    expect(compactFlagTransition(hash, false, search)).toBe("set");
    expect(compactFlagTransition(hash, true, search)).toBe("keep");
  });

  it.each([
    ["#/documents"],
    ["#/libraries"],
    [`#/documents?other=value`],
    // A source alone names no display, so it neither opts out nor opts in.
    [`#/documents?from=web`],
    [`#/r/${documentId}`],
    [`#/r/${documentId}?comment=thread-1`],
    [`#/m/r/${documentId}`],
    ["#/auth/complete"],
    ["#/auth/error"],
  ])("keeps a present flag on %s, so a reload of a document URL stays compact", (hash) => {

    expect(compactFlagTransition(hash, true)).toBe("keep");
    expect(compactFlagTransition(hash, false)).toBe("keep");
  });

  it.each([
    // A compact tab retains its browsing preference on authenticated workspace pages.
    ["#/home"],
    ["#/trash"],
    ["#/files"],
    ["#/knowledge-books"],
    ["#/tickets"],
    ["#/admin"],
    ["#/account"],
    ["#/preferences"],
    // The hash the app opens on before its first navigation names the home route.
    [""],
  ])("keeps a present flag on workspace route %s", (hash) => {
    expect(compactFlagTransition(hash, true)).toBe("keep");
    expect(compactFlagTransition(hash, false)).toBe("keep");
  });

  it.each([
    ["#/auth/complete"],
    ["#/auth/error"],
    ["#/browser-connect?token=abc"],
    ["#/desktop-connect?ticket=abc"],
    ["#/offline"],
    ["#/s/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ"],
  ])("keeps a present flag on transient route %s", (hash) => {
    expect(compactFlagTransition(hash, true)).toBe("keep");
    expect(compactFlagTransition(hash, false)).toBe("keep");
  });

  it.each([
    [`#/documents?layout=full`],
    [`#/libraries?from=dsh&layout=full`],
    [`#/r/${documentId}?layout=full`],
    [`#/m/r/${documentId}?layout=normal`],
    [`#/knowledge-books?layout=normal`],
    [`#/documents?layout=full`, `?${compactWorkspaceQuery}`],
    // The display may be named in the address search when the hash names no layout.
    ["#/documents", "?layout=full"],
    [`#/r/${documentId}`, "?layout=normal"],
  ])("treats the explicit non-compact marker on %s with query %s as an opt-out", (hash, search = "") => {
    expect(compactFlagTransition(hash, true, search)).toBe("clear");
    expect(compactFlagTransition(hash, false, search)).toBe("keep");
  });
  it.each([
    ["#/u/123"],
    ["#/m/plugins/example"],
    ["#/r/not-a-document"],
    ["#/documents/nested"],
  ])("clears a present flag on excluded route %s with query %s", (hash, search = "") => {
    expect(compactFlagTransition(hash, true, search)).toBe("clear");
    expect(compactFlagTransition(hash, false, search)).toBe("keep");
  });
});

it("lists the header's destinations as labelled rows without repeating the compact header's own entries", () => {
  const layout = resolveNavigation(
    [
      ...builtinNavigation,
      ...Array.from({ length: 7 }, (_, i) => ({
        id: `doca.overflow${i}`,
        title: { en: `Overflow ${i}`, zh: `Overflow ${i}` },
        icon: "home",
        webPath: `/overflow-${i}`,
        allowedSlots: ["web.left" as const, "web.top" as const, "web.topRight" as const],
        defaults: ["web.topRight" as const],
        order: i,
      })),
      {
        id: "example.store",
        pluginId: "example",
        title: { en: "Store", zh: "Store" },
        icon: "home",
        webPath: "/plugins/store",
        allowedSlots: ["web.left" as const, "web.more" as const],
        defaults: [],
        order: 50,
      },
      {
        id: "example.settings",
        pluginId: "example",
        title: { en: "Settings", zh: "Settings" },
        icon: "home",
        webPath: "/plugins/settings",
        allowedSlots: ["web.left" as const, "web.leftMore" as const],
        defaults: ["web.left" as const],
        order: 60,
      },
    ],
    {
      schemaVersion: 1,
      layout: {
        placements: [
          { entryId: "doca.search", slot: "web.left", order: 1 },
          { entryId: "doca.notifications", slot: "web.left", order: 2 },
          { entryId: "doca.home", slot: "web.topRight", order: 3 },
          { entryId: "doca.home", slot: "web.left", order: 4 },
          { entryId: "doca.ai", slot: "web.top", order: 5 },
          { entryId: "example.settings", slot: "web.leftMore", order: 6 },
        ],
      },
    },
    { id: "user", admin: false },
  );
  // The six top-right placements push the remaining header entries into web.more; the
  // plugin page without a placement lands there as well.
  expect(layout.layout.placements.filter((p) => p.slot === "web.more").map((p) => p.entryId)).toEqual([
    "doca.overflow5",
    "doca.overflow6",
    "doca.tickets",
    "example.store",
  ]);
  const { pages, tools } = compactMenuNavigation(layout);
  const listed = (section: ReturnType<typeof compactMenuNavigation>["pages"]) =>
    section.layout.placements.map((p) => p.entryId);
  // A destination placed in both groups is listed once, with the pages: Home (left and
  // top right) and the AI assistant (left and top).
  expect(listed(pages)).toEqual([
    "doca.notifications",
    "doca.home",
    "doca.ai",
    "example.settings",
    "doca.knowledge-books",
    "doca.files",
    "doca.shared-files",
    "doca.groups",
    "doca.discover",
    "doca.trash",
  ]);
  expect(listed(tools)).toEqual([
    "doca.overflow0",
    "doca.overflow1",
    "doca.overflow2",
    "doca.overflow3",
    "doca.overflow4",
    "doca.overflow5",
    "doca.overflow6",
    "doca.tickets",
    "example.store",
  ]);
  for (const placement of [...pages.layout.placements, ...tools.layout.placements]) {
    expect(placement.slot).toBe("web.left");
    expect(placement.display).toBe("both");
  }
  expect(pages.entries).toBe(layout.entries);
});

describe("the tab's layout choice", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("names the routes whose marker leaves compact browsing", () => {
    for (const [named, search = ""] of [
      [`#/documents?layout=full`],
      [`#/documents?from=web&layout=normal`],
      [`#/libraries?from=dsh&layout=normal`],
      [`#/r/${documentId}?layout=full`],
      [`#/m/r/${documentId}?layout=normal`],
      // The display may be named in the address search when the hash names no layout.
      ["#/documents", "?layout=full"],
      [`#/r/${documentId}`, "?layout=normal"],
      [`#/knowledge-books?layout=normal`],
      [`#/home?layout=full`],
    ] as Array<[string, string?]>) {
      expect(isRegularDisplayRoute(named, search)).toBe(true);
      expect(compactFlagTransition(named, true, search)).toBe("clear");
    }
    for (const [named, search = ""] of [
      [`#/documents?${compactWorkspaceQuery}`],
      ["#/documents"],
      [`#/documents?other=value`],
      // A source alone names no display.
      [`#/documents?from=web`],
      [`#/r/${documentId}?comment=thread-1`],
      ["#/u/123?layout=normal"],
      // The search applies only where the hash names no layout.
      [`#/documents?layout=compact`, `?${compactWorkspaceQuery}`],
    ] as Array<[string, string?]>)
      expect(isRegularDisplayRoute(named, search)).toBe(false);
  });

  it("lets a choice win over the viewport and a wide viewport stay ordinary", () => {
    expect(isCompactTab("compact", false)).toBe(true);
    expect(isCompactTab("compact", true)).toBe(true);
    expect(isCompactTab("regular", true)).toBe(false);
    expect(isCompactTab("regular", false)).toBe(false);
    expect(isCompactTab(undefined, true)).toBe(true);
    expect(isCompactTab(undefined, false)).toBe(false);
  });

  it("stores compact and ordinary in the per-tab key and reads the choice back", () => {
    const values = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
    expect(readCompactTabChoice()).toBeUndefined();
    writeCompactTabChoice("compact");
    expect([...values]).toEqual([[compactWorkspaceFlag, "1"]]);
    expect(readCompactTabChoice()).toBe("compact");
    writeCompactTabChoice("regular");
    expect([...values]).toEqual([[compactWorkspaceFlag, "0"]]);
    expect(readCompactTabChoice()).toBe("regular");
    writeCompactTabChoice(undefined);
    expect(values.size).toBe(0);
    expect(readCompactTabChoice()).toBeUndefined();
    // A tab of an earlier build holds no stored value it could misread.
    sessionStorage.setItem(compactWorkspaceFlag, "yes");
    expect(readCompactTabChoice()).toBeUndefined();
  });

  it("asks the viewport with a query that covers phones in both orientations", () => {
    const queries: string[] = [];
    vi.stubGlobal("window", { matchMedia: (query: string) => (queries.push(query), { matches: false }) });
    expect(isCompactViewport()).toBe(false);
    expect(queries).toEqual([
      "(max-width: 480px), (pointer: coarse) and (max-width: 960px) and (max-height: 480px)",
    ]);
  });

  it("is ordinary where no viewport can be asked", () => {
    expect(isCompactViewport()).toBe(false);
    expect(() => subscribeCompactViewport(() => {})).not.toThrow();
  });

  it("follows the viewport's changes while subscribed", () => {
    let listener: (() => void) | undefined;
    vi.stubGlobal("window", {
      matchMedia: () => ({
        addEventListener: (_: "change", onChange: () => void) => (listener = onChange),
        removeEventListener: () => (listener = undefined),
      }),
    });
    let changes = 0;
    const stop = subscribeCompactViewport(() => changes++);
    listener?.();
    listener?.();
    expect(changes).toBe(2);
    stop();
    expect(listener).toBeUndefined();
  });
});
