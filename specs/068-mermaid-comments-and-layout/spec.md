# Mermaid comments and rich-text layout

**Level**: full

**Status**: verified

**Created**: 2026-12-18

**Decision**: Fix source comments, whole-diagram comments, diagram-only fitting, and ordered heading numbers in Doca rich text. Comment capture and server resolution involve the collaboration boundary. The layout changes are presentation fixes.

## Scope

Doca 0.3.25 and Slate 0.4.38 provide native Mermaid blocks in code, split, and diagram views. Ordinary code blocks support range comments. Native media blocks support whole-block comments. A Mermaid chart needs both comment paths. Diagram-only mode fits the image inside its frame, and ordered heading numbers match the heading’s text size.

## Acceptance

- **AC-001**: With comment permission, select Mermaid source in code or split mode and use the existing comment button or shortcut. The thread quotes the selected source. Its card reveals the range, opening the source if needed. The range follows preceding edits and disappears when the selected text or chart is deleted.
- **AC-002**: Select a Mermaid diagram and open a whole-block thread with the existing media comment action. Its card locates the chart after reload. Whole-block comments follow the block ID through source edits and stop resolving after deletion. The server derives both kinds of quotes from the authorized document and checks comment permission.
- **AC-003**: In diagram-only mode, short, wide LR, and tall diagrams remain fully visible at their original proportions. The preview fills the available width or height and has zero internal scroll on desktop and narrow layouts. Split preview scrolling, source scrolling, shared frame height, image actions, and PDF projection continue to work.
- **AC-004**: Ordered list numbers on body headings match the computed size and baseline of the corresponding heading in editing and reading views. Ordinary ordered lists and unordered markers retain their current typography.
- **AC-005**: Diagram selection, view changes, comment capture, and navigation generate zero document content updates. Comment creation uses the existing permissions and thread lifecycle.

## Architecture and contracts

Slate owns native input geometry, Mermaid view state, heading typography, and validation against the current Yjs text. Doca owns the composer, media selection action, canonical quote, and authorization. See the [plan](plan.md), [editor integration](../../docs/editor-integration.md), [collaboration contract](../../docs/collaboration-sdk-contract.md), and [comments contract](../../docs/comments-and-community.md).

## Compatibility decision

Mermaid source already has a Y.Text slot in `slate-kit` schema 3. Source comments use the existing text anchor fields. Diagram comments use the existing whole-block anchor fields and stable block IDs. The change introduces no old-format handling, new anchor representation, data conversion, or version negotiation.

## References

[Doca workflow](../../docs/sdd.md) · [Tasks](tasks.md) · [Validation](validation.md)
