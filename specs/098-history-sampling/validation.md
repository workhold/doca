# Validation

**Spec**: [Opt-in history sampling](spec.md)
**Result**: passed

## Scope

2026-12-24 local checkout based on v0.3.36 (edba3198), including the concurrent resource retention work. Node 24.15.0, pnpm 11.25.0, SQLite 3.53.4 and disposable PostgreSQL 17.11 and 18.6. Synthetic documents and local file stores only. No live S3, user data or deployment. No change to editor codecs, update handling or snapshot timing.

## Acceptance results

- **AC-001** and **AC-002**. Ran `pnpm exec vitest run tests/history-storage.test.ts tests/history-sampling.test.ts --testTimeout=60000` with SQLite and with each isolated PostgreSQL instance. All 28 cases passed on each engine. Covered lossless archival for five formats, stable IDs, metadata and previews, AI identification, paging, sampled restore, interrupted writes, failed readback, retries, stale candidates, disable and re-enable during upload, and equal timestamps. Two workers deliberately finish readback together in both modes. The reservation is claimed in the final transaction and only one index is committed.
- **AC-003**. The same runs checked authentication, member rejection, stale and concurrent writes, idempotence and security audit. Built Web with Vite. Chrome with `scripts/qa-history-sampling.mts` verified the Chinese default, cancel, confirmation, persisted state after reload and disabling at 390 px. All eight catalogs passed the shared checks. `scripts/qa-history-diff.mts` passed on five formats, including the opt-in Markdown case with 81 archives and 20 database rows.
- **AC-004**. Used `git archive v0.3.36` and its database, history and file-store code to generate separate old data on each engine. Each fixture had 24 SQL snapshots and one v1 archive produced by the release. Upgraded and reran concurrent and repeated reconciliation. SQL rows matched with NULL eligibility, the existing archive index matched exactly, policy was disabled at revision zero, and after background archival all 25 original IDs remained readable with 20 rows in SQL. Prior losses cannot be recovered. The Vitest old-structure case also exercised an interrupted v1 operation, unknown-table rejection without partial additions and installed-field loss. The isolated 0.2.23 site-logo and 0.2.29 MCP upgrade scripts passed on SQLite.

## Additional checks

The SQLite selection covering history, diff, i18n, schema, module boundaries, trash, administrator viewing, branding and Markdown passed 145 tests. The PostgreSQL-only case was skipped there and the complete module-boundary suite passed 13/13 on PostgreSQL 18. TypeScript, SDD, documentation and Git whitespace checks passed. Raw logs and screenshots live in the ignored `artifacts/verification/history-sampling/` directory. Follow the [upgrade contract](../../docs/database-schema-evolution.md) for coordinated rollout and recovery.

For 0.3.37, the combined release check repeated AC-004 with real v0.3.36 code on SQLite 3.53.4 and disposable PostgreSQL 17.11 and 18.6. Every engine retained the 25 snapshot IDs and previews, including the preexisting v1 archive. See artifacts/verification/release-0.3.37/upgrade2.log.
