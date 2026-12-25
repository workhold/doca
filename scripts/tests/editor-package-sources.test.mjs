import assert from "node:assert/strict";
import test from "node:test";
import { assertRegistryEditorSources } from "../verify-editor-package-sources.mjs";

const manifest = {
  dependencies: Object.fromEntries(
    ["canvas", "markdown", "sheet", "slate", "slides"].map((name) => [
      "@smartdoca/" + name,
      "1.2.3",
    ]),
  ),
};

test("release verification rejects local editor archives even with exact manifest pins", () => {
  const workspace = [
    "minimumReleaseAgeExclude:",
    "  - '@smartdoca/slate@1.2.3'",
    "overrides:",
    "  yjs: 13.6.32",
    "patchedDependencies:",
    "  unrelated: patches/unrelated.patch",
    "",
  ].join("\n");
  assert.deepEqual(assertRegistryEditorSources(manifest, workspace), manifest.dependencies);
  for (const name of Object.keys(manifest.dependencies)) {
    for (const selector of [name, name + "@1.2.3"]) {
      const local = workspace.replace(
        "overrides:",
        `overrides:\n  # Begin local editor archives\n  '${selector}': 'file:artifacts/local.tgz'`,
      );
      assert.throws(() => assertRegistryEditorSources(manifest, local), /workspace override/);
    }
  }
});
