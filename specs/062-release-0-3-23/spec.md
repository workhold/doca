# Doca 0.3.23 release

**Level**: standard

**Status**: verified

**Created**: 2026-12-16

**Decision**: Publish the completed Doca work together and revalidate the release candidate on the latest GitHub `main` before pushing it.

## Scope

- [Rich-text heading folding and code comments](../057-rich-text-folding-code-comments/spec.md), using the published Slate 0.4.37 package.
- [Web reading on Chromium 109](../058-web-reading-browser-compatibility/spec.md), [public resource tabs](../059-public-resource-tabs/spec.md), [Mermaid sizing](../060-mermaid-preview-sizing/spec.md), and [desktop window loading](../061-desktop-window-loading/spec.md).
- Version 0.3.23 across the host, Compose definitions, desktop bundles, documentation and public releases.

## Acceptance

- **AC-001**: Freeze the published dependencies and build the candidate from the latest `main`. Recheck each change in isolated fixtures before pushing.
- **AC-002**: The tagged source and deployment instructions identify version 0.3.23. The existing pipelines publish the matching GitHub Release and Docker Hub images, including the supported CPU architectures and the desktop installers.

## Design

Use the repository release workflows and the exact published editor versions in the lockfile. Merge the work through a release PR and tag its merge commit. This work is standard because the additional changes affect browser, workspace and desktop behavior within existing interfaces. The linked Slate integration has its own full specification. The separate Chromium reading compatibility decision is recorded in spec 058. Publication follows the existing installation and release paths.

## Tasks

- [x] T001 Bring the completed changes onto the latest `main`, including `@smartdoca/slate@0.4.37`, and recheck the combined behavior. AC-001.
- [x] T002 Align versioned source and documentation and add the release notes. AC-002.
- [x] T003 Publish the GitHub Release and Docker Hub images from the tagged main commit. AC-002.

## Validation

**Result**: passed

- AC-001 used `origin/main` at `93cbab5abf71f7e4725e69a611a74071cdcdaef0` with the release changes. Frozen installation, registry-source checks, type checking, the production Web build, and the desktop frontend build passed. The focused Vitest run passed 156 tests with one Redis case skipped. The macOS Rust library run passed 32 tests. Playwright WebKit rendered 16 simultaneous workspace windows and recovered a new window and a new tab after their entry scripts stalled. The macOS debug app showed loading feedback, recovered the original tab on retry, opened 16 windows and restored them after restarting.
- AC-001 browser checks against isolated test applications verified heading folding and code comments in desktop and touch layouts, including a minute with zero content writes from view actions. The built Web application passed public discovery policy, permissions, sorting, filtering, pagination and collection checks. Chromium 109, current Chrome and a simulated PDF capability gap passed on retry. The initial Chromium 109 run timed out while waiting for the injected deadline; the isolated rerun observed the ten-second deadline and successful retry. Windows 7 and Microsoft Edge devices were outside that verification run.
- AC-001 Mermaid checks passed for the published Slate package, including image actions, scrolling, layout, all ten sample diagrams and persistence. The browser PDF projection passed with the isolated rich-text and Markdown fixtures.
- The initial full Vitest run passed 3,812 tests and skipped 11. Eight PDF tests reported that the system Python could not run the renderer. All ten tests in that file passed when rerun with the isolated WeasyPrint environment.
- The mobile type check and DSH integration checks passed. The locally staged Compose and deployment archives matched their SHA-256 checksums. The SDD and documentation checks passed.
- AC-001 the exact tagged commit passed 75 focused tests for request cancellation, public discovery, editor upgrades, desktop tabs and one-shot message ports.
- AC-002 tag `v0.3.23` resolves to `8f41a16555260990191ce2ab76d0927f8c6a3a8c`. The tag workflow built Web and deployment files, packed the plugin SDK and passed the Debian 12 smoke tests for both Linux native archives. [GitHub Release](https://github.com/workhold/doca/releases/tag/v0.3.23) · [Release workflow](https://github.com/workhold/doca/actions/runs/49596630738)
- AC-002 Docker Hub served the same index for `smartdoca/doca:0.3.23` and `smartdoca/doca:latest` when checked. The index digest was `sha256:b42bf7d7e39401ddb9d6bf0cf2ba10c99da5006f4517df0210c642d877bd0716`. The Linux AMD64 and ARM64 manifests and configs matched the images verified on the native runners. [Container workflow](https://github.com/workhold/doca/actions/runs/49596632643) · [Docker Hub](https://hub.docker.com/r/smartdoca/doca/tags?name=0.3.23)
- AC-002 Windows NSIS and MSI came from the successful Windows job. The hosted macOS job was cancelled after it could not acquire a runner. The universal DMG was built from the same tag on macOS, mounted and checked for version 0.3.23 and both x86_64 and arm64. All 18 Release assets were verified, including eight SHA-256 sidecars matched to GitHub's asset digests. [Desktop workflow](https://github.com/workhold/doca/actions/runs/49596630889)

## References

[Release notes](../../docs/releases/0.3.23.md) · [Doca workflow](../../docs/sdd.md) · [Module index](../../docs/sdd-module-index.md)
