# Move a document from its library tree menu

**Level**: standard
**Status**: verified
**Created**: 2026-12-22
**Decision**: The user requested replacing the document tree's Collect action with the same Move action as the open document header. This is a Web interaction change using existing permission, move and copy operations.

## Scope

Change the document row menu only. Keep file and folder collection entry points in the file manager. Update the [document guide](../../docs/document-experience.md).

## Acceptance

- **AC-001**: The document tree replaces Collect with Move for the same roles as the header. Readers do not see Move. Copy link and Copy document stay available.
- **AC-002**: Both entries share destination loading and the existing dialog. Cancel does not mutate data. The document selected in the tree supplies its own ID and version, even when another document is open.
- **AC-003**: Moving a subtree refreshes the source directory, preserves the open document when moving a sibling and keeps descendants under the selected document.

## Design

Pass the selected document from each menu to the same application-level action. Keep the source resource together with its loaded destination choices. Discard results after navigation or account changes. Use the existing destination tree, permission hints, mode choices and submit handlers.

## Compatibility decision

No persistence, API, authorization or compatibility changes. Existing stored documents and file collection behavior are untouched.

## Tasks

- [x] T001 Share the two menu actions and bind the dialog to the selected document. AC-001, AC-002.
- [x] T002 Exercise isolation, access, cancellation and refresh with synthetic documents. AC-001, AC-002, AC-003.

## Validation

**Result**: passed

On 2026-12-22 the [browser fixture](../../scripts/qa-copy-document-link.mts) passed against the production Web build with isolated test documents.

- **AC-001** passed for the editor and reader menus, including link copying and the absence of Collect on the document row.
- **AC-002** passed for cancelling from the header and opening the same choices on a different document in the tree.
- **AC-003** passed for a cross-library subtree move. The selected document left the source tree, its child remained attached and the open document stayed in place.
