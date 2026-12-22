# Keep the server responsive during user group invitations

**Level**: full
**Status**: verified
**Created**: 2026-12-22
**Decision**: Reproduce and fix [the 0.3.33 report](https://github.com/workhold/doca/issues/237#issuecomment-7943311012). Full review covers the boundary between group invitation records and resource authorization revisions.

## Scope

Separate member invitation bookkeeping from resource invalidation. Limit CPU monopolization by the knowledge worker when joining a group with many resources. Keep admission, group roles, effective permissions, notification delivery and projection job formats unchanged.

## Acceptance

- **AC-001**: Sending, declining or cancelling member invitations and creating or revoking links update the group, audit and group event without changing resource or folder versions, emitting permission events or scheduling index work.
- **AC-002**: Acceptance still checks admission, adds a member and refreshes affected permissions and projections. A pending invitation gives no access.
- **AC-003**: Knowledge rebuilds allow other requests to run during a batch and preserve reader filtering, similarity ranking and index results. Compare event loop delays before and after using a populated library and an unshared group.

## Contracts and compatibility

Update [user groups](../../docs/user-groups.md). No schema, stored format, protocol, SDK or compatibility decisions are needed. Existing invitation and queue records use the same processing logic and formats.
