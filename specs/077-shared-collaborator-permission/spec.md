# One permission for all selected collaborators

**Level**: standard
**Status**: verified
**Created**: 2026-12-19
**Decision**: The user clarified that the invitation dialog should use one multi-select user field and apply a single permission to all selected people.

## Scope

Refine the Web and desktop **Invite collaborators → Users** form in Doca 0.3.28, after [the unified invitation entry point in 0.3.27](../075-collaborator-users-tab/spec.md). This covers knowledge bases, documents, shared file folders and knowledge books.

## Acceptance

- **AC-001**: Search for users in one field and select one or more as removable tags. Selections survive subsequent searches. The form presents one Granted access control for the selection.
- **AC-002**: One submission assigns the selected role, note and applicable subdocument scope to every selected person. The existing resource roles, owner checks and invitation policy still apply.
- **AC-003**: The form reports each recipient's outcome. After a partial folder failure, the unsuccessful selection can be retried without resubmitting successful recipients.

## Design

Use the interface's existing multi-select component with the current user directory search. Store one role, one note and one subdocument scope for a submission. Display results only after a submission, and keep unsuccessful recipients selected. Reuse the existing resource invitation and folder sharing operations. Update the [permissions guide](../../docs/permission-inheritance.md) to describe the selection and shared fields.

## Compatibility decision

This is a Web form change within existing authorization and persistence contracts. No version-specific adapters, API changes, migrations or stored data changes apply.

## Tasks

- [x] T001 Replace the invitation user selection with one searchable multi-select. AC-001.
- [x] T002 Use a single permission and preserve invitation outcomes and retry. AC-002, AC-003.
- [x] T003 Update the permission guide and verify the four entry points in an isolated browser run. AC-001, AC-002, AC-003.

## Validation

**Result**: passed

The Doca 0.3.28 Web candidate passed `pnpm exec tsx scripts/qa-resource-access.mts` with Chrome 159.0.8154.60, Node 26.0.0, isolated SQLite and synthetic accounts. Desktop uses the same Web interface.

- **AC-001**: Each of the four forms selected users across separate searches, removed and reselected a tag, closed the menu after selection, and displayed one permission control.
- **AC-002**: Each resource recorded one direct grant in the single-recipient scenario and two pending invitations with the same nondefault role, shared note, and applicable scope in the multi-recipient scenario.
- **AC-003**: A disabled folder recipient stayed selected after another recipient succeeded. Reactivating the account and retrying submitted only the remaining person and produced one invitation per recipient.

The browser also rechecked both administrator search scopes. The build, type check, documentation and SDD checks, and 45 targeted API and catalog tests passed. Generated logs and screenshots are in the ignored `artifacts/verification/release-0.3.28/browser-final/` directory.
