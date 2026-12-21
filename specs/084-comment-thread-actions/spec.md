# Comment thread actions and reaction participants

**Level**: full
**Status**: verified
**Created**: 2026-12-22
**Decision**: The user requested card-level navigation and resolution, wrapping reaction groups and a scrollable participant list. Reading participants adds a public HTTP endpoint.

## Scope

Extend the Web comment presentation in [083](../083-comment-presentation/spec.md) and use the existing comment permission and anchor operations. Put previous, next and resolve at the end of each content quote. Keep whole-document controls, global navigation and resolved history.

## Acceptance

- **AC-001**: The quote and three controls fit one row. Previous and next follow the order of visible unresolved roots, skip replies and stop at the ends. Only the authorized author or manager can resolve. Whole-document resolution is unchanged.
- **AC-002**: Group by message and emoji. Additional groups wrap as units. Long names truncate within one line. Reserve space for the number of remaining people after the first three names, such as +39 for 42 participants.
- **AC-003**: Hover or focus reveals names for that message and emoji. Scroll loads subsequent pages without duplicate requests. Include read-only viewers. Keep join and withdrawal on click, and isolate closed panels from late results.
- **AC-004**: Check document read access and the live message and parent for each page. Sort consistently, scope the cursor to the document, message and emoji, and reject invalid input. Leave comment versions and document content unchanged.

## Compatibility decision

A new GET route uses the current table and existing cursor helpers. No schema, persisted format, existing payload, compatibility adapter or permission change. Web and server ship together.

## Architecture and contracts

[Plan](plan.md) · [Tasks](tasks.md) · [Validation](validation.md) · [API](../../docs/api.md) · [Comment guide](../../docs/comments-and-community.md)
