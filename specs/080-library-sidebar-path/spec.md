# Show the selected library document before filling expanded branches

**Level**: standard
**Status**: verified
**Created**: 2026-12-21
**Decision**: Implement the requested path-first sidebar and automatic paging for [issue #276](https://github.com/workhold/doca/issues/276).

## Scope

Doca 0.3.31 (79f70204) Web and bundled desktop share the paged library sidebar. The existing path can disappear during navigation and its ancestor branches require manual paging. This changes observable client behavior within the existing directory contract. The native mobile screen and destination picker are outside this sidebar.

## Acceptance

- **AC-001**: On direct document entry, display the ancestor chain and selected row before sibling pages arrive. Keep the selection in view as preceding rows arrive, without overriding a subsequent user scroll.
- **AC-002**: Automatically follow cursors for roots and reachable expanded branches in tree order, without a more button or duplicate rows. Skip collapsed subtrees, stop pending work on collapse and resume on expansion. Allow explicit retry on failure.
- **AC-003**: Switching to a loaded document keeps siblings and expanded branches. Refresh and reconnect revalidate visible branches in place. Scope changes and access denial prevent stale results from restoring removed rows.
- **AC-004**: Compare the rendered document IDs, parent IDs, titles and order against the isolated database for the expected expansion state. Check every document after full expansion, including equal sort keys, exact page boundaries, nested continuations, restored expansion, retry and refresh after moving a branch's only child. Correct any sidebar omissions or stale rows found by these checks.

## Contracts and compatibility

Update the [directory behavior](../../docs/large-list-audit.md). Existing tree, path, access checks, bootstrap capability negotiation, whole-tree requests and session storage formats require no changes. No new compatibility behavior or data conversion.

## Design

Seed the paged directory with authorized path rows and expand the selected path before filling reachable branches. Merge by ID, keep prior results visible while refreshing, and use abortable requests. Adjust only the tree scroll container when rows appear above the selection. Prefer refreshed locations over pending branch entries and discard stale children when their parent becomes a leaf.

## Tasks

- [x] T001 Resolve and position the selected path in the Web tree (AC-001, AC-003).
- [x] T002 Automatically fill visible branches and preserve collapse, retry and invalidation behavior (AC-002, AC-003).
- [x] T003 Update the directory contract and exercise isolated browser scenarios and repository checks (AC-001, AC-002, AC-003).
- [x] T004 Extend browser verification to compare each row to a database-derived outline and resolve completeness issues (AC-004).

## Validation

**Result**: passed

Local Web production build on 2026-12-21 using Node.js 26.0.0, pnpm 11.25.0 and isolated in-memory SQLite data. The browser fixture uses synthetic documents. Packaged desktop, native mobile and deployment were outside this run.

Both Chromium and WebKit passed the following checks.

- AC-001 — With sibling responses held, the tree showed exactly the three path rows. The selected row stayed in the viewport as the first and second pages arrived. Refresh preserved a user scroll position of 1,300 px.
- AC-002 — The tree automatically filled 105 siblings without a more button. A collapsed sibling received no child requests. Collapsing during continuation stopped the read. Expanding restarted it and retry recovered from an injected failure. Refresh with the selected branch collapsed requested only the root and the other expanded branch.
- AC-003 — All 110 rows remained across navigation to a continuation and a root with zero new page requests. Policy invalidation, reconnect and creation kept the continuation. Revoking library access removed all rows and the independently shared document remained readable. The revocation fixture waits for the initial sibling pages since the selected row now appears earlier.
- AC-004 — A separate SQL query supplied the expected rows. Chromium and WebKit matched the ID, parent ID, title and order of 806 rows on entry, 1,508 after expanding all branches and 1,004 after collapsing the deep subtree. Switching documents, expanding again and reloading restored the complete outline. The fixture used tied sort fields, repeated titles and branches with 99, 100, 101, 200 and 201 siblings.
- AC-004 — At `07d113b2` a delayed source branch could keep its only child in the old position after the refreshed root listed the move. The corrected build displayed all 1,508 rows in their expected locations with the source request held. A subsequent refresh grew one branch from 100 to 101 documents and shrank another from 101 to 100. All 1,508 rows still matched the updated database with zero missing or duplicate IDs.

Passed `pnpm typecheck`, `pnpm build`, `pnpm exec vitest run tests/library-directory.test.ts tests/library-tree.test.ts tests/tree-order.test.ts` (22 passed), `pnpm exec tsx scripts/qa-library-sidebar-refresh.mts` with the default Chromium engine and with the `webkit` argument, `pnpm sdd:check` and `pnpm docs:check`. Raw browser results stay under `artifacts/verification/issue-276/`.
