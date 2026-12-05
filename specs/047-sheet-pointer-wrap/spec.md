# Spreadsheet context menu and line breaks

**Level**: standard
**Status**: verified
**Created**: 2026-12-05
**Decision**: Fix the grid highlight on right-click and make the toolbar's line-break action available during cell text editing.

## Scope

WebKit selects the grid canvas as a browser element when a context menu opens. The sheet selection still points to the clicked row, while the browser tints the entire canvas. In the two-row toolbar, the Wrap button becomes disabled during cell editing. Publish the editor fixes as Sheet 0.2.22 and integrate that npm release into Doca 0.3.13.

## Acceptance

- **AC-001**: Right-clicking a row header, column header or cell opens its menu. The browser selection excludes the grid canvas and the sheet shows the intended range.
- **AC-002**: Clicking New line in a text draft inserts a break at the caret, keeps the draft open and allows text entry, undo and commit. The committed text retains the break after reopening.
- **AC-003**: Outside a draft, Wrap text still toggles the selected cells' automatic wrapping. A formula draft and a read-only workbook cannot use the new action.
- **AC-004**: Doca locks the published Sheet 0.2.22 artifact. The installed package exposes the existing interfaces, model schema and session protocol and passes the browser checks above.

## Architecture and contracts

Keep the fixes in the Sheet package and integrate the official `@smartdoca/sheet` 0.2.22 artifact in Doca. The [editor integration contract](../../docs/editor-integration.md) places grid rendering and editing commands in the editor.

## Compatibility decision

No compatibility decision is required. The patch excludes the canvas from browser selection and calls the existing draft command used by keyboard shortcuts. Content uses the current cell format and commit path.

## Design

Apply browser selection styling to the main grid canvas. In a text draft, display a localized New line button in the Wrap text slot and dispatch the engine's existing line-break command. The command uses the current draft and its text selection. Guard the click while an IME composition is active.

## Tasks

- [x] T001 Scope browser selection styling to the spreadsheet grid canvas (AC-001).
- [x] T002 Wire the toolbar to the native draft command and localized labels (AC-002, AC-003).
- [x] T003 Verify the context menu and draft editing in isolated browser sessions (AC-001, AC-002, AC-003).
- [x] T004 Verify the npm artifact and its Doca integration (AC-001, AC-002, AC-003, AC-004).

## Validation

**Result**: passed

- AC-001 passed in Chrome and Playwright WebKit against the Doca 0.3.13 production build. Right-clicking a row, column or cell opened its menu, selected the corresponding range and left the grid outside the browser selection. Menu interactions generated no content writes.
- AC-002 passed in both browsers. Clicking the toolbar at a chosen caret position inserted a break and allowed undo, redo and further typing. Enter committed the cell and reloading retained the multiline value.
- AC-003 passed in both browsers. The toolbar toggled automatic wrapping in both directions outside the draft. A formula draft disabled the text action and reading mode kept cell editing closed.
- AC-004 passed with the [published Sheet 0.2.22 package](https://github.com/smartdoca/sheet/releases/tag/v0.2.22). The frozen lockfile install downloaded the registry artifact and its files matched the package used in the browser runs. The export map and dependencies match 0.2.21. The model, Yjs, XLSX and preferences runtimes match byte for byte. Public type changes are limited to the localized toolbar label and generated declaration ordering and filenames.

The reusable check is [the sheet browser QA script](../../scripts/qa-sheet-edit-freeze.mts) with `DOCA_QA_POINTER_WRAP=1`. Chrome also passed five frozen-pane cases. Seven Doca test files passed all 39 tests, and the Sheet build passed 187 source tests with one skipped. Doca and mobile type checking, the Web build, and the frozen install with supply-chain verification all passed.
