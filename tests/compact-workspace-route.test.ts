import { describe, expect, it } from "vitest";
import { builtinNavigation, resolveNavigation } from "../packages/web-plugin-registry/src/index.js";
import {
  compactFlagTransition,
  compactMenuNavigation,
  compactWorkspaceQuery,
  isCompactWorkspaceRoute,
  isCompactWorkspaceSurface,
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
])("shows the compact workspace for %s with query %s", (hash, search) => {
  expect(isCompactWorkspaceRoute(hash, search)).toBe(true);
});

it.each([
  ["#/documents", ""],
  ["#/libraries", ""],
  ["#/documents?from=dsh", ""],
  ["#/documents?layout=compact", ""],
  ["#/documents?from=web&layout=compact", ""],
  ["#/documents?from=dsh&layout=compact?extra", ""],
  ["#/documents?layout=compact", "?from=dsh"],
  ["#/documents?layout=full", `?${compactWorkspaceQuery}`],
  [`#/home?${compactWorkspaceQuery}`, ""],
  [`#/documents/nested?${compactWorkspaceQuery}`, ""],
  [`#/r/not-a-document?${compactWorkspaceQuery}`, ""],
  [`#/r/${documentId}/history?${compactWorkspaceQuery}`, ""],
  [`#/r/${documentId}?from=web&layout=compact`, ""],
  // Document ids are lower-case, as in the app's own resource id patterns.
  [`#/r/${documentId.toUpperCase()}?${compactWorkspaceQuery}`, ""],
  ["#/preferences", `?${compactWorkspaceQuery}`],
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
  ["", false],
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
    [`#/documents?from=web`],
    [`#/libraries?from=dsh&layout=full`],
    [`#/r/${documentId}?layout=full`],
    [`#/m/r/${documentId}?from=web`],
    [`#/documents?layout=full`, `?${compactWorkspaceQuery}`],
    [`#/documents?from=web&layout=compact`, `?${compactWorkspaceQuery}`],
  ])("treats the explicit non-compact marker on %s with query %s as an opt-out", (hash, search = "") => {
    expect(compactFlagTransition(hash, true, search)).toBe("clear");
    expect(compactFlagTransition(hash, false, search)).toBe("keep");
  });
  it.each([
    ["#/u/123"],
    ["#/m/plugins/example"],
    ["#/r/not-a-document"],
    ["#/documents/nested"],
    ["", `?${compactWorkspaceQuery}`],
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
