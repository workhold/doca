# Self-hosted Doca connection and workbench

**Level**: full
**Status**: implemented
**Created**: 2026-11-27
**Decision**: The user explicitly approved retaining existing connections on upgrade, leaving new installations blank, and verifying a new login before switching sites. The workbench follows the prior Doca-in-Harness prototype, not the bare dev.5 form.

## Scope

Update the Doca integration for Harness 0.2.2-rc.2 after `@smartdoca/dsh-doca` dev.5. The existing left navigation, conversation action, and Start card stay in place. No changes to Doca's database, server routes, application authentication, tool permissions, or embedded editors. Native directory and recent-document browsing remain in Doca's web application.

## Acceptance

- **AC-001**: A fresh install contacts no default site. In both Doca views, first-time connection shows service address, username, and password in that order. Remember only the verified site and a credential reference, not the password or temporary sign-in session.
- **AC-002**: An existing dev.5 site and token reference still work after upgrade. Switching sites signs in to the entered site, probes the newly issued token, and commits the address and reference together. Wrong credentials, a failed probe, cancellation before commit, or a conflicting profile edit leave the previous connection usable. The previous token is not sent to the candidate site.
- **AC-003**: The workbench follows the prototype: Doca and its connection status in the header, compact Search and This session navigation where there is a session, labeled search with suggestions and format-aware results, empty/error/retry states, and a visible Open Doca action for directory or recent-document browsing. Use the existing Desktop sidebar Browser where available from a conversation; use the system browser otherwise. The webpage uses its own login.
- **AC-004**: A search hit opens the existing Doca reading view. The reader lets users refresh and open the full document in Doca. The session view shows only that conversation's real activity, with a useful empty state. New copy is available in English and Chinese and controls fit the narrow pane.
- **AC-005**: Only the Harness owner can change the connection. Secrets and upstream error bodies do not appear in browser responses or logs, with one exception that [024-dsh-doca-identities](../024-dsh-doca-identities/spec.md) AC-005 owns: the owner's renderer receives a saved identity's website password and MCP token when it asks for them, and the identity surface reveals and copies them. The existing personal/manual company connection model and DSH tool confirmation policy are unchanged.

## Architecture and contracts

Use the documented Harness profile config editor, credentials service, and right sidebar registry. Reuse Doca's existing mobile session login, personal MCP service creation, and MCP capabilities. Update the [plugin README](../../integrations/dsh-doca/README.md); the [Doca MCP contract](../../docs/mcp.md) is unchanged. The prototype is a visual reference, not a runtime dependency.

## Superseded in part

Statements above were changed in part by later work on this branch, at the user's request:

- **AC-001, "not the password"**, and **AC-005, "the company connection model unchanged"** insofar as stored credentials go: [024-dsh-doca-identities](../024-dsh-doca-identities/spec.md) stores each site's website password in the Harness credential store so that the embedded site can be signed in again after a restart. The password still never enters the plugin configuration and is never logged.
- **AC-003 and AC-004** (the search workbench and its reader): [023-dsh-doca-site-view](../023-dsh-doca-site-view/spec.md) replaced the workbench with the real Doca site in both surfaces. The reading tab for documents the model opened is unchanged.
- **AC-005, owner-only connection changes**, now also covers switching, saving and deleting identities; a profile with a configured user ID cannot switch identities.
- **AC-005, "Secrets ... do not appear in browser responses"**: [024-dsh-doca-identities](../024-dsh-doca-identities/spec.md) AC-005 owns this clause now. The host returns the website password and the full MCP token of a saved identity to the Harness owner's renderer on request (`websiteLoginInfo`, used for the silent sign-in and by the identity surface), and the surface reveals and copies them on click. What still holds: only the Harness owner's calls reach these methods, the plugin configuration carries references only, and no secret is logged.

AC-002 (verified sign-in, atomic address and reference update) is unchanged and is what every new identity still goes through.

## Compatibility decision

Approved in this session: retain dev.5's configured `serverUrl` and `tokenRef` in its Harness profile, and the existing `DOCA_MCP_TOKEN` (or explicit reference) in the Harness provider, without conversion, rewriting, or cleanup. Use these same fields for the new verified pair. An old manually managed connection is still read as configured; company connections continue to use the configured token and user ID. Roll back via the unchanged prior address/reference with its original credential, or use the previous bundle with the same profile format. Host and UI ship together; the old address-less sign-in request is rejected, not guessed. The Harness and Doca version boundaries are otherwise unchanged.
