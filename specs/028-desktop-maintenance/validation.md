# Desktop maintenance validation

[Specification](spec.md)

**Result**: passed

## Local results

- The 0.3.3 arm64 macOS preview opened the existing Chinese connection manager from the gear menu. Its management and preferences pages showed the desktop gear and no duplicate Web header action. The long-tab tooltip showed the complete title. (AC-001, AC-004)
- In an isolated workspace on macOS 26.6.2 arm64, clearing web resources made WebKit refetch a cached HTTP asset. Clearing both categories evicted the Cache Storage fixture and refreshed its displayed size from 512.7 KB to 16 B. The local storage and IndexedDB sentinels survived both operations. (AC-002)
- The preview displayed the installed 0.3.3 version and the then-published stable desktop 0.3.2 version from GitHub. The test found the GitHub release link. (AC-003)
- Chromium verified the gear menu at a 320 px viewport, keyboard focus, dismissal inside the workspace frame, and localized requests for all three options. With mocked native responses it verified disk sizes, their total and automatic refresh, including a distinct unavailable state, selectable cache categories, partial failure, update retry and release links. (AC-001 through AC-003)
- The 31 locked Rust tests, 35 targeted Vitest tests, `pnpm typecheck`, `pnpm sdd:check` and `pnpm docs:check` passed locally. (AC-001 through AC-004)

## CI and release

- The final source passed the GitHub application, documentation and SDD checks. The desktop CI passed on macOS and Windows, with 30 locked Rust tests on Windows. [Desktop CI](https://github.com/workhold/doca/actions/runs/46282553115)
- The release workflow built the universal DMG and the Windows x64 EXE and MSI from the same source tree as the release tag. The GitHub asset digests matched the workflow-generated SHA-256 files. The downloaded macOS DMG also passed a local digest check, mounted read-only and contained Doca 0.3.3 with arm64 and x86_64 slices. (AC-004) [Release workflow](https://github.com/workhold/doca/actions/runs/46283143690)
- GitHub's public latest-release API and latest-release page both resolved to `desktop-v0.3.3`. The installed macOS preview then displayed 0.3.3 as its installed version and the latest published version. (AC-003, AC-004) [Published release](https://github.com/workhold/doca/releases/tag/desktop-v0.3.3)

Windows verification covers compilation, locked tests and installer packaging. The interactive tests ran in the macOS preview and in Chromium. Raw logs are under `artifacts/verification/desktop-tab-polish/release/`.
