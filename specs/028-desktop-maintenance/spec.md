# Desktop settings menu and maintenance

**Level**: full
**Status**: accepted
**Created**: 2026-11-29
**Decision**: Put a settings menu after the new-window action. Offer the existing backend switch, WebView cache settings and a desktop release check. Include the [tab title and management header fixes](../027-desktop-tab-polish/spec.md) in Desktop 0.3.3.

## Scope

The macOS and Windows desktop app’s toolbar, trusted local windows and installer release. The [desktop client guide](../../docs/desktop-client.md) documents the shipped interaction. The [desktop session spec](../007-desktop-workspace-tabs/spec.md) defines the existing workspace boundary.

## Acceptance

- **AC-001**: The labeled gear icon after **New window** opens **Switch backend**, **Cache settings** and **Check for updates** in that order. The menu supports keyboard navigation and dismisses on Escape or outside interaction. **Switch backend** opens the same connection manager with the active workspace language.
- **AC-002**: Cache settings lists the resource cache and Cache Storage for the app’s WebView profiles, including already-closed workspaces. Show each category’s measured disk bytes and their total. Refresh the sizes after clearing. Show unavailable measurements separately from zero. Users can select either or both categories and clear them in one operation. Report failure or partial completion and allow retry. Keep sign-in data, workspace sessions, saved files, IndexedDB and local storage, including offline edits.
- **AC-003**: The update window shows the installed desktop version and the newest stable desktop release from the project’s GitHub Releases. It links to GitHub for downloads and offers retry and a releases link when the check fails. Stable desktop tags use `desktop-v`, distinct from host and plugin tags.
- **AC-004**: Release 0.3.3 includes the previous removal of the duplicate Web backend control and the full-title desktop tab tooltip, with macOS and Windows installers and checksums on GitHub.

## Architecture and compatibility

Loopback requests can open a native maintenance window through the existing host, origin and capability checks. Native cache and release commands are only callable from their respective local maintenance windows. Cache removal uses the WebView engine’s enumerated cache types. Release checks use the public GitHub endpoint with an independent HTTP client.

The workspace profile identifiers, paths, storage formats, server and authentication contract are unchanged. The cache command takes category flags with fixed meanings. Existing offline and account stores remain readable in place. No compatibility adapter, historical conversion, data migration or deployment change is required.

## References

[Plan](plan.md) · [Tasks](tasks.md) · [Validation](validation.md) · [Interface languages](../../docs/i18n.md)
