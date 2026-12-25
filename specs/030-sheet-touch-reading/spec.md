# Spreadsheets on touch screens open for reading

**Level**: standard
**Status**: implemented
**Created**: 2026-11-30
**Decision**: A spreadsheet opened on a touch screen is read first, and the soft keyboard stays down while the reader taps and swipes. A reader who may edit double-taps one cell to edit it, and the sheet is read again when that edit ends.

## Scope

On the 0.3.1 source baseline at `fcb49e0`, every document opens in edit mode, and in a spreadsheet the editor keeps a hidden text input focused whenever the grid is pressed. On an Android phone running Chrome 124 this raised the system keyboard when the document opened, on every tap on a cell, and again after the reader closed the keyboard and tapped once more. Switching the page to reading did not lower it, because the hidden input holds focus in reading too.

Change what a spreadsheet opens in on a touch screen, keep the hidden input from raising the keyboard while the sheet is read, and add the double tap that edits one cell. The reader's own choice from the mode switch always wins, and the choice still belongs to one document in one session.

Outside the change: documents of other formats, devices with a fine pointer (a desktop window of any width), the permission rules, the editor package and its version, the server, stored data, the comment composer and every other text field of the page.

## Acceptance

- **AC-001**: A spreadsheet opened on a touch screen, whose primary pointer is coarse, starts in reading mode, also for a reader who may edit. A spreadsheet on a device with a fine pointer, and every other document format on any device, starts in edit mode as before. A reader without edit permission reads in every case.
- **AC-002**: While a spreadsheet is read on a touch screen, a tap on a cell and a one-finger drag raise no soft keyboard, and no text input of the sheet's own editor keeps focus after the touch. A press on a field of the editor itself, and every field of the page outside the sheet, keeps its focus and its keyboard.
- **AC-003**: In reading on a touch screen, a reader who may edit starts editing one cell by tapping it twice, within 400 milliseconds and 24 CSS pixels of the first tap. The second tap is not handed to the editor, so the editor does not see its own double click twice. Two taps on different cells, a tap after a drag, and a drag that begins as the second tap are not a double tap.
- **AC-004**: When that edit ends, by committing it or by cancelling it, the document returns to reading and the soft keyboard goes down. An edit the reader opened by choosing edit mode from the switch is never closed this way. A double tap that opens no editor leaves the document in reading.
- **AC-005**: A reader without edit permission cannot start an edit by double tap. Choosing the mode from the switch still works, in reading and in edit, in the Chinese and the English interface, and a one-finger drag still pans the sheet exactly as in the earlier release.
- **AC-006**: The comment composer and the other fields of the host keep their keyboard in reading: a tap on the composer with the keyboard down raises it.
- **AC-007**: The decision logic is covered by unit tests, and the typecheck passes.

## Architecture and contracts

The web app only: [document mode](../../apps/web/src/features/documents/document-mode.tsx) gains the opening mode, the [spreadsheet page](../../apps/web/src/features/documents/spreadsheet-editor.tsx) wires the touch behaviour, and four helpers are new or extended — the [touch-screen test](../../apps/web/src/features/documents/touch-screen.ts), the [keyboard guard](https://github.com/workhold/doca/blob/8ec81630398c337a60bf96692015be217b1ff7b4/apps/web/src/features/documents/sheet-keyboard-guard.ts), the [double tap pairing](https://github.com/workhold/doca/blob/8ec81630398c337a60bf96692015be217b1ff7b4/apps/web/src/features/documents/sheet-double-tap.ts) and the [quick edit](../../apps/web/src/features/documents/sheet-quick-edit.ts), next to the [one-finger pan](https://github.com/workhold/doca/blob/8ec81630398c337a60bf96692015be217b1ff7b4/apps/web/src/features/documents/sheet-touch-pan.ts) of the previous change.

The editor is used through its public handle only: `onCellEditChange` for the end of an edit, `getRuntime().univerAPI` to open the selected cell with the engine's own `sheet.operation.set-cell-edit-visible` operation, the one its double click runs. No SDK, HTTP, database, credential or deployment interface changes, and `@smartdoca/sheet` stays at 0.2.21 untouched. The [editor integration contract](../../docs/editor-integration.md) is unchanged: the page still decides permission, and the package still only edits when the page says it may.

## Compatibility decision

None. The opening mode is in-memory state of the page: nothing is written, read back, converted or migrated, and no earlier build stored a mode. The existing document-mode choice stays what it was, a session-local preference per document. There is no old format to read.

## Design

A page asks the document which mode it opens in. `useDocumentModeState` keeps the reader's choice per document and falls back to an opening mode until a choice exists; the opening mode is read for the format and the device once, as the page loads, so it cannot flip while a document is open. Permission is applied afterwards as before, so a reader never gains rights from the opening mode.

The soft keyboard comes from the hidden input the engine keeps focused. The keyboard guard decides, per focus, whether the reader asked for it: focus on a text input of the sheet's editor is kept only when the press that led to it began on that very input, and any other focus there is given up at once. It runs only while the sheet is read on a touch screen, so a mouse and a hardware keyboard keep the engine's shortcuts, and the host's own fields outside the editor are never touched.

The double tap is decided in capture phase, before the engine. The first tap passes through unchanged and selects the cell. A second press that lands close to it in time and place is held back from the engine, which would otherwise take the pair for its own double click while the workbook is still read only; if it turns into a drag it becomes the pan, measured from where the finger began. When it lifts as a tap, the page switches to edit mode first, synchronously, then opens the selected cell with the engine's operation. The quick edit remembers that it opened the edit: only the end event of that edit returns the document to reading, and an engine that opens nothing returns it at once.

## Tasks

- [x] T001 Opening mode by format and device, and the mode state that falls back to it (AC-001, AC-005, AC-007).
- [x] T002 Keyboard guard for the hidden input while a sheet is read on a touch screen (AC-002, AC-006, AC-007).
- [x] T003 Double tap pairing and the touch listener, keeping the earlier one-finger pan (AC-003, AC-005, AC-007).
- [x] T004 Quick edit opening one cell and returning to reading when it ends (AC-003, AC-004, AC-007).
- [x] T005 Verification on an Android emulator image driven with system touches (AC-001 to AC-006).

## Validation

**Result**: partial

Unit tests: `tests/document-mode-touch.test.ts`, `tests/sheet-keyboard-guard.test.ts`, `tests/sheet-double-tap.test.ts`, `tests/sheet-touch-gestures.test.ts`, `tests/sheet-quick-edit.test.ts` and the existing `tests/sheet-touch-pan.test.ts` and `tests/document-mode.test.ts` pass, 43 tests in 7 files, and `pnpm typecheck` exits 0 (AC-007). The tests run in jsdom, which has no PointerEvent; `tests/support/pointer-event.ts` supplies a shim for the fields the listeners read.

Verified on the branch build against a disposable copy of test data, in the Chrome 124 of an Android 15 emulator (arm64 Google APIs image, Pixel 6 profile, 1080 by 2400 at 420 dpi), reached over the debugging socket, with every touch sent as a system input event and the keyboard read from the Android input-method service, not from the page. The touch offset of the browser toolbar was measured from one real touch before the run.

AC-001, AC-002: the document opened in reading with the keyboard down, and a tap on a cell and a one-finger drag left it down, before and after choosing reading from the switch. On the earlier release the same steps opened in edit with the keyboard up, and closing it with the back key then tapping a cell raised it again.

AC-003, AC-004: two taps on one cell moved the page to edit mode with the cell open and the keyboard up; a tap on another cell after closing the keyboard committed the edit, and the page was in reading with the keyboard down, and a following tap and drag raised nothing. Cancelling an open edit was exercised in the unit tests only.

AC-006: with the keyboard closed, a tap on the comment composer raised it again.

AC-005: covered by the unit tests only. A reader-role account was not used on a device, and the switch was driven by changing its value, not by touching it.

Not verified: an iPhone or Safari, another Android browser or keyboard, a physical phone, an Android system older than 15, a stylus or a hardware keyboard on a touch device, a double tap while the document is still loading, and a committed edit's content reaching a second client. The run used a single test account on a test copy of data, so remote selections and presence were not exercised. Nothing here is a statement about the live site.
