# Desktop workspace window loading

**Level**: standard
**Status**: verified
**Created**: 2026-12-01
**Decision**: Investigate the reported desktop white screen when opening a window or tab. The user reported that closing and reopening restored the page.

## Scope

Desktop 0.3.2 and 0.3.3 use a persistent HTTP event stream per workspace window. In a local WebKit reproduction with 0.3.2 shell code, opening the sixth window for one backend occupied all six HTTP connections with event streams. Page loading resumed when an earlier window closed. A separate run interrupted the bundled entry script for a new tab and a new window. The tab strip appeared with an empty content area and reopening the tab or window restored it.

## Acceptance

- **AC-001**: One account can open and restore its supported workspace windows while continuing to load tabs and receive window-state notifications through the loopback proxy.
- **AC-002**: The active tab shows loading feedback until the bundled page starts. After 15 seconds without rendered content, it offers a retry for the same page within the same tab. The tab list and other open pages remain usable.
- **AC-003**: A late-starting page replaces its loading or retry message. Selecting another tab shows that tab's own state. Retry keeps the requested route and leaves other tabs running.

## Architecture and compatibility

The window shell and proxy are compiled into the same desktop executable. Use an upgraded connection for the existing window-state notification route at the existing authenticated loopback origin. Cookie, origin and host validation use the existing proxy checks. The bundled protocol has a single version in each executable. Backend APIs, window and tab identifiers, and the session file format stay as specified in the [desktop client contract](../../docs/desktop-client.md). This standard change addresses page loading and feedback within that boundary.

## Design

Send window-state notifications over the loopback WebSocket so they release ordinary HTTP connection slots. Reconnect after a disconnect and refresh the session snapshot when the connection returns. The shell tracks the first mount of each tab's bundled page and uses the desktop language catalog for feedback. Retrying replaces the active tab's failed frame using its saved route.

## Tasks

- [x] T001 Move loopback window updates off persistent HTTP requests. (AC-001)
- [x] T002 Show tab loading feedback and retry the active tab's route. (AC-002, AC-003)
- [x] T003 Verify the window and tab paths and update the desktop guide. (AC-001, AC-002, AC-003)

## Validation

**Result**: passed

- **AC-001** passed with the 0.3.3-based Tauri test build on macOS 26.6.2 arm64. An isolated SQLite host served all 16 windows opened through the native window control, and all 16 rendered again after relaunch. Playwright WebKit opened 16 windows with 16 simultaneous notification sockets. Rust tests verified cookie and origin validation and delivery to multiple subscribers. Vitest verified that reconnecting refreshes the tab state.
- **AC-002** passed in the native test app with the bundled entry script temporarily unavailable. The window showed a Chinese loading message, offered **重试** after 15 seconds, and rendered the workspace in the same tab once the script was restored. Playwright WebKit verified the loading timeout and retry in both a new tab and a new window.
- **AC-003** passed in Vitest for same-route retry, late mount, and isolation between tabs. The native test also opened a new tab after recovery and kept the previous tab in the window.
- The debug macOS bundle and bundled Web build succeeded. All 32 Rust library tests and 39 focused Vitest tests passed. `pnpm typecheck`, `pnpm sdd:check`, `pnpm docs:check`, and `git diff --check` passed. The build, fixtures, and raw logs are in `artifacts/verification/desktop-window-loading/`.
- The reported occurrence had no captured failure log. Verification covered the reproduced connection saturation and interrupted page-load paths with local fixtures. Native verification covered macOS. Investigation and record-maintenance durations were not measured.

## References

[Desktop workspace tabs](../007-desktop-workspace-tabs/spec.md) · [Desktop client contract](../../docs/desktop-client.md)
