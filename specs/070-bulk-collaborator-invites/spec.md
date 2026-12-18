# Batch collaborator invitations

**Level**: full
**Status**: verified
**Created**: 2026-12-18
**Decision**: Implement [discussion #256](https://github.com/workhold/doca/discussions/256) following the user's approval to support both requests. The new write endpoint enforces the host's authorization and invitation rules.

## Scope

Doca 0.3.25 Web and desktop. Add a batch option for people in the host's document, knowledge base and knowledge book collaborator dialog. Existing individual and group actions remain available.

## Acceptance

- **AC-001**: Select multiple people across searches. Set a common role and child-document scope, change individual roles, and submit once. Show the outcome next to each person.
- **AC-002**: Add eligible people according to the current direct or invitation policy. Preserve existing named access, explicit restrictions and pending invitations. Apply user directory, active account, admission and owner-only management rules on the server.
- **AC-003**: Validate the resource permission revision. A stale request changes nothing. Deduplicate selections, preserve unselected people, and notify authorized recipients after the existing write workflow.

## Architecture and contracts

Use the host resource authorization workflow and update the [permissions contract](../../docs/permission-inheritance.md) and [HTTP API reference](../../docs/api.md). This batch operation targets first-party resource permissions. Shared folders, plugin permissions, groups and mobile retain their existing invitation entry points.

## Compatibility decision

This adds a route using the current grant and invitation records. It introduces no adapters, data conversion, migration or historical defaults.

[Plan](plan.md) · [Tasks](tasks.md) · [Validation](validation.md)
