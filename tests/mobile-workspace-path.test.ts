import { expect, it } from "vitest";
import { mobileWorkspacePath } from "@core/modules/mobile/workspace-path.js";

it.each(["/home", "/r/12345678-1234-4234-8234-123456789abc", "/admin?tab=plugins", "/plugins/example/", "/files?path=%5B%5D"])("opens the workspace path %s", (path) => {
  expect(mobileWorkspacePath(path)).toBe(path);
});

it.each(["", "https://example.test/home", "//example.test/home", "/%2Fexample.test", "/home/../login", "/home\\support", "/home\n", "/home#anything", "/m/auth?ticket=secret", "/auth/complete", "/s/token", "/desktop-connect?state=secret"])("rejects %j as a workspace path", (path) => {
  expect(mobileWorkspacePath(path)).toBeNull();
});
