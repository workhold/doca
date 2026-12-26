# MCP document review

**Level**: full
**Status**: verified
**Created**: 2026-12-27
**Decision**: The owner approved P0 and P1 together and explicitly required manual opt-in for existing MCP services on 2026-12-27. No deployment.

## Scope

Doca 0.3.39 (15ec0493) can already read and edit documents. Add five read operations for discovery and five writes for working through discussions. A reviewer can start at a library or a mention, inspect discussion and source, then reply to exactly one thread. Resolving and marking read are separate actions. Exclude new selection anchors, sharing, restore, CLI, and plugin policy changes.

## Acceptance

- **AC-001**: Existing and new all services (including DSH login) and existing selected services receive no review tools. Only explicit IDs in selected grants work. Validate dependencies, administrative delegation and service changes at every boundary.
- **AC-002**: List resources and one library level at a time. Preserve restricted outline visibility without granting document or discussion access. Reject mismatched cursors.
- **AC-003**: Page visible roots and replies, resolve a reply to its thread and filter deleted content. Read only accessible personal comment notifications, including mentions. No implicit mark read or private anchor data.
- **AC-004**: Create plain text whole-document comments in rich text and Markdown. Reply, resolve or reopen on all five formats using real permissions, root version for transitions, and thread concurrency checks. Mark only the specified visible notification read.
- **AC-005**: Reject stale state, cancellation or revoked access before writes. Preserve transaction events and duplicate request handling. Never imply guaranteed retry across contexts.
- **AC-006**: Personal and company settings offer explicit presets, manual permissions and dependency guidance. DSH classifies each operation. Verify live MCP calls and read back the discussion on desktop and phone.
- **AC-007**: Update MCP contracts, verify existing behavior and record limitations.

## Architecture and contracts

Doca owns the MCP runtime, identity, directory queries, discussion commands and notifications under packages/core, plus settings and DSH confirmation. The existing comment command accepts a root ID for replies without any selection data. No editor behavior is changed. Native anchors remain in editor packages. See [comments](../../docs/comments-and-community.md), [collaboration](../../docs/collaboration-sdk-contract.md), [MCP](../../docs/mcp.md) and [plan](plan.md).

## Compatibility decision

The owner explicitly approved excluding the ten new IDs from automatic all grants. Retain the existing all/selected values, ID lists, tokens, revisions, data and regular tool behavior. No schema evolution, migration, reinterpretation of stored fields or implicit conversion. Opt-in via explicit selected list saved by the owner, with notice of lost automatic future grants. Check old grants and DSH. For recovery disable affected services, invalidate contexts and preserve records, comments, notifications and audit. Review old-version grant handling before any rollback.
