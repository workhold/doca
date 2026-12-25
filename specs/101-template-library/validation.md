# Local validation

**Spec**: [Library](spec.md)
**Result**: passed

## Scope

2026-12-25, Doca 0.3.37 working tree on 8ec81630, Node 24.15.0, pnpm 11.25.0. All DBs and accounts were isolated. The running demo is loopback-only and uses in-memory SQLite. Evidence and build output under artifacts/verification/template-library are ignored.

## Acceptance results

- AC-001 passed. At 1280 × 720 the Web creation picker showed the blank card first, with one centered plus, accessible label and four rich text templates. Click opened a private untitled document. The picker still passes the caller's parent and library. Knowledge books was absent from Web navigation. Knowledge tree parent selection was inspected in code, not exercised in the browser.
- AC-002 passed. Browser inspection at 1280 × 720 and 390 × 844 covered catalog, personal management and cards. Admin filtering by spreadsheet showed just the budget sheet. Clearing restored the five kinds and draft/published states. Native snapshot and creation round trips covered all five formats by HTTP. The sample thumbnails are excerpts. Rich text save, review and approval were exercised in the desktop browser. User editing of every individual native format and all eight translations was not manually exercised.
- AC-003 passed. HTTP tests check owner isolation, admin gates, stale and duplicate actions, a frozen submitted version despite subsequent edits, review reasons, publication, removal from discovery, invalid package atomicity and reusing a snapshot. The installed editor integrations, transport and collaboration code were not changed. No cross-client collaboration or network release checks performed.
- AC-004 passed for simulated previous footprints with retained rows, empty additions, concurrent/repeated startup, unknown structure rejection without partial addition, and lost-table rejection on SQLite and disposable PostgreSQL 17/18 containers. No deployment, production database or upgrade from a released binary. A real released-data upgrade remains a release check.

## Commands

- pnpm exec vitest run tests/template-library*.test.ts tests/templates.test.ts tests/creation-resources*.test.ts tests/creation-resource-retrieval.test.ts tests/i18n*.test.ts tests/navigation-layout.test.ts tests/database-schema.test.ts tests/schema-reconciliation.test.ts — 97 tests across 11 files.
- DOCA_TEST_POSTGRES on each isolated server with pnpm exec vitest run tests/template-library*.test.ts — 4 tests on each.
- pnpm typecheck, pnpm docs:check and pnpm sdd:check. Web build with pnpm exec vite build --config apps/web/vite.config.ts --outDir under artifacts/verification/template-library passed with large chunk warnings.

## Delivery limits

Version 1 uses self-contained content, manual JSON import/export and typed tags. It has no remote GitHub fetching, managed category taxonomy, favorites or recently used history. Submitted content is copied at submission time. A private edit does not update a submitted or published copy.

For the subsequent v0.3.37 data upgrade and official pack checks see [release verification](../102-official-templates-release/validation.md).
