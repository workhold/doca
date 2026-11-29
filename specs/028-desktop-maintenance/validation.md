# Desktop maintenance validation

[Specification](spec.md)

**Result**: pending

## Local results

- The 0.3.3 arm64 macOS preview opened the existing Chinese connection manager from the gear menu. Its management and preferences pages showed the desktop gear and no duplicate Web header action. The long-tab tooltip showed the complete title. (AC-001, AC-004)
- In the preview’s isolated workspace, clearing web resources made WebKit refetch a cached HTTP asset. Clearing both categories evicted the Cache Storage fixture. The local storage and IndexedDB sentinels survived both operations. (AC-002)
- The preview displayed the installed 0.3.3 version and the then-published stable desktop 0.3.2 version from GitHub. The test found the GitHub release link. (AC-003)
- Chromium verified the gear menu at a 320 px viewport, keyboard focus, dismissal inside the workspace frame, and localized requests for all three options. With mocked native responses it verified disk sizes, their total and automatic refresh, including a distinct unavailable state, selectable cache categories, partial failure, update retry and release links. (AC-001 through AC-003)
- The 31 locked Rust tests, 35 targeted Vitest tests and `pnpm typecheck` passed locally. The GitHub packaging results are pending. (AC-001 through AC-004)

## Checks

- **AC-001**: Exercise keyboard and pointer menu paths and open the existing connection manager in the workspace language.
- **AC-002**: Use an isolated profile with disposable WebView cache data and retained settings and IndexedDB. Verify measured category sizes and their sum, size refresh after clearing, selected clearing, repeated clearing and retention.
- **AC-003**: Test selection across GitHub tag types and check live display, release link and failure state.
- **AC-004**: Run platform workflow checks, verify tag and version, inspect installers and verify the public checksums.
