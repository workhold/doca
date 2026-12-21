# Comment interaction validation

[Specification](spec.md)

**Result**: passed

## Scope

Local work based on Doca 0.3.31 (`79f70204`), 2026-12-21. Node 24.15.0, pnpm 11.25.0, desktop Chrome 159, SQLite 3.53.4 and separate loopback PostgreSQL 17.12 and 18.7 instances. All accounts, documents and databases were synthetic.

## Acceptance results

- **AC-001**. `pnpm exec tsx scripts/qa-comment-reactions.mts` exercised Enter on a new whole-document comment, edits and replies, Shift+Enter in an anchored reply, @ selection, synthetic composition, key code 229 and repeated keydown. A simulated HTTP failure retained the draft. At 390 × 844 the last send button could be scrolled above the floating assistant. Catalog checks covered eight languages.
- **AC-002**. The same script tested two account sessions, a shared count, joining and withdrawal, an expanded choice, a denied reaction followed by retry, individual anchored and whole-document messages and replies, retention after edit and reload, and palette bounds on a narrow screen. The module-boundary pagination case checked a reaction on item 202. The community suite checked targeted reads and anonymous summaries.
- **AC-003**. Cloud, community and trash tests covered authentication, spoofed fields, unsupported choices, cross-document access, reader denial, permission loss, concurrent retries, independent comment versions, deletion, trash and permanent purge. The browser run saw zero document update frames from the editing page and unchanged checkpoint bytes and sequence.
- **AC-004**. Community and schema reconciliation tests checked retained comments, empty addition, repeated and concurrent initialization, rejection without a partial addition and detection of a lost installed table. PostgreSQL 17 and 18 each passed 23 tests across community, trash and PostgreSQL reconciliation. The PostgreSQL 18 module-boundary run passed 13 tests including revocation during a concurrent transaction.
- An additional local harness extracted tag `v0.3.31`, ran that release's database and resource code to create a document, comment, reply and like on all three engines, and opened each database with the candidate. All 141 original tables outside the schema footprint retained their rows. The new table was empty. A new reaction and the original like were visible after reopening.

## Checks and limits

`pnpm typecheck`, `pnpm build`, `pnpm docs:check` and `pnpm sdd:check` passed. The build reported Vite config-loader and chunk-size warnings. The scoped Vitest command used `pnpm exec vitest run tests/community.test.ts tests/i18n*.test.ts tests/schema-reconciliation.test.ts tests/comment-*.test.ts tests/region-comment-interaction.test.ts tests/module-boundaries.test.ts tests/trash.test.ts tests/collaboration.test.ts tests/cloud.test.ts tests/rich-selection-anchor.test.ts --maxWorkers=3`. The SQLite run passed 152 tests and skipped the PostgreSQL-only transaction and Redis fan-out cases. The PostgreSQL case passed separately. Redis was unavailable.

The browser run used the rich-text editor and the shared host components. Native mobile keyboards, physical IMEs, the other four editor surfaces and multi-instance delivery were not exercised in the browser. No deployment was performed. Local logs, screenshots and release fixtures are under `artifacts/verification/comment-reactions/`.

The [approved upgrade](spec.md#compatibility-decision) is reflected in the database inventory, upgrade guide, [0.3.32 release notes](../../docs/releases/0.3.32.md), comments guide and HTTP API reference. Reviewing the resource removal path identified the need to purge dependent reactions. Narrow browser verification exposed the floating assistant overlap. Process cost was not measured.

## Integrated 0.3.32 candidate

AC-001 and AC-002 passed again in Chrome with the compact picker, the library sidebar and copy-link changes. The quick strip measured 199 × 37 CSS pixels, the expanded grid 226 × 129 and the composer picker 201 × 228. The combined run of 19 Vitest files passed 200 tests and skipped the same two environment-specific cases described above. TypeScript, the Web build, editor package source checks, SDD and documentation checks passed.
