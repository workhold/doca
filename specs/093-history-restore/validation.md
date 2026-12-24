# Local verification for Doca 0.3.36

[Specification](spec.md)

**Result**: passed

On 2026-12-24 the candidate ran with Node 24.15.0, pnpm 11.25.0, Slate 0.4.42, isolated SQLite databases and headless Chrome. No user documents or live deployment were used.

- **AC-001** The new [core regression](../../tests/experience.test.ts) first reproduced the SDK error on direct deletion of a table axis. Restore and recovery then passed with a document reference in a cell, cleared content, a resized column, an added row and merged cells. The peer projection matched both versions. The stale preview, unauthorized write and continued editing tests passed.
- **AC-002** The [browser exercise](../../scripts/qa-history-diff.mts) cancelled without a POST, showed a single error on a simulated conflict and sent one POST on a new confirmation. Two open pages received the restored rich text with one sequence increment. A separate run with DOCA_QA_IDLE=1 observed 60 seconds after resizing, clicking a cell and scrolling, with zero outgoing edits and unchanged sequence and history counts.
- **AC-003** The production build passed `pnpm exec tsx scripts/qa-history-diff.mts`. One retained snapshot compared against later edits. All five formats displayed both comparison modes, including archived Markdown across pages. Comparison left sequence, recent and archived versions, comments and outgoing writes unchanged.
- **AC-004** Reader access was refused before history was enabled and succeeded after it was enabled. The targeted Vitest run passed 289 cases in 17 files covering history, collaboration, permissions, document integration, Markdown, i18n and host smoke tests. Two external PostgreSQL and Redis cases skipped without configured services. No full suite or native device test.
- **AC-005** Type checking, editor registry source checks, production build, deployment packing and both local deployment checksums passed. Documentation, SDD and whitespace checks cover the release candidate. Publication and hosted builds are tracked separately by the tag workflows.

Local logs and screenshots are under artifacts/verification/history-restore and artifacts/verification/history-diff.
