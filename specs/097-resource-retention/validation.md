# Validation

**Spec**: [Resource retention and administrator search](spec.md)
**Result**: passed

## Scope

2026-12-24, v0.3.36 (edba3198), Node 24.15.0 and pnpm 11.25.0. Synthetic documents and test databases only. A separate working change to history sampling was in progress. The isolated candidate uses the release source with the resource changes applied separately. No deployment or production verification.

## Acceptance results

- **AC-001**, **AC-002**, **AC-003**, **AC-005**. Vitest ran trash, admin-document-view, file-trash-clear, files, Markdown, history-storage, knowledge-book-payload-storage, knowledge-book-batch-checkpoints and i18n suites against SQLite 3.53.4 and disposable PostgreSQL 17.11 and 18.6. The isolated candidate passed 133/133 on SQLite and 132/133 on each PostgreSQL version. All deletion and recovery cases passed. They cover atomic rejection, retained references, attachment access, separate deletion batches, hidden children, original permissions, admin-only recovery, audit, filter combinations, range edges and tied timestamps across pages.
- **AC-004**. Vite built the Web client. The isolated SQLite run of `tsx scripts/qa-resource-access.mts` in Chrome 159.0.8154.113 exercised title and author searches, flat and directory scopes, status, Markdown, local dates, sort direction, narrow layout at 390 px, retained preview and return to trash. All eight message catalogs passed the shared checks.
- **AC-005**. Used `git archive v0.3.36` and its database and core code to create a private fixture per engine with a live document, a trashed library and its Markdown child. All 142 original non-baseline tables matched after upgrade and repeated/concurrent reconciliation, accounting for NULL on the new field. The synthetic prior-structure Vitest case also verified rejection without a partial column addition, marker retention after restart and rejection after installed column loss. The existing 0.2.29 MCP upgrade check passed on PostgreSQL 17/18 and the 0.2.23 site logo check passed on SQLite.

## Limits and evidence

The overlapping archive worker test intermittently hit the unique constraint on document_version_archives on both PostgreSQL versions. This also reproduced on unmodified v0.3.36 using `vitest run tests/history-storage.test.ts -t "overlapping workers"`. Its competing background writes are outside the trash operation. No changes to archive worker coordination are included here.

The isolated candidate passed TypeScript, SDD and documentation checks. Raw output, version-specific fixtures and browser screenshots are under `artifacts/verification/resource-retention/`. The [upgrade contract](../../docs/database-schema-evolution.md) and [release notes](../../docs/releases/0.3.37.md) record the approved addition, limitations and rollback precautions.

## Shared working tree

`pnpm typecheck`, `git diff --check` and 113 SQLite tests passed in the working tree (trash, admin-document-view, file-trash-clear, cloud, permissions-v2, permission-inheritance, webhooks and i18n). At the time of the run, `pnpm sdd:check` reported the acceptance ID format in the separate 098 history sampling specification. `pnpm docs:check` passed once the concurrent history changes reached the English and Chinese table inventories.

## Integrated release verification

On 2026-12-24 the combined resource and history changes for 0.3.37 passed all 145 tests on each of SQLite and isolated PostgreSQL 17 and 18. The run repeated the ten suites above including history-sampling, with two workers and a 60 second per-test timeout. Both overlapping-worker cases passed with the final transaction checks from [098](../098-history-sampling/validation.md). This supersedes the partial result for the earlier isolated candidate. Raw logs are in `artifacts/verification/release-0.3.37/`.
