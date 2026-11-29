# Desktop settings and tab titles

**Level**: standard
**Status**: verified
**Created**: 2026-11-29
**Decision**: In the released 0.3.2 desktop workspace, management pages show a second **Switch backend** action inside the page. Users also need to read long tab titles when those titles are clipped. Keep the existing tab-strip manager action and display each tab title through the desktop tooltip.

## Scope

The desktop workspace tab strip and the shared Web header used by management and settings pages. Update the [desktop client guide](../../docs/desktop-client.md) and its language editions.

## Acceptance

- **AC-001**: Management and settings pages in the desktop workspace have a single **Switch backend** action in the outer tab strip. That action opens the connection manager using the workspace language.
- **AC-002**: Hovering or focusing a tab shows the full current title in the tab-strip tooltip. A long title can wrap within the window. The tooltip dismisses on leaving the tab or pressing Escape.

## Architecture and compatibility

Desktop workspace windows render Web management and settings pages inside the native app’s existing tab strip. Its manager action uses the current authenticated loopback route. Titles come from the current tab state. Both surfaces ship in the same desktop bundle and use the existing session format.

## Design

Remove the settings header’s duplicate action and its dedicated Web component and styles. Give the tab button a tooltip with the full title and use that title as its accessible name. Reuse the toolbar’s existing tooltip positioning and dismissal behavior.

## Tasks

- [x] T001 Remove the duplicate Web action and update the desktop guide. (AC-001)
- [x] T002 Use the shared desktop tooltip for tab titles. (AC-002)
- [x] T003 Verify the title and management header in the local desktop preview. (AC-001, AC-002)

## Validation

**Result**: passed

- **AC-001** passed in the installed Doca Test build based on desktop 0.3.2 on macOS 26.6.2 arm64. The test workspace’s management and preferences pages each showed one backend switch action. The action opened the Chinese connection manager.
- **AC-002** passed in the same build by hovering a clipped tab and checking for its full title. A Chromium smoke run verified the same tooltip on hover and keyboard focus, including wrapping, positioning within the window, and dismissal on pointer exit and Escape.
- The eight targeted Vitest tests, `pnpm typecheck`, the optimized macOS desktop build, `pnpm sdd:check`, `pnpm docs:check`, and `git diff --check` passed. The installed preview used an isolated local service and synthetic account. Run logs are in `artifacts/verification/desktop-tab-polish/`.

## References

[Desktop tab links and tooltips](../026-desktop-tab-links/spec.md) · [Desktop workspace tabs](../007-desktop-workspace-tabs/spec.md)
