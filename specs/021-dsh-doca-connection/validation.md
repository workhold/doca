# Validation: self-hosted Doca connection

[Spec](spec.md)
**Result**: partial

## Scope

2026-11-27: `@smartdoca/dsh-doca` `0.1.0-dev.6`, Harness Web `0.2.2-rc.2` (`e8f7b93`), Chromium, a disposable Harness profile and two loopback Doca HTTP/MCP fixtures. No real account, Doca documents, or existing Desktop profile was used.

| Acceptance | Observed result |
| --- | --- |
| AC-001 | The left entry opened a blank setup form in address, username, password order without contacting either fixture. After sign-in, the profile contained the address and a reference, not the password or bearer token. The right-side entry uses the same form; a disconnected right-side form was not separately exercised. |
| AC-002 | A host regression verified asynchronous reading of the dev.5 credential reference without rewriting it. The browser smoke verified that bad credentials and a failed candidate probe left the prior profile patch byte-identical and the old site usable; a successful switch survived a page reload. No request to the candidate carried the old token. Cancellation and conflicting edits were exercised in unit tests. A Desktop process restart was not tested. |
| AC-003 | The two native entries opened the workbench, and the conversation entry preserved the current conversation. Search suggestions, keyword results and the full-site link were verified. Reviewed light, dark, and 390 px screenshots. The href was verified; actual Desktop Browser handoff was not exercised. |
| AC-004 | A fixture result opened a read-only Markdown text preview, whose full-document link pointed to the selected site. Back to search preserved the query. The session tab showed its empty state; an owner-service regression verified that nonempty activity is scoped and raw failure details are excluded. Embedded editors and conversation tool cards are not part of this change. |
| AC-005 | The Cordis service tests denied sign-in, refresh and ledger access without an owner invocation. The sign-in tests checked redirect rejection, cleanup of a rejected candidate, and omission of secrets from the result. Production logging and company service were not exercised. |

`pnpm run check` in `integrations/dsh-doca`: typecheck and build passed, 139 tests passed, five live HTTP tests skipped. An isolated Web smoke passed using the local config `artifacts/verification/dsh-doca-connection/vitest.smoke.config.mts`. Raw evidence stays in that artifact directory. The documented preservation and recovery rules are in the spec; no Doca data migration was run.
