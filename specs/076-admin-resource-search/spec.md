# Search the administrator resource lists

**Level**: standard
**Status**: verified
**Created**: 2026-12-19
**Decision**: Include the administrator resource search layout in the Doca 0.3.27 release at the maintainer's request.

## Scope

From Doca 0.3.26, the Web and desktop Resource viewing page can already search current knowledge bases and personal documents by title. The search shares a row with the tabs on wide screens and uses a generic label. Put it above the tabs and name the field for the active scope.

## Acceptance

- **AC-001**: A search field appears above the Knowledge bases and Personal documents tabs. The Knowledge bases tab labels the field for searching by knowledge base name and returns matching knowledge bases.
- **AC-002**: The Personal documents tab labels the field for searching by title and returns matching standalone documents. Opening a knowledge base still allows searching titles within its current directory.
- **AC-003**: A fresh search starts at the first page. Clearing the field restores the full current list without submitting again. Switching tabs clears the old search. The existing administrator list scope, permission checks and preview auditing continue to apply.

## Design

Keep one search form and use the existing scoped `q` query on `GET /admin/document-resources`. Keep the breadcrumb and search on the same toolbar inside a knowledge base. Update the administrator viewing section of the [permissions contract](../../docs/permission-inheritance.md). The [HTTP API contract](../../docs/api.md) already describes this query. This change reads the existing list and introduces no schema, permission boundary, version adapter or persisted format changes.

## Tasks

- [x] T001 Place the form above root tabs and localize the knowledge base name search label (AC-001, AC-002).
- [x] T002 Update the current permissions documentation and verify the scoped queries and administrator preview using isolated test data (AC-001, AC-002, AC-003).

## Validation

**Result**: passed

- **AC-001, AC-002, AC-003**: `pnpm exec vitest run tests/admin-document-view.test.ts tests/i18n.test.ts` passed 28 tests. The isolated SQLite run covered library name and personal document title scope, current directories, cursor paging, administrator access checks and preview auditing. The catalog check covered all eight languages.
- `pnpm docs:check`, `pnpm sdd:check` and `git diff --check` passed.
- **AC-001, AC-002, AC-003**: `pnpm exec tsx scripts/qa-resource-access.mts` passed with Chrome 159.0.8154.60 and isolated SQLite. The search appeared above the tabs and matched each scope. Clearing restored the full list without submitting, and switching tabs cleared the previous query. Private document previews and bound attachment auditing passed. Evidence is under `artifacts/verification/resource-access/`.
