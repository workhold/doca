# Common Office keyboard shortcuts

**Level**: full
**Status**: verified
**Created**: 2026-12-22
**Decision**: The first IME commit can escape local collaborative undo. This expands the save shortcut request to frequent Office actions and requires collaboration validation.

## Scope

Keep the live editors' save behavior and prioritize rich text, spreadsheets and presentations. Leave browser windows, printing, specialist shortcuts, exports, previews and cross-session history outside this change.

## Acceptance

- **AC-001**: The mounted editor cancels the browser save action for Ctrl+S and Command+S. Composition and navigation away do not trigger a save. Holding the keys does not repeatedly commit.
- **AC-002**: An editable sheet submits the active cell or formula without requiring Enter. A subsequent open shows the saved value. Canvas and slides finish pending edits through their existing handles. Rich text and Markdown use their ongoing automatic saves.
- **AC-003**: Show current sync feedback without inventing a successful save. Reading and blocked states cannot commit. Repeated saves of unchanged content produce no document updates.
- **AC-004**: Undo and redo include the first Chinese composition in an empty paragraph. Subsequent edits and saves preserve undo order. Remote edits survive local undo and restoring a document starts without local history.
- **AC-005**: Use Ctrl+F/H for find and replace. Ctrl+K opens links in supported editing contexts. Keep global search outside those contexts and respect input fields, composition and reading mode.
- **AC-006**: Support rich paragraph alignment, sheet fill down/right and presentation new slide, duplicate and redo in the relevant selections. Reuse native commands for common formatting and editing.
- **AC-007**: List frequent commands by document type in localized keyboard help.

See [plan](plan.md), [tasks](tasks.md) and [validation](validation.md).
