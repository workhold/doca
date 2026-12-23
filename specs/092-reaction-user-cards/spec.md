# User cards for comment reactions

**Level**: full
**Status**: verified
**Created**: 2026-12-23
**Decision**: The requested participant cards need identity from the public reaction list API. Display names can repeat.

## Scope

Update the participant popover shared by Web comments and replies on the 0.3.34 baseline. Keep the reaction summary, picker, write operations, editor anchors and storage unchanged.

## Acceptance

- **AC-001**: Separate the emoji and total with a space in the Chinese and Japanese headings that use a comma. Preserve the total and separators between names.
- **AC-002**: Signed-in readers can open the selected person's existing profile card from the list, including people with identical names. Load the card on demand. Clicking a name never joins or withdraws a reaction.
- **AC-003**: Keep anonymous rows as plain names. Check read access and live thread scope on every page, retaining the ordering, cursor scope and page size.
- **AC-004**: Against a 0.3.34 server without the new route, the new Web client keeps the document, comments and reaction summary readable. Show failure and retry only inside the participant popover.
- **AC-005**: With the 0.3.34 Web client and the current server, opening either an anchored or a whole-document reaction list must leave the workspace, document and comments usable.

## Compatibility decision

On 2026-12-23 the requester explicitly chose a separate API after the old Web renderer failed on object entries. Preserve reaction-people and its string array for existing clients. Add reaction-participants with {name, userId} entries. Only signed-in readers receive non-null IDs. The new client calls only the new route and isolates a missing endpoint to the list. Upgrade the server first for uninterrupted lists. Either side can roll back without modifying stored data. No schema changes or conversions.

## Architecture and contracts

[Plan](plan.md) · [Tasks](tasks.md) · [Validation](validation.md) · [API](../../docs/api.md) · [Comments](../../docs/comments-and-community.md)
