# Save the open document from the keyboard

**Level**: standard
**Status**: verified
**Created**: 2026-12-22
**Decision**: The user reported that Ctrl+S opens the browser's Save Page dialog in an online spreadsheet. This is a Web keyboard interaction within existing editor and save boundaries.

## Scope

Handle Ctrl+S and Command+S in the five live document editors on the 0.3.33 Web baseline. Leave file previews, library pages, export and history actions alone.

## Acceptance

- **AC-001**: The mounted editor cancels the browser save action for Ctrl+S and Command+S. Other shortcuts, composition and navigation away retain their existing behavior. Holding the keys does not repeatedly commit.
- **AC-002**: An editable sheet submits the active cell or formula without requiring Enter. A subsequent open shows the saved value. Canvas and slides finish pending edits through their existing handles. Rich text and Markdown use their ongoing automatic saves.
- **AC-003**: Show current sync feedback without inventing a successful save. Reading and blocked states cannot commit. Repeated saves of unchanged content produce no document updates.

## Design

Scope a capture listener and short-lived feedback to each mounted editor. Finish native drafts before displaying the live status. For offline sheet, canvas and slide edits, distinguish a pending local write from a completed local save. Follow the host's [save state](../../docs/collaboration-sdk-contract.md) and [editor integration](../../docs/editor-integration.md). Sheet 0.2.24 exposes the Univer runtime and its standalone save method rejects collaborative use.

## Compatibility decision

No change to stored data, editor dependencies, SDK, API, permissions, collaboration protocol or compatibility behavior.

## Tasks

- [x] T001 Wire the shared shortcut and feedback into the Web document editors. AC-001, AC-002, AC-003.
- [x] T002 Verify keyboard handling and save feedback in tests and exercise a temporary spreadsheet in a browser. AC-001, AC-002, AC-003.

## Validation

**Result**: passed

2026-12-22, Windows, Node 26.13.0, 0.3.33 plus local changes, Sheet 0.2.24. All browser checks used a production Web build, headless Chrome, isolated SQLite and synthetic documents.

- AC-001 and AC-003 passed in [shortcut tests](../../tests/document-save-shortcut.test.ts) for Ctrl, Meta, modifiers, repeat, composition, cleanup, pending drafts, rejected edits, permissions and live feedback. Vitest passed 24 tests across this suite, sheet quick edit, keyboard guard, update outbox and document integration.
- AC-002 and AC-003 passed in [the native sheet fixture](../../scripts/qa-sheet-edit-freeze.mts) with DOCA_QA_BUILT_WEB=1, DOCA_QA_CASES=second-row and DOCA_QA_SAVE_SHORTCUT=1. Ctrl+S submitted text and a formula without Enter. Reload retained both. The fixture gated ACK delivery, checked the pending and confirmed messages and found no additional writes on clean or read-only saves.
- A local browser probe confirmed cancellation and no clean writes in all five editors and offline sheet submission followed by sync on reconnect. Evidence is in artifacts/verification/document-save-shortcut/. Active canvas and slide drafts, physical macOS keyboards and deployed sites were not exercised.
- TypeScript, Vite production build and documentation checks passed. The pinned Spec Kit files have CRLF in this Windows checkout. The SDD check used their unchanged Git LF bytes and the working specification.
