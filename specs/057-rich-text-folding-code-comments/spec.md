# Rich-text heading sections and code comments

**Level**: full

**Status**: verified

**Created**: 2026-12-15

**Decision**: Add temporary heading folding and range comments in Doca rich-text documents, as requested in [discussion #241](https://github.com/workhold/doca/discussions/241) and [discussion #240](https://github.com/workhold/doca/discussions/240). The scope includes public Slate APIs and collaborative comment capture and resolution. On 2026-12-16 the maintainer directed that Slate-owned behavior ship in an npm release before Doca integration.

## Scope

The baseline is Doca 0.3.22 with the exact published Slate 0.4.35 package. Publish native heading folding and code-selection capabilities in `@smartdoca/slate`, then pin the exact npm version in Doca. Fold top-level headings within a rich-text page in the Web workspace. Enable selection comments inside the native text area of a rich-text code block wherever the existing rich-text comment composer is available.

## Acceptance

- **AC-001**: A heading with section content exposes a keyboard- and touch-operable toggle. Folding keeps the heading visible and hides content up to the next heading of the same or higher level. Lower-level headings can fold independently. The page title is excluded.
- **AC-002**: Folds are local to the open page in edit and reading modes. Opening a document starts fully expanded. Outline, find and comment navigation can reveal content inside folded sections. Folding generates zero document writes and the separate export projection contains the full document.
- **AC-003**: A commenter or editor can select code on one or more lines, open the existing comment composer by the selection button or comment shortcut, and see the quoted code. A reader without comment permission cannot submit a thread.
- **AC-004**: A saved code comment highlights and locates the selected range. Edits before that range move its position, and deleting the range or its block hides it. The server derives the quote from the range in its authorized document and checks that both positions refer to the indicated block's text.
- **AC-005**: Existing prose and media comment paths continue to work. Folding, selection, and comment navigation do not write the document; comments use the existing authorized submission and thread lifecycle.

- **AC-006**: Slate source tests and build pass, the version is published publicly on npm, and a frozen Doca install uses that exact registry artifact.

## Architecture and contracts

Slate owns block rendering, editing and the Yjs model. Slate exposes the optional heading-folding view and owns native code selection, range geometry, and code text anchors. Doca enables folding on its live document and uses the Slate capabilities in its existing comment workflow. See the [plan](plan.md), [document experience](../../docs/document-experience.md), [editor integration](../../docs/editor-integration.md), [collaboration contract](../../docs/collaboration-sdk-contract.md), and [comments contract](../../docs/comments-and-community.md).

## Compatibility decision

The feature uses the current heading, code and rich-comment formats. A code comment uses the same block ID, quote and two serialized relative positions as any text comment. The positions refer to the existing Y.Text that the current editor displays for that block. The feature adds no compatibility rule, storage key, new anchor variant, version negotiation, data conversion or migration.

## References

[Doca workflow](../../docs/sdd.md) · [Tasks](tasks.md) · [Validation](validation.md)
