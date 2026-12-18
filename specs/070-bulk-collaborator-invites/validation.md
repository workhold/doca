# Batch invitation validation

**Spec**: [Batch collaborator invitations](spec.md)
**Result**: passed

## Scope

Doca 0.3.25 source based on `a7816449`, with the batch invitation change. Node 26.0.0, isolated SQLite, PostgreSQL 17.11 and PostgreSQL 18.6, and headless Chrome on macOS. The browser ran the built Web app with a temporary host, synthetic accounts and documents.

| Acceptance ID | Check and result |
| --- | --- |
| AC-001 | [Browser check](../../scripts/qa-resource-access.mts) selected two people across searches, set an individual role and a shared scope, and confirmed each pending invitation in the dialog and database. |
| AC-002 | [Batch route tests](../../tests/batch-collaborator-invites.test.ts) verified immediate grants, pending invitations, acceptance, preserved existing rows, disabled accounts, and owner-only management grants on all three database versions. |
| AC-003 | The batch route tests verified stale and concurrent requests, duplicate IDs, no-op repeats, a single revision increment for the successful batch, and one notification per new invitee. |

## Checks

- `pnpm typecheck`, `pnpm build`, `pnpm sdd:check`, `pnpm docs:check`, and `git diff --check` passed.
- The SQLite regression run covered 124 tests in 12 files. The two feature test files were rerun on SQLite and both PostgreSQL versions.
- `pnpm exec tsx scripts/qa-resource-access.mts` passed after building the Web app. The desktop client uses the same permission dialog. This run exercised the Web app.
- Per-run logs and screenshots are under `artifacts/verification/discussions-238-256/`.
