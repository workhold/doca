# Doca 0.3.24 release

**Level**: standard

**Status**: verified

**Created**: 2026-12-17

**Decision**: Publish one Slate 0.4.38 archive with the approved heading work and the Mermaid interaction fixes, then publish the integrated Doca 0.3.24 source, release assets and container image.

## Scope

Consolidate [shared heading folds](../065-shared-heading-folds/spec.md), [formatted headings and workspace actions](../064-workspace-document-actions/spec.md), and [Markdown paste conversion](../063-markdown-paste-prompt/spec.md). Mermaid switching floats above the content in all modes and follows pointer or visible keyboard focus on desktop. Touch screens keep the controls available. An editable diagram is outlined on the first click and opens the viewer on the second. Delete and the block menu remove only the chosen diagram.

The shared heading field uses the maintainer's existing compatibility agreement in the linked full specification. The installed package and release claims are documented in the [editor integration contract](../../docs/editor-integration.md) and [release notes](../../docs/releases/0.3.24.md).

## Acceptance

- **AC-001**: The single tested Slate 0.4.38 archive is available on npm and Doca locks the exact registry version. The archive matches the tested integrity.
- **AC-002**: The integrated editor verifies heading interoperability, Mermaid selection, viewing and deletion on isolated documents. Doca verifies the prior Markdown paste and workspace work against the combined source.
- **AC-003**: GitHub publishes the Doca 0.3.24 tag and release assets. Docker Hub serves the matching amd64 and arm64 image index under the version tag and `latest`.

## Design

Build and test the combined Slate archive before npm publication. Install that registry artifact in the Doca workspace and rerun the integration checks before tagging the merged release commit. The existing release workflows build the matching Web, Linux and desktop assets and verify both Docker architectures.

## Tasks

- [x] T001 Assemble the local Slate and Doca changes and preserve the approved historical behavior. AC-001, AC-002.
- [x] T002 Publish the combined Slate archive and verify the downloaded copy. AC-001.
- [x] T003 Install the official package and verify the integrated build and browser paths. AC-001, AC-002.
- [x] T004 Publish and verify the matching GitHub Release and Docker Hub index. AC-003.

## Validation

**Result**: passed

### AC-001 · Slate archive and registry installation

The source checkouts are isolated from the original session worktrees. On 2026-12-17, the combined Slate 0.4.38 candidate passed 274 source tests, type checking, the library build and the Node ESM checks. Its packed archive has SHA-256 `79f37d6ff4c5215788b9f4aeb01e37f44f5647502e2d895d1487459a5e60497e`.

The maintainer authorized publication after the latest clipboard and notice changes joined the combined build. Slate source merged at `933586053f4eb6fa267d0c238d934e968327d49c` with the tested source tree. [Slate source PR](https://github.com/smartdoca/slate/pull/28)

On 2026-12-17, the public npm tarball matched the tested archive and the Doca lockfile at `sha512-nzq3do+apgYlyM2rMotuBA0O9gi26mOcmtn+QWbY+f0VMAnt7Adktu2bCWCIanODE0H+QTG2pMh6GBI8XB2B/A==`. `pnpm install --frozen-lockfile` downloaded and installed the exact registry release in the Doca workspace. [Slate 0.4.38 on npm](https://www.npmjs.com/package/@smartdoca/slate/v/0.4.38)

### AC-002 · Editor and workspace integration

Doca 0.3.24 built against this local archive and passed type checking and 87 targeted tests. Compiled Web QA verified all three Mermaid modes, mouse and keyboard preview, touch controls, click-away deselection, and deletion of the exact selected block through both entry points. The shared-fold browser test verified two-peer sync, full Markdown and PDF export, and a round trip to the released Slate 0.4.37 interface. The workspace harness passed on Chrome and WebKit with the heading checks in Chrome. A prior scripted run typed before the native selection settled, so the combined fixture waits for selection reconciliation and hovers before operating the fold control.

With the registry install, type checking, the Web build, the editor source check, SDD and documentation checks passed. The targeted suites passed 214 tests, and the separate isolated Redis 7.4 run passed the cross-server fan-out case. Compiled Chromium passed 12 Mermaid checks and seven native clipboard scenarios. The shared heading browser run repeated the two-peer sync, Markdown and PDF export, the 60-second write observation and the round trip with released Slate 0.4.37.

### AC-003 · Release distribution

GitHub tag `v0.3.24` resolves to `4d2ce5809b83d1a191458038edd2c947ac21b8a5`. The release workflow published the Web, deployment and SDK bundles and passed Debian 12 smoke checks for both native Linux archives. [GitHub Release](https://github.com/workhold/doca/releases/tag/v0.3.24) · [Release workflow](https://github.com/workhold/doca/actions/runs/49950901798)

On 2026-12-17, Docker Hub served index `sha256:a7ff106d2cfc3b1d9107958d2fcc55f2de4a26212ee704c2f0103ad22eff9840` under both `smartdoca/doca:0.3.24` and `smartdoca/doca:latest`. Anonymous registry requests verified the digest of the index and of each Linux AMD64 and ARM64 manifest. Both config digests matched the images tested by the native CI runners. [Container workflow](https://github.com/workhold/doca/actions/runs/49950912295) · [Docker Hub](https://hub.docker.com/r/smartdoca/doca/tags?name=0.3.24)

The Windows NSIS and MSI installers came from the successful Windows job. The hosted macOS job was cancelled after it remained queued. The universal DMG was built on macOS from the same tag, mounted read-only and verified for version 0.3.24, both `x86_64` and `arm64`, and the bundled Web entry point. All 18 Release assets were confirmed uploaded, and all eight SHA-256 sidecars matched their published GitHub asset digests. [Desktop workflow](https://github.com/workhold/doca/actions/runs/49950901748)
