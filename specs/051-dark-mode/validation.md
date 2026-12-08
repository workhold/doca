# Dark mode validation

**Spec**: [Account and editor dark mode](spec.md)
**Result**: passed

## Acceptance results

| Acceptance | Verification | Result |
| --- | --- | --- |
| AC-001 | Web settings, a macOS Tauri workspace and cache window, and local iOS and Android emulator screens | Verified against isolated accounts |
| AC-002 | Two browser sessions, a retained soft account, native settings receiving changes, and the optimistic revision test | Verified. The open editor stayed mounted. |
| AC-003 | Library builds and the five editor types in editing, read-only and mobile WebView entry points | Verified after installing the exact published packages with `pnpm install --frozen-lockfile`. All five public archives matched the tested builds and their npm SHA-512 integrity. |
| AC-004 | Rendered text and backgrounds, original image download, and byte-for-byte comparison of stored document snapshots and updates | Verified. Android WebView 124 also reproduced the authored rich-text color issue and passed with the absolute color mapping. |
| AC-005 | Local route and dialog audit and screenshots compared with 0.3.15 | The registry build passed 60 states with no browser errors or measured text-contrast failures. After waiting for the view to settle, six of seven light comparisons were pixel-identical. Slides differed by one pixel out of 1,260,000 at the edge of the floating AI button. |

The local browser audit uses `node_modules/.bin/tsx scripts/qa-dark-mode.mts` and accepts a separately built 0.3.15 Web baseline. Native screenshots were taken in an isolated Android emulator and iOS simulator and in a separate macOS workspace. Android used a local HTTP fixture for UI verification. The signed Android package was built separately with the project's release credentials and verified against the previous release's signer. The iOS archive targets Apple Silicon simulators. The local desktop run used macOS.

The editor candidates passed their respective library builds. Slate passed 265 tests, Markdown 38, Sheet 374 with two skips, Canvas 30 model tests and Slides 207 with three skips. The desktop Rust suite passed all 31 tests. The Doca test run passed 3,782 checks and skipped 11. All 10 PDF tests passed in a follow-up run with the pinned WeasyPrint environment used by the container.

## Publication

Doca 0.3.16 was tagged from `c1b9fd0d4b57042ab36f55e5117ca24c5d889621`. The host and desktop release workflows succeeded. The published macOS universal DMG, Windows MSI and EXE, Debian Linux amd64 and arm64 packages, signed Android APK, and iOS arm64 simulator archive matched their published SHA-256 checksums. The Web assets and deployment files were also verified. Windows builds passed on GitHub Actions. Local desktop UI verification used macOS. [GitHub Release](https://github.com/workhold/doca/releases/tag/v0.3.16) · [Host workflow](https://github.com/workhold/doca/actions/runs/48001242132) · [Desktop workflow](https://github.com/workhold/doca/actions/runs/48001241984)

Docker Hub tags `smartdoca/doca:0.3.16` and `smartdoca/doca:latest` resolved to the same verified image index, `sha256:cf99409f59458f2db6f67687078c6d41560b6598af250530a5a30033f1f73d7d`. The public linux/amd64 and linux/arm64 manifest and image configuration digests matched the tested release candidates. [Docker Hub tags](https://hub.docker.com/r/smartdoca/doca/tags?name=0.3.16) · [Container release workflow](https://github.com/workhold/doca/actions/runs/48001242992)

The implementation is scoped to the [approved compatibility decision](spec.md#compatibility-decision). Generated evidence is under `artifacts/verification/dark-mode/` and `artifacts/verification/release-0.3.16/`.
