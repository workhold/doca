# Validation for [Office shortcuts](spec.md)

**Result**: passed

## Host integration after #291

2026-12-22, macOS, Node 24.15, 0.3.33 with main at f6d785d5 and the PR changes. Browser checks used headless Chrome, a production Web build and isolated SQLite documents.

- AC-001, AC-003, AC-008, AC-009. `node --import tsx scripts/qa-rich-snapshot.mts` passed. Two sessions exercised Ctrl and Command saves, delayed acknowledgement, composition, duplicate requests, table cell contents in history, focus, disconnection, rejected snapshot requests, explicit retry and reading mode.
- AC-001, AC-002, AC-003, AC-005, AC-006, AC-007, AC-009. The sheet fixture passed with the flags in Original save checks. It verified cell and formula saves, reload, pending and confirmed states, read-only guards, fill, history, links, replace and help.
- AC-004, AC-005, AC-006, AC-007. `node --import tsx scripts/qa-office-shortcuts.mts` passed including Chinese composition and undo order, reload, links and alignment, slide operations and contextual help in all five formats. AC-009. Inspected title feedback and the narrow layout at 390 CSS pixels.
- AC-001 through AC-009. Vitest passed 264 tests in 20 files. One Redis integration case was skipped without a test Redis URL. TypeScript, production build, SDD tooling tests, SDD and documentation checks passed.

Composition and keyboard events used Chrome DevTools Protocol. This run excludes physical keyboards and OS input methods, Windows, other browsers and deployed sites. The Windows results below cover the earlier PR revision.

## Combined Office shortcut checks

2026-12-22, Windows, Node 26.13.0, host 0.3.33 plus this change. Browser checks ran in headless Chrome against a production build and temporary documents in isolated SQLite.

- AC-001–AC-007. Vitest passed 63 tests in 10 suites covering the save shortcut, rich editor session, Office shortcuts, find composition, Markdown paste, sheet keyboard guard, sheet quick edit, document integration, update outbox and i18n.
- AC-004. The [two-replica regression](../../tests/rich-editor-session.test.ts) verified local IME undo/redo, peer edits in the same block and no remote echo. The [browser regression](../../scripts/qa-office-shortcuts.mts) exercised initial Chinese composition, a second composition after redo, save, undo, reload and a new history. Additional local probes checked the toolbar, immediate and delayed undo, mixed Latin/Chinese and undo order after Enter. The Chrome DevTools Protocol supplied composition events.
- AC-005, AC-006, AC-007. The browser regression also checked find/replace and focus return, links, paragraph alignment, slide insertion from the stage and thumbnails, duplicate slide, thumbnail undo/redo and help. The [sheet fixture](../../scripts/qa-sheet-edit-freeze.mts) ran with the flags below and verified both fill directions, history, links, replace and help alongside AC-001, AC-002 and AC-003. Separate probes issued Ctrl+H before the provider registered and verified opening on readiness or cancellation by Escape.
- TypeScript, production Web build, docs checks and SDD PR event check passed. The SDD check used the staged Git LF bytes.

Physical keyboards and OS input methods, other browsers, deployed sites and every native clipboard or formatting command were outside this run. Toolbar-driven commands depend on the pinned editors' embedded controls. Recheck them on package updates.

## Original save checks

2026-12-22, Windows, Node 26.13.0, 0.3.33 plus local changes, Sheet 0.2.24. All browser checks used a production Web build, headless Chrome, isolated SQLite and synthetic documents.

- AC-001 and AC-003 passed in [shortcut tests](../../tests/document-save-shortcut.test.ts) for Ctrl, Meta, modifiers, repeat, composition, cleanup, pending drafts, rejected edits, permissions and live feedback. Vitest passed 24 tests across this suite, sheet quick edit, keyboard guard, update outbox and document integration.
- AC-002 and AC-003 passed in [the native sheet fixture](../../scripts/qa-sheet-edit-freeze.mts) with DOCA_QA_BUILT_WEB=1, DOCA_QA_CASES=second-row and DOCA_QA_SAVE_SHORTCUT=1. Ctrl+S submitted text and a formula without Enter. Reload retained both. The fixture gated ACK delivery, checked the pending and confirmed messages and found no additional writes on clean or read-only saves.
- A local browser probe confirmed cancellation and no clean writes in all five editors and offline sheet submission followed by sync on reconnect. Evidence is in artifacts/verification/document-save-shortcut/. Active canvas and slide drafts, physical macOS keyboards and deployed sites were not exercised.
- TypeScript, Vite production build and documentation checks passed. The pinned Spec Kit files have CRLF in this Windows checkout. The SDD check used their unchanged Git LF bytes and the working specification.
