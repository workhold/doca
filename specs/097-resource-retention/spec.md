# Resource retention and administrator search

**Level**: full
**Status**: verified
**Created**: 2026-12-24
**Decision**: The maintainer requested soft deletion and searchable administration in [discussion 302](https://github.com/workhold/doca/discussions/302). Storage and administrator access require full review.

## Scope

Doca v0.3.36 physically erases resources on removal from trash. The administrator page only lists live resources by title. Cover single and confirmed bulk deletion, retention, administrative inspection and recovery, and combinations of search criteria. Exclude backup scheduling, an erasure toggle, standalone file retention changes and editor formats.

## Acceptance

- **AC-001**: Removing an item or clearing the confirmed selection preserves the resource tree, bodies, grants, assets, comments, audit, history and knowledge book references. Reject stale, live, incomplete and unauthorized targets atomically.
- **AC-002**: Removed resources cannot be accessed or restored via ordinary trash, including through ancestors and attachments. Only an active administrator can review retained items and initiate audited recovery.
- **AC-003**: Administrators can combine literal title, author (the workspace owner), status, document format and independent creation and modification ranges. Both time fields support both directions with stable pagination bound to the filters.
- **AC-004**: Web shows status, dates, author, localized controls and accurate deletion outcomes. Search resets paging and works on narrow screens. Keep directory navigation and isolated file trash.
- **AC-005**: Verify historical rows, repeated and concurrent starts, rejection with no partial writes and installed field loss in isolated databases.

## Architecture and contracts

Update the [API](../../docs/api.md), [administrator access](../../docs/permission-inheritance.md), [storage](../../docs/storage.md), [upgrade contract](../../docs/database-schema-evolution.md), and webhook and trash guidance with implemented behavior. See [plan](plan.md), [tasks](tasks.md) and [validation](validation.md).

## Compatibility decision

The maintainer explicitly agreed in this task on 2026-12-24 after reviewing the two existing fields and library behavior. Keep purge endpoints, plugin calls, results and resource.purged events for removal from trash. Retain book resources and list them without body access. An administrator can return the selected subtree of the original batch to trash. An authorized manager can then restore it normally. The nullable resources.purged_at preserves historical NULL, deleted_at and delete_batch without conversion in the current generation. Already erased data cannot be reconstructed. Back up and update services and Web together. Failed reconciliation rolls back. Preserve later writes, columns and files for separate recovery review before any downgrade.
