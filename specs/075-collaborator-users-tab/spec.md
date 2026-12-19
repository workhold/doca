# One Users tab for collaborator invitations

**Level**: standard
**Status**: verified
**Created**: 2026-12-19
**Decision**: Use one invitation form for any number of users, as requested for knowledge bases, documents, shared folders and knowledge books.

## Scope

Doca Web and the desktop client that bundles its interface, based on 0.3.26. In Invite collaborators, open on Users (用户 in Simplified Chinese) and keep User groups available. Allow one or more selections on Users. Native mobile and plugin-specific invitation forms are outside this change.

## Acceptance

- **AC-001**: All four resource entry points open the Users tab by default and offer User groups. The former Person and Add multiple people tabs are absent.
- **AC-002**: Each entry point can add one user and multiple users through the same form. The form keeps selections across searches, supports a default and per-person roles, and displays each result.
- **AC-003**: The existing grant or invitation policy still determines whether each recipient gets immediate access or must accept. An unsuccessful folder request leaves other recipients' recorded results available and allows retry of the failed recipient.

## Architecture and contracts

This changes Web invitation workflows within the existing authorization boundary. Update the [permissions](../../docs/permission-inheritance.md) and [user groups](../../docs/user-groups.md) guides. The resource batch operation continues to cover knowledge bases, documents and knowledge books. The browser submits folder recipients individually through the folder share operation.

## Compatibility decision

No compatibility change applies. The UI uses the current HTTP operations and grant and invitation records with their existing meanings. The patch changes neither HTTP contracts nor stored formats.

## Design

Share the batch form across resource and folder dialogs and pass in each dialog's existing invitation operation. A folder request can succeed or fail independently of the other selected users. Show per-recipient outcomes so a retry can exclude successful requests. Use each resource's supported roles and scope.

## Tasks

- [x] T001 Consolidate the Web tabs and translate Users in the host catalogs. AC-001.
- [x] T002 Reuse the batch form in the shared folder dialog and report each recipient's result. AC-002, AC-003.
- [x] T003 Update the current guides and verify the four Web entry points against isolated data. AC-001, AC-002, AC-003.

## Validation

**Result**: passed

The Doca 0.3.27 Web candidate was verified in Chrome 159.0.8154.60 with Node 26.0.0 and isolated SQLite. The desktop client bundles this interface.

- **AC-001**: `pnpm exec tsx scripts/qa-resource-access.mts` opened the four invitation dialogs in headless Chrome and verified the default Users tab and the User groups tab in Chinese and English.
- **AC-002**: The same isolated SQLite run verified a single immediate grant and a two-recipient submission with per-user roles at each entry point, including persisted roles and applicable subdocument scope.
- **AC-003**: The run verified pending invitations for both selected recipients. After a disabled recipient caused a folder submission to partially fail, only the re-enabled recipient was sent on retry and both invitations were recorded once.

`pnpm typecheck`, `pnpm build`, `pnpm sdd:check`, `pnpm docs:check`, and `git diff --check` passed. The targeted batch invitation, folder sharing, permission inheritance and i18n tests passed 43 tests on SQLite. Browser screenshots are under the ignored `artifacts/verification/resource-access/` directory.
