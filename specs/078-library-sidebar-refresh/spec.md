# Keep the paged library sidebar stable during refresh

**Level**: standard

**Status**: verified

**Created**: 2026-12-19

**Decision**: Fix the Web sidebar regression reported in [issue #237](https://github.com/workhold/doca/issues/237#issuecomment-7862435253) and release the fix.

## Scope

Doca 0.3.26 introduced a paged directory whose rows are discarded on every global refresh. In the persistent sidebar on Web and bundled desktop, the delayed refresh after opening a document, a policy event, or returning online can reset scroll, discard continuation pages and reissue branch requests. The change concerns rendering and refreshing an already authorized directory through the existing API.

## Acceptance

- **AC-001**: Opening an already loaded document in the same library updates selection without re-requesting the loaded sidebar branches, including after the delayed document refresh. Expansion, continuation pages and scroll position remain available.
- **AC-002**: Policy invalidation revalidates cached directory pages in place. Pages use freshly issued cursors and update successfully revalidated rows together per branch. An access denial removes affected rows, including path-only rows if the root is denied. Closing, switching library or switching account discards the relevant work and its results.
- **AC-003**: A brief browser outage while reading a loaded document preserves the directory and scroll. Returning online revalidates it once. A WebSocket-only reconnect with working HTTP does not reset the sidebar. Directory mutations still refresh the affected results.

## Contracts and compatibility

The [directory contract](../../docs/large-list-audit.md) documents the client refresh behavior. This does not change the API, capability selection, legacy requests, permissions, session storage format or persistent data. The host continues to authorize every read.

## Design

Keep directory invalidation separate from the delayed document refresh and detail retry. Revalidate the existing page range per branch while keeping the mounted sidebar and its scroll container. Cancel superseded reads and preserve an already resolved selection path while checking it again against the server.

## Tasks

- [x] T001 Scope sidebar invalidation and preserve the mounted paged tree during a brief outage (AC-001, AC-003).
- [x] T002 Revalidate loaded page ranges and selected paths, including error and cancellation handling (AC-002, AC-003).
- [x] T003 Reproduce the baseline and verify the release with isolated browser data and repository checks (AC-001–AC-003).

## Validation

**Result**: passed

Verified the local Web scope on 2026-12-19.

| Acceptance | Evidence |
| --- | --- |
| AC-001 | The 0.3.26 and 0.3.29 baseline runs discarded five continuation rows and re-requested three branches about 1.6 seconds after navigation. The 0.3.30 production Web build kept all 110 rows and requested zero directory pages on the same switch in Chromium and WebKit. |
| AC-002 | Both engines preserved the 1,300 px scroll position and the continuation page across a real policy event, then displayed the updated title from that page. A second, separately signed-in reader lost the outline after its library grant was revoked, while its directly shared document stayed readable. Scope changes unmount the keyed directory and cancel outstanding requests. |
| AC-003 | Both engines preserved the tree while offline and revalidated the four loaded pages after going back online. A WebSocket-only reconnect sent zero directory queries. Creating a Markdown document from a sidebar branch displayed the new child and kept the preloaded continuation page. |

Node.js 26.0.0 and pnpm 11.25.0, with isolated SQLite and synthetic documents. Ran `pnpm typecheck`, `pnpm build`, `pnpm sdd:check`, `pnpm docs:check`, `pnpm exec vitest run tests/library-directory.test.ts tests/library-tree.test.ts tests/tree-order.test.ts` (22 passed), and `pnpm exec tsx scripts/qa-library-sidebar-refresh.mts` in both engines. Raw run output stays under `artifacts/verification/issue-237-sidebar-refresh/`. Packaged desktop and registry publication are verified separately from these browser runs.
