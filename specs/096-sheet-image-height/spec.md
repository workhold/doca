# In-cell image height in online spreadsheets

**Level**: standard
**Status**: verified
**Created**: 2026-12-24
**Decision**: The user requested automatic growth with a maximum. Use 120 CSS pixels for image-driven height at 100% zoom. This is a display change within the existing editor runtime.

## Scope

In live Web spreadsheets and their read-only previews, let inline images enlarge automatically sized rows. Sheet 0.2.24 fits single pictures to the existing row before measuring them. Respect explicit fixed row heights, column widths, floating images and other cells' text. No new settings or storage.

## Acceptance

- **AC-001**: A committed inline image in an automatic row grows the row to show its aspect ratio at the available column width, up to 120 px. Small height requirements do not reduce the default row height.
- **AC-002**: A taller manual row, fixed sizes, other rows, ordinary text, attachments and floating objects keep native sizing. Text elsewhere in the row can require more than 120 px.
- **AC-003**: Undo, redo, remote application and reopening remeasure without extra content transactions. Changing sheets and disposing the view do not leak handlers.

## Architecture and contracts

Use the [installed Sheet runtime](../../docs/editor-integration.md) and its derived row measurement events. Keep native undo, [collaboration](../../docs/collaboration-sdk-contract.md), permissions and asset handling in their current paths.

## Compatibility decision

None. Measure the current inline drawing in view coordinates only. No historical reader, conversion, new field, default dimension, authored row size or schema 6 change.

## Design

Use the public Sheet facade to adjust the automatic height cache only. Compute an image-only cell's proportional height from its column and drawing ratio. For mixed inline content use the engine's layout. Keep manual sizes under user control.

## Tasks

- [x] T001 Add image measurement and sizing boundaries in the Web sheet view (AC-001, AC-002).
- [x] T002 Bind measurement to the mounted spreadsheet and previews (AC-003).
- [x] T003 Check isolated images, native height, undo and replay (AC-001, AC-002, AC-003).

## Validation

**Result**: passed

Local checks on Doca 0.3.36 with @smartdoca/sheet 0.2.24 and Univer 0.25.1. Raw browser output is under `artifacts/verification/sheet-image-height/`.

- AC-001, AC-002, AC-003. `pnpm exec vitest run tests/sheet-*.test.ts tests/history-surface-diff.test.ts tests/document-image-preview.test.ts` passed all 90 tests across 14 files. The new tests cover the height calculation, fixed rows, taller neighbouring text, detached drawings, cache command scope and listener cleanup.
- AC-001, AC-002. Chrome 159 mounted the installed editor with the Web measurement hook, an isolated workbook and an in-memory image adapter. Before the change an 80 × 240 file measured 23 px in an 87.12 px column. The new height was 120 px. A 400 × 200 file measured 45 px, two 48 px inline images on a line measured 50 px, and a fixed 160 px row stayed 160 px.
- AC-003. A second read-only browser page applied the local updates directly and matched the first page. Undo restored 21.78 px and redo restored 120 px. The receiver and a reopened checkpoint produced zero local updates. A second worksheet measured 45 px and switching back preserved the first worksheet's measurements. After selection, scrolling and viewport resize, local write counts on all three pages stayed at 8, 0 and 0 over 60 seconds.
- `pnpm typecheck` and `pnpm sdd:check` passed. The Web Vite build passed with a large chunk warning. The browser harness exercised the installed editor and hook. It did not exercise the production asset service or network transport. No deployment.
