# DSH plugin support for the latest upstream release

**Level**: full
**Status**: verified
**Created**: 2026-12-22
**Decision**: After reviewing the version boundary in [#283](https://github.com/workhold/doca/issues/283), the owner explicitly chose to track the latest DSH release only, document that policy and fix sign-in. This changes the plugin's public host requirement and its login dispatch boundary.

## Scope

Update the independently versioned [DSH integration](../../integrations/dsh-doca) from 0.1.0 to 0.2.0. The current npm release of DSH is 0.3.0-rc.4. With Cordis 4.2.1 the old Typert protocol reads the removed `ctx.root`. The plugin registers file tools but its `doca` service fails before the login request. Doca server authentication, MCP permissions and the Doca application version stay unchanged.

The owner requested the interface review findings in the same change as #283. Include both plugin surfaces and the Doca compact Web layout selected by the existing URL marker. Keep the existing authorization checks, editor models, anchors and storage untouched.

## Acceptance

- **AC-001**: DSH accepts the exact target version. Earlier versions, other prereleases and unverified later versions fail its ordinary compatibility check. The protocol and host components used in tests agree with the target. The MCP handshake identifies the actual plugin release.
- **AC-002**: The installed plugin registers a working `doca` service. Owner status, identity listing and sign-in pass through the upstream gateway. An invalid login reaches the site and reports the correct failure. A valid login connects to MCP. Preserve owner checks and existing identity and configuration formats.
- **AC-003**: English and Chinese discovery and installation text explain the latest-only policy. Release notes identify the required version from the package. Document how to verify a future update and distinguish source builds from published artifacts.
- **AC-004**: The Web host has no desktop browser bridge. After sign-in and on reopening, both Doca surfaces show the saved identities there, without reporting a failed page load. The sidebar retains access to activity. Desktop guests still report actual load failures.

- **AC-005**: On first use show one connection form. On narrow or short surfaces keep the fields reachable without decoration covering them. Show actual connection status separately from the current identity and provide an explicit, keyboard-accessible credential disclosure for both secrets. Preserve reconnection, switching and deletion safeguards.
- **AC-006**: Compact document lists use short, reachable tabs and collapsible filters with an active indication. The row menu keeps pin, favorite, open and existing permission-dependent actions available. Normal workspace controls remain available. Compact library drawers show their name and search results keep the author and date readable at 320 px.
- **AC-007**: Compact Markdown users can open and close comments in short and narrow windows without hitting scroll buttons. Keep the toggle accessible when reading, avoid covering spreadsheet cells and retain distinct add and browse actions. Reduce secondary header space when reading without removing navigation, title or mode switching.

## Compatibility decision

The owner chose a single current DSH target after the investigation on 2026-12-22. The new package excludes all earlier DSH versions, including 0.2.2-rc.2 through 0.2.3-alpha.1 previously usable with 0.1.0. No maintenance release, old-host adapter, or version exemption. Installed 0.1.0 packages keep their original metadata until updated. Preserve the configuration row, saved `DOCA_IDENTITIES`, website password and MCP token references. No read conversion, migration or deletion. Verify with an isolated profile. Recovery uses a previously working pair of host and plugin with the original profile intact.

## Architecture and contracts

[Integration guide](../../integrations/dsh-doca/README.md) · [Identity contract](../024-dsh-doca-identities/spec.md) · [Compact workspace guide](../../docs/user-guide.md) · [Plan](plan.md) · [Tasks](tasks.md) · [Validation](validation.md)
