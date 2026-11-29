# Implementation plan: self-hosted Doca connection

**Spec**: [spec.md](spec.md)
**Date**: 2026-11-27

Keep the active connection in the existing Harness profile configuration (`serverUrl` plus `tokenRef`). A single owner-initiated sign-in mints a separate personal MCP service rather than rotating an existing one in advance. Use a new site-bound credential reference; test Doca's MCP handshake and meta tools before persisting anything. Use `ConfigEditor.edit` to commit the two fields together under the profile lock with a check against the previous pair. Setting the staged reference does not affect old clients. Inactive or failed candidates are cleaned up where safe; do not revoke or overwrite existing credentials. The startup resolver awaits the Harness credential provider. Its network check is bounded and does not delay Harness activation.

Connection management in `src/account`, transport in `src/wire`, host/Remote composition in `src/index.ts` and `src/queries`, and UI in `client` with English/Chinese catalogs. Credentials are POSTed only to the confirmed Doca base, never via redirects. Host and renderer do not store passwords or temporary browser session bearer tokens — superseded in part for passwords by [024-dsh-doca-identities](../024-dsh-doca-identities/spec.md), which stores each site's website password in the Harness credential store and returns it to the owner's renderer on request (see the spec's "Superseded in part"). A profile may reject a write when a higher-priority configuration layer owns the settings; report failure without replacing the active pair. No new database, record format, Doca route, or authorization grant is introduced.

The prototype supplies the visual hierarchy, suggestions, status, and empty states. The approved free-text address replaces the prototype's token setup steps. Keep the existing native outer layout. Global navigation has no session activity to show. The desktop Browser and external links carry only the Doca URL, never MCP credentials.

| Acceptance | Verification |
| --- | --- |
| AC-001, AC-002, AC-005 | Isolated provider, config, Remote, and two-site tests: no-default, existing connection, successful and failed switches, restart/cancellation and owner-only calls. |
| AC-003, AC-004 | Actual Harness Web with an isolated fixture conversation and mock Doca data: both entrances, setup/order, search, reader, empty/error states, narrow/dark, and full-site opening. No user workspace. |

Run `pnpm run check` in the integration and `pnpm sdd:check` in Doca. Keep verification screenshots and logs under `artifacts/verification/dsh-doca-connection/`. Verify Desktop-only behavior separately if an isolated Desktop runtime is available.
