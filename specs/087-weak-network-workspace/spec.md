# Workspace reads on slow connections

**Level**: standard
**Status**: verified
**Created**: 2026-12-22
**Decision**: Investigate weak-network behavior and improve reproducible Web interactions. These are observable request and UI changes within the current Web client.

## Scope

Doca 0.3.23 working tree at dfcaa1e8. Exercise document and library listings, global search and the file browser. Exclude writes, authentication, collaborative editing, offline storage, plugin APIs and native clients. Update the [Web guide](../../docs/document-experience.md).

## Acceptance

- **AC-001**: Failed list reads stop showing loading, keep filters and allow retry. A failed next page retains its rows and cursor. A changed filter never shows the preceding filter's results.
- **AC-002**: Document and file search results appear independently. A slow or failed source leaves successful hits usable, with visible progress or source-specific failure. A changed query, tab or attempt invalidates previous pagination and errors. When submitting a retry disables the focused button, keep focus in the search dialog so Escape still closes it.
- **AC-003**: A folder status refresh taking over two seconds can complete. Polls do not overlap or supersede a foreground read. Leaving a folder invalidates the old request and polling stops after processing finishes.
- **AC-004**: Stalled listing, current-folder and keyword search reads have bounded waits and can recover. Cancelling a superseded read shows no failure. No mutation or AI request is automatically replayed.

## Design

Keep individual request lifetimes in the owning effects. Separate read failures from action feedback. Use the current Web timeout utility on scoped GETs with a 15-second deadline, allowing a longer wait than the 10-second document opening deadline. Leave the timing of model-backed searches unchanged. Preserve existing result grouping and server pagination.

## Compatibility decision

No compatibility behavior, persisted data, permissions, API or SDK changes. The current timeout utility already handles Chromium 109 cancellation and signal composition. Its implementation is outside this change.

## Tasks

- [x] T001 Reproduce slow and failing reads in an isolated browser fixture. (AC-001, AC-002, AC-003, AC-004)
- [x] T002 Implement list recovery, independent search with keyboard focus retained on retry and non-overlapping file refresh. (AC-001, AC-002, AC-003, AC-004)
- [x] T003 Document behavior and verify the Web build, regressions and project checks. (AC-001, AC-002, AC-003, AC-004)

## Validation

**Result**: passed

On 2026-12-22, the [browser fixture](../../scripts/qa-weak-network.mts) ran against production Web builds with in-memory SQLite, a synthetic account and document, and controlled HTTP responses in Chrome 159.0.8154.112. The baseline used the working tree before this change. The comparison used the updated working tree and a separate snapshot of local origin/main 227dfcf1 (0.3.33) with the same Web changes.

- AC-001 and AC-004. A connection reset left the original document list loading without a retry. The updated views offered retry, recovered a failed second page without losing the first and kept the Owned tab selected after a stalled request reached the 15-second deadline. The browser checked document rows. Libraries share the same list code.
- AC-002. Before the change, successful document hits were hidden while the file response was withheld and after it returned HTTP 503. Both checks now show the document. [Component tests](../../tests/search-navigation.test.ts) cover the opposite order and late page success and failure after switching tabs without changing the query text.
- AC-003. With a pending file followed by 2.6-second responses, seven seconds produced four folder reads including the initial one, peak concurrency two, and a pending badge on the baseline. Both updated builds showed completion with two reads, peak concurrency one. A foreground refresh completed without an overlapping poll. Leaving the page cancelled an in-flight read without an error notice.
- AC-002 and AC-004. Both builds timed out a current folder read and both keyword requests while the search dialog was open. Retrying the same query returned the hit, kept input focus and allowed Escape to close the dialog. The folder refresh then recovered without a page reload. The first run exposed focus loss on button disable and the final runs verified the correction.

The working tree passed pnpm typecheck, Vite production build, pnpm sdd:check, pnpm docs:check and 207 Vitest cases in 18 files covering search, files, workspace, request cancellation and translation coverage. Evidence is under `artifacts/verification/weak-network/`. These are local controlled failures, without native device, real provider, collaborative editing or production network testing.
