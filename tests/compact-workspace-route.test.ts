import { expect, it } from "vitest";
import { compactWorkspaceQuery, isCompactWorkspaceRoute } from "@web/app/compact-workspace-route.js";

it.each([
  [`#/documents?${compactWorkspaceQuery}`, ""],
  [`#/libraries?${compactWorkspaceQuery}`, ""],
  ["#/documents", `?${compactWorkspaceQuery}`],
  ["#/documents?other=value", `?${compactWorkspaceQuery}`],
  [`#/documents?${compactWorkspaceQuery}`, "?from=web&layout=full"],
])("shows the compact dashboard for %s with query %s", (hash, search) => {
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
  [`#/r/12345678-1234-4234-8234-123456789abc?${compactWorkspaceQuery}`, ""],
  ["#/preferences", `?${compactWorkspaceQuery}`],
])("keeps the normal layout for %s with query %s", (hash, search) => {
  expect(isCompactWorkspaceRoute(hash, search)).toBe(false);
});
