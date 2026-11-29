# Feature Specification: Copy and open desktop workspace links

**Level**: standard
**Status**: verified
**Created**: 2026-11-29
**Decision**: Add a copy button for the active desktop tab and an **Open link** address dialog. After trying the local build, the user asked for an icon-only trigger, closer spacing for the new-tab button, an explicit dialog for pasted addresses, and hover hints on the toolbar icons. The change uses the existing desktop transport and account boundary.

## Scope

Developed against Doca 0.3.1 for release in Doca Desktop 0.3.2. The `desktop-v0.3.2` release uses the existing desktop installer workflow and can connect to the existing 0.3.1 service. Copy the active tab’s current public page URL. Open the connected service’s standard Doca page and invitation URLs from the address dialog or links in the workspace. Use the signed-in account’s normal access and invitation checks.

## Acceptance

- **AC-001**: The tab strip’s **Copy current page link** button copies the current page’s public service origin and hash route, including fragment query parameters, even immediately after a route change. The action provides localized feedback.
- **AC-002**: The address dialog is the only paste entry for opening a link. The tab strip uses normal WebView paste behavior, and tab context menus offer tab management actions. Pasting inside an editor goes to that editor.
- **AC-003**: Clicking a public Doca link for the current service from a workspace page opens it in the tab strip. Relative tab links open in the workspace, downloads use the desktop download action, and outside links that target new tabs use the system browser.
- **AC-004**: The tab strip displays an icon-only **Open link** button with a chain and plus, a localized tooltip and an accessible name. It opens a dialog with a focused address field for pasting or typing. **Open** or Enter opens a valid link in a new tab and closes the dialog. An invalid link or a failed tab action leaves the address available for correction or retry and displays a localized message in the dialog. **Cancel** and Escape dismiss an idle dialog.
- **AC-005**: The **New tab** plus button sits next to the last tab with a 4 px gap when the list fits, regardless of title length. The button stays visible beside the scrollable tab list when tabs overflow.
- **AC-006**: Hovering or giving keyboard focus to a tab-strip icon displays a localized tooltip. It names the action and includes the shortcut where applicable. Tooltips fit within the window and dismiss when the control is left or activated.

## Architecture and contracts

The Tauri proxy provides the connected service origin to its authenticated tab shell. The tab shell uses the existing `openTab` action to open a `#/` route. The bundled Web frontend handles access checks and sharing as usual. Update the [desktop client guide](../../docs/desktop-client.md) and its language editions.

## Compatibility decision

The copy and open actions use the current Doca Web URL format. Copy writes to the clipboard. Open adds an ordinary tab to the existing version 1 session under the connected account. The change uses the current proxy and requires no compatibility implementation.

## Design

- Render a keyboard-accessible copy button in the workspace tab strip. Prefer the active frame’s live route so the copied link tracks navigation before the tab session update finishes.
- Match an absolute public link against the window’s configured service origin. Accept root-page hash routes and retain the fragment. Recognize the same links in frame anchors and `window.open` calls.
- Open the address dialog from a chain-and-plus icon using the desktop catalog for its title and accessible name. Use normal input paste handling in the dialog and wait for any active tab action before submitting an address.
- Give tabs a preferred width that contributes their actual width to the tab list’s intrinsic size. Use the same gap between the list and the plus button as between tabs.
- Render a shared tooltip above the workspace content so the scrollable tab list and the embedded page can display it at either edge of the toolbar.

## Tasks

- [x] T001 Provide the service origin to the desktop tab shell and copy the active public page URL. (AC-001)
- [x] T002 Open same-service public links using the tab strip or from a workspace page. (AC-002, AC-003)
- [x] T003 Update the desktop guides and verify the clipboard and navigation flows. (AC-001, AC-002, AC-003)
- [x] T004 Add and localize the address dialog, document its entry point and verify explicit link opening. (AC-004)
- [x] T005 Use a labeled icon for the dialog trigger, remove tab-strip paste actions, and verify the plus button spacing. (AC-002, AC-004, AC-005)
- [x] T006 Render and verify localized hover and focus tooltips for tab-strip controls. (AC-006)
- [x] T007 Replace the dialog trigger icon with a chain and plus and verify the local preview. (AC-004)

## Validation

**Result**: passed

- **AC-001** passed in the macOS test app with the system clipboard. The tab shell regression and Chromium smoke tests copied the live frame URL before the saved tab route caught up, retaining its fragment query. The Chromium run also checked the named button and feedback at a 500 px window width.
- The initial clipboard implementation verified Command+V on a selected tab and WebKit’s system confirmation for the tab context menu. The local-build follow-up supersedes those two entry points. The Chromium run also verified ordinary paste inside the page editor.
- **AC-003** passed in Chromium with the actual tab shell and a mocked desktop action endpoint. Public Doca anchors and `window.open` sent an `openTab` action with the expected route. Relative tab links, outside new-tab links and download links sent their respective actions.
- **AC-004** passed in the rebuilt macOS test app. The toolbar button focused the address field. The system Paste command filled it, an invalid origin produced an inline error, and clicking **Open** on the corrected invitation created a tab and closed the dialog. Escape also dismissed the dialog. Chrome verified Enter, **Cancel**, focus restoration and the layout at 320 px. The tab shell regression verified waiting for an active action, suppressing duplicate submissions and retaining the address after a tab-limit error.
- `pnpm typecheck`, the targeted Vitest suites (60 tests), `cargo test --locked` (27 tests), Rust format check, manager and Web production builds, `pnpm sdd:check`, and `pnpm docs:check` passed.
- The address form follow-up passed `pnpm typecheck`, the targeted Vitest suites (61 tests), `cargo test --locked` (27 tests), Rust format, the manager build, the isolated macOS debug bundle, `pnpm sdd:check`, and `pnpm docs:check`.
- The toolbar follow-up passed **AC-002** and **AC-004** in Chromium with the live tab shell. Pasting on a focused tab sent no open action, the context menu showed tab management actions, and pasting into the dialog or the editor used the focused field. The icon exposes the localized action name and opens the same dialog.
- Chromium passed **AC-005** with long titles at 1280 px and 500 px, multiple tabs, and a scrolled tab list at 320 px. For **AC-006**, it checked hover labels on all six toolbar controls, viewport bounds, keyboard focus, Escape dismissal and a locale change to Simplified Chinese. The installed macOS preview confirmed the four-point gap, matching icon widths, Chinese hover help and address-field focus.
- The toolbar follow-up passed `pnpm typecheck`, the targeted Vitest suites (60 tests), `cargo test --locked` (27 tests), the optimized arm64 app build and local reinstall, `pnpm sdd:check`, and `pnpm docs:check`.
- The icon follow-up verified the chain-and-plus at toolbar size in Chromium and reran the tab-link tests (3 passed). The optimized arm64 preview was rebuilt and installed, and opening the address dialog focused its input in the installed app.
- The 0.3.2 release candidate passed the Web and desktop frontend builds, 27 locked Rust tests, 144 targeted Vitest tests, the Chromium tab-strip smoke test, and the SDD and documentation checks on the updated `main` baseline.
- Runtime scope covers the 0.3.1 source debug test app and the installed Doca Test preview on macOS 26.6.2 arm64 with isolated loopback services, plus Chrome 158. Windows and published installers were outside these runs. Logs and screenshots are in `artifacts/verification/desktop-tab-links/` and `artifacts/verification/desktop-local-install/`.
- Investigation and record-maintenance time were not measured.

## References

[Desktop workspace tabs](../007-desktop-workspace-tabs/spec.md) · [Desktop external links](../009-desktop-external-links/spec.md) · [Interface languages](../../docs/i18n.md)
