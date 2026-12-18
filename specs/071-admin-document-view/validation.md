# Administrator document viewing validation

**Spec**: [Administrator document viewing](spec.md)
**Result**: passed

## Scope

Doca 0.3.25 source based on `a7816449`, with the administration change. Node 26.0.0, headless Chrome on macOS, isolated SQLite and PostgreSQL 17.11 and 18.6. The browser ran the built Web app with synthetic accounts, documents and storage.

| Acceptance ID | Check and result |
| --- | --- |
| AC-001 | [Admin route tests](../../tests/admin-document-view.test.ts) verified private libraries, nested pages, independent documents, literal title search, pagination past 50 items and all five native formats. The [browser check](../../scripts/qa-resource-access.mts) opened all five preview types and loaded the scoped image embedded in a private Markdown document. |
| AC-002 | The admin route tests rejected anonymous and ordinary users, revoked administrator sessions, deleted libraries, and attachments from the wrong document. A valid private preview and attachment returned private no-store responses. |
| AC-003 | The route tests checked administrator and resource audit attribution, preserved the document state, and preserved normal ACL behavior. The existing retired `audit=1` switch returned 404 in the regression check. The new document previews mount read-only. |
| AC-004 | On the personal-document scope follow-up, 28 route and localization tests passed on SQLite. Headless Chrome verified that a private library page remained reachable through the knowledge base, its title returned no results in Personal documents, and the three standalone surface previews still opened. Typecheck and the Web build passed. Logs are under `artifacts/verification/admin-personal-documents/`. |

## Checks

- `pnpm typecheck`, `pnpm build`, `pnpm sdd:check`, `pnpm docs:check`, and `git diff --check` passed.
- The SQLite regression run covered 124 tests in 12 files. Targeted checks passed on SQLite, PostgreSQL 17.11 and PostgreSQL 18.6.
- `pnpm exec tsx scripts/qa-resource-access.mts` passed against the built Web app. The desktop client uses the same admin view. This run exercised the Web app.
- Per-run logs and screenshots are under `artifacts/verification/discussions-238-256/`.
