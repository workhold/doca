# Copy a document link from More

**Level**: standard
**Status**: verified
**Created**: 2026-12-21
**Decision**: The user requested direct link copying in the three Web menus shown in the screenshots. This adds a visible action within existing navigation, clipboard and permission boundaries.

## Scope

On the Doca 0.3.23 working tree, add **Copy link** to document rows, library document nodes and the open document's header. Keep trash and library cards unchanged. Update the [document guide](../../docs/document-experience.md).

## Acceptance

- **AC-001**: The document list offers Copy link even for readers without collection or deletion actions. Selecting it copies the row's absolute document URL and leaves the list open.
- **AC-002**: A library node copies its own address while another document stays selected. The header copies the open document. Copy document remains a separate action and the tree menu stays usable near the viewport edge.
- **AC-003**: Each action dismisses its menu and reports success or clipboard failure in the interface language. The direct URL excludes transient query parameters. Copying creates no document, share token or access grant.

## Design

Use one button with the existing publicWorkspaceUrl workspace origin and pathname, the standard document hash, writeClipboardText and global feedback. Keep the host's details dismissal and close the tree portal explicitly. Reuse [localized messages](../../docs/i18n.md).

## Compatibility decision

No changes to routes, public interfaces, persisted data or compatibility behavior. This uses the current clipboard service and desktop URL resolution unchanged.

## Tasks

- [x] T001 Add the shared button to document rows and both document menus. (AC-001, AC-002, AC-003)
- [x] T002 Check menu placement, document targeting, clipboard feedback and existing actions with isolated fixtures. Update the guide. (AC-001, AC-002, AC-003)

## Validation

**Result**: passed

On 2026-12-21, [the browser check](../../scripts/qa-copy-document-link.mts) ran locally against the built Web bundle, an in-memory SQLite database and synthetic accounts in headless Chrome with Playwright 1.62.1.

- **AC-001** passed for an owner's recent row with Delete and a reader's shared row with only Copy link. Both menus dismissed without navigation.
- **AC-002** passed with two different document IDs. The open document stayed selected after copying the other tree node. Copy document remained visible and the menu fit within a 640 px viewport. The header copied the open document's address.
- **AC-003** passed with an isolated clipboard spy. Each success wrote one absolute document URL without view parameters and displayed a confirmation. A simulated permission denial reported failure. The check detected no copy, permission or share-link mutations.

The Web build, TypeScript, SDD, documentation and whitespace checks passed. The browser clipboard, desktop Web context and i18n Vitest suites passed 31 tests. Run `pnpm exec tsx scripts/qa-copy-document-link.mts` after building Web, optionally passing a bundle directory. Local screenshots and results are under `artifacts/verification/copy-document-link/`. This run did not exercise the operating system clipboard or a deployed client.
