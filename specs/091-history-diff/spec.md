# Compare two retained document snapshots

**Level**: standard
**Status**: verified
**Created**: 2026-12-23
**Decision**: Implement the comparison requested in [discussion 296](https://github.com/workhold/doca/discussions/296). Keep automatic saving and snapshot creation unchanged. This is a Web history UI feature within the existing read boundary.

## Scope

Doca 0.3.34 Web history already lists and previews retained snapshots. Let a reader with history access select two, see what changed and inspect the original snapshots. Exclude changes to native apps, collaboration, storage, retention, permissions, restore and public APIs.

## Acceptance

- **AC-001**: Select exactly two distinct snapshots, including across pages. Show the older first regardless of click order, identify both by author, title and time, and allow changing the selection after closing. Single preview and manual save remain available.
- **AC-002**: Highlight text additions and deletions in rich text and Markdown source, with line numbers, local context, inline changes and clear unchanged and large-input states. Preserve Unicode and whitespace. Distinguish equal text from equal formatting or attachments.
- **AC-003**: Offer paired read-only originals using existing previews for all five formats. Spreadsheets, canvas and slides also show structured changes as detailed below. Show no restore action in comparison.
- **AC-004**: Use existing authorized reads. A failed, closed or superseded comparison must never display a partial or stale pair or change content. Support the eight host locales, narrow layouts and dark mode.
- **AC-005**: Compare populated sheet cells by stable row and column IDs, canvas objects by ID and presentation pages and elements by ID. Report additions, deletions and modifications, including content, positions and style edits. Inserting a sibling must not flag an unchanged item solely because its index shifted.
- **AC-006**: Selecting a change reveals it in each applicable read-only preview. Use only the existing SDK view methods and temporary highlights. Keep the original previews available when matching cannot be completed. A comparison must not create comments or edit a snapshot.

## Design

Select by snapshot ID in the paginated history list. Read both snapshots together on demand, cancel outstanding reads on dismissal or replacement and use list order to break ties. Compare the server's text projections locally with bounded line and character diffs. Render literal strings, omit long unchanged spans and let readers switch to the complete original views. Reuse the current preview components with each snapshot's own data.

The follow-up expands comparison to the three structured previews. Use the already mounted read-only models and exported view APIs of Sheet 0.2.24, Canvas 0.5.24 and Slides 0.3.0-alpha.8. Compare only within the same lineage. Limit indexing and page the results. Exclude arbitrary plugin state, unsupported workbook properties, asset bytes and permanent markers. This stays a standard Web presentation change without new SDK, collaboration or persistence behavior.

## Contracts and compatibility

Update [document behavior](../../docs/document-experience.md#history-and-restore). Use the current list and version GETs from the [history service](../../packages/core/src/modules/history/service.ts) unchanged. No new compatibility behavior. The UI consumes current responses without reading persisted formats, adapting codecs, restoring live content or changing existing archive and recovery handling.

## Tasks

- [x] T001 Add selection and paired reads in Web document history (AC-001, AC-004).
- [x] T002 Render bounded text differences and paired originals (AC-002, AC-003).
- [x] T003 Localize, document and verify with isolated data (AC-001, AC-002, AC-003, AC-004).
- [x] T004 Index structured preview data and present localized differences (AC-003, AC-005).
- [x] T005 Wire read-only reveal and verify representative changes with synthetic snapshots (AC-004, AC-005, AC-006).

## Validation

**Result**: passed

### Initial text and preview verification

Local verification on 2026-12-23 used Node 24.15.0, pnpm 11.25.0, the Vite production Web build, headless Chrome and isolated SQLite. The [browser exercise](../../scripts/qa-history-diff.mts) ran with `pnpm exec tsx scripts/qa-history-diff.mts artifacts/verification/history-diff/web`.

- **AC-001** passed. The browser selected the newest snapshot and an archived snapshot on page two, checked the two-item limit and clearing, reopened a single preview with restore available and saved a manual snapshot.
- **AC-002** passed. [Diff tests](../../tests/history-diff.test.ts) cover Chinese, joined emoji, combining marks, blank lines, trailing whitespace, line alignment, omitted context and input bounds. Chrome showed the earlier deletion and later insertion, plus an added Markdown line and a separate unchanged-text result. Beyond 2,000,000 combined UTF-16 units, 50,000 lines per side or the line search budget, readers get original previews. Inline highlighting can stop earlier while line changes remain visible.
- **AC-003** passed. Both originals rendered in all five formats without a comparison restore action. The initial run checked rendering of the three structured formats before the follow-up below.
- **AC-004** passed. A simulated missing version showed an error without a partial result. Retry succeeded and a delayed response after closing did not replace a different pair. Comparison left document sequence, recent and archived counts and outgoing update counts unchanged. Chinese UI and narrow dark-mode text diff were checked in Chrome. Catalog checks covered all eight locales.

`pnpm typecheck`, Web build, `pnpm docs:check`, `pnpm sdd:check` and `git diff --check` passed. Eleven Vitest files covering comparison, history storage and retention, document integration, shortcuts, permissions, module boundaries and i18n passed 114 tests. One PostgreSQL concurrent write and permission revocation test was skipped without a configured PostgreSQL test URL. No native-device run or deployment. Local logs and screenshots are under `artifacts/verification/history-diff/`.


### Structured comparison verification

The 2026-12-23 follow-up ran the same production Web browser exercise with edited snapshots for all three structured formats. The fixture waits for the retained set of 20 recent and 81 archived Markdown snapshots before testing the page boundary. A concurrent retention worker can finish a batch independently of the fixture.

- **AC-001**, **AC-002**, **AC-003**, **AC-004** passed again in Chrome. All five formats retained their original sequences and snapshot counts throughout comparison, with zero outgoing content updates and zero comment rows.
- **AC-005** passed in the [structured comparison tests](../../tests/history-surface-diff.test.ts). The tests cover cell identity after row movement, formula source versus cached values, direct style changes, worksheet rename, nested and reordered shapes, page insertion, changed and removed text elements and missing or duplicate identities. A single changed coordinate is enough to report a move.
- **AC-006** passed. Chrome showed the value change at B2 from 32 to 56, then scrolled both snapshots to the newly populated C41. Canvas displayed a moved rectangle, a deletion and an insertion. Slides displayed a new second slide and highlighted its inserted text box. The markers exist only in preview view state.

The structured index is limited to 25,000 entries per side. Different epochs, missing identities and exceeded limits leave both previews available without automatic marking. Matching uses projected cells and selected worksheet properties, scene nodes, slide metadata and elements. It does not cover arbitrary workbook filters, floating sheet objects, deck-wide settings, media byte comparisons or all plugin data. Cell moves that preserve identity and content are not counted as value edits. Hidden content may not be visible in the native view.

The expanded local run passed 143 Vitest cases across 16 files with the same PostgreSQL-only skip. Type checking, production Web build, documentation, SDD and whitespace checks passed. Evidence is local to this checkout.
