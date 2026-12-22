# DSH plugin support for the latest upstream release

**Level**: full
**Status**: verified
**Created**: 2026-12-22
**Decision**: After reviewing the version boundary in [#283](https://github.com/workhold/doca/issues/283), the owner explicitly chose to track the latest DSH release only, document that policy and fix sign-in. This changes the plugin's public host requirement and its login dispatch boundary.

## Scope

Update the independently versioned [DSH integration](../../integrations/dsh-doca) from 0.1.0 to 0.2.0. The current npm release of DSH is 0.3.0-rc.4. With Cordis 4.2.1 the old Typert protocol reads the removed `ctx.root`. The plugin registers file tools but its `doca` service fails before the login request. Doca server authentication, MCP permissions and the Doca application version stay unchanged.

## Acceptance

- **AC-001**: DSH accepts the exact target version. Earlier versions, other prereleases and unverified later versions fail its ordinary compatibility check. The protocol and host components used in tests agree with the target. The MCP handshake identifies the actual plugin release.
- **AC-002**: The installed plugin registers a working `doca` service. Owner status, identity listing and sign-in pass through the upstream gateway. An invalid login reaches the site and reports the correct failure. A valid login connects to MCP. Preserve owner checks and existing identity and configuration formats.
- **AC-003**: English and Chinese discovery and installation text explain the latest-only policy. Release notes identify the required version from the package. Document how to verify a future update and distinguish source builds from published artifacts.
- **AC-004**: The Web host has no desktop browser bridge. After sign-in and on reopening, both Doca surfaces show the saved identities there, without reporting a failed page load. The sidebar retains access to activity. Desktop guests still report actual load failures.

## Compatibility decision

The owner chose a single current DSH target after the investigation on 2026-12-22. The new package excludes all earlier DSH versions, including 0.2.2-rc.2 through 0.2.3-alpha.1 previously usable with 0.1.0. No maintenance release, old-host adapter, or version exemption. Installed 0.1.0 packages keep their original metadata until updated. Preserve the configuration row, saved `DOCA_IDENTITIES`, website password and MCP token references. No read conversion, migration or deletion. Verify with an isolated profile. Recovery uses a previously working pair of host and plugin with the original profile intact.

## Architecture and contracts

[Integration guide](../../integrations/dsh-doca/README.md) · [Identity contract](../024-dsh-doca-identities/spec.md) · [Plan](plan.md) · [Tasks](tasks.md) · [Validation](validation.md)
