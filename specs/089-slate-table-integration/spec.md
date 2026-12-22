# Slate table editing and workspace release

**Level**: full
**Status**: draft
**Created**: 2026-12-22
**Decision**: Combine the outstanding editor fixes in one npm version, integrate it in Doca and release the host only after workhold/doca#288 merges. Local undo affects collaboration.

## Scope

From Doca f6d785d5 and Slate 07d404c, combine the table resize, selection and media work with the editor fixes from #285. The Office shortcut work owns host save behavior. Include the outstanding slow-network, trash scrolling and group invitation fixes. Exclude third-party template proposals.

## Acceptance

- **AC-001**: In a restored empty table cell, the first local IME commit can be undone and redone on both replicas. Clicking into a second cell and typing immediately keeps input there.
- **AC-002**: Resize previews, rectangular selection and media drag previews do not write. Release commits one resize or move. Cell select-all and media copy stay scoped. Code and cell toolbars wait for selection completion.
- **AC-003**: Doca resolves the tested Slate artifact from npm without a local editor patch. Host build, collaboration, workspace regressions and documentation checks pass.
- **AC-004**: The host release commit contains the merged Office work. Verify the tagged artifacts and Docker Hub manifests.

## Architecture and contracts

Follow [editor integration](../../docs/editor-integration.md) and [collaboration](../../docs/collaboration-sdk-contract.md). Keep gesture handling and local undo scope in the package, comments and snapshot requests in Doca.

## Compatibility decision

No compatibility behavior changes. Existing schema 3, document bytes, operation types, author filtering, acknowledgement rules and public APIs are unchanged. No schema or data conversion.
