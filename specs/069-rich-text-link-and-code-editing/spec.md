# Rich-text link and code block editing

**Level**: standard

**Status**: verified

**Created**: 2026-12-18

**Decision**: Resolve the editing defects in [#263](https://github.com/workhold/doca/issues/263), [#262](https://github.com/workhold/doca/issues/262), and [#261](https://github.com/workhold/doca/issues/261).

The maintainer selected local verification and deferred npm publication. The compiled local build uses the packed Slate fixes. Doca's release dependency still points to the official Slate 0.4.38 artifact.

## Scope

Doca 0.3.25 uses Slate 0.4.38 for rich text in the Web and desktop workspaces. The change covers the text insertion position for links and the interaction between the highlighted code layer, the native code input, and document scrolling.

Standard scope covers editor commands and rendering through the existing editor, document model, and collaboration interfaces.

## Acceptance

- **AC-001**: After inserting a hyperlink from the editor's toolbar or pasting a standalone URL, the next input appears once, as plain text after the link. The link retains its original label and address. Editing text around the link and undoing and redoing an edit keeps the text and link consistent across a peer and reload.
- **AC-002**: Typing or indenting near the bottom of a code block taller than the viewport keeps the active line in view. Adding and removing lines still resizes the block, and horizontal scrolling moves the input and highlight together.
- **AC-003**: In WebKit, clicking and drag-selecting code at the beginning and near the end of a long block selects the character positions on the visible highlighted lines.

## Architecture and contracts

Slate owns caret placement, native input behavior and code highlighting. The Doca toolbar restores focus using the installed editor handle. The change uses the existing editor APIs, native history and collaboration transport. The [editor integration contract](../../docs/editor-integration.md) defines the boundary and registry dependency requirements.

## Compatibility decision

No compatibility decision is needed. Links and code continue to use the current document representation, codec and transport. The fixes affect editing commands and rendering geometry within the current SDK interface.

## Design

After inserting a link or wrapping existing text, put the collapsed selection after the resulting inline. Return focus to the existing editor when Doca's link form closes. When Chromium starts composition at the anchor's trailing edge, direct the Slate edit to the adjacent text and remove the stray browser text from the link wrapper at commit. Size the native code input using the rendered syntax layer. Match the code layers' font and use an integral line height for WebKit.

## Tasks

- [x] T001 Fix the post-link caret and verify continued input and history (AC-001).
- [x] T002 Align code input and highlighting and verify selection and scrolling (AC-002, AC-003).
- [x] T003 Build and verify the editor package and the compiled Doca workspace (AC-001 through AC-003).

## Validation

**Result**: passed

On 2026-12-18, Slate revision `6405b1f` passed type checking, its library build, Node ESM imports and all 276 tests with four workers. An image-caption focus assertion failed once with default concurrency and passed both in isolation and in the complete retry. The candidate archive SHA-256 is `8d534376dfceccd41386695481e8d7bb99cf86e21caf32372cf5990eb0c5788d`.

The [Doca browser check](../../scripts/qa-document-link-and-code-editing.mts) passed on Chrome 159.0.8154.60 and macOS WebKit 26.5, using the compiled Doca workspace and isolated test documents.

| Acceptance | Observed result |
| --- | --- |
| AC-001 | The toolbar restored focus for typing after a link. The text and anchor stayed consistent through local undo, redo, peer updates and reload. Chrome's DevTools composition sequence committed the Chinese text once at the link boundary. Slate tests also covered pasted URLs and linking selected text. |
| AC-002 | Typing and Tab indentation near the bottom of a 120-line block kept the viewport in place in both engines. A terminal newline resized the input by one line. Horizontal scrolling moved both code layers together. |
| AC-003 | WebKit mapped text clicks and a multiline drag to the expected native offsets. On the released package the same probe diverged by multiple lines near the end of the block. |

The code-comment cases from the existing browser fixture passed against the candidate. After 60 seconds of selection, scrolling, resizing and commenting, the content sequence and content update counts stayed at their initial values. Peer edits moved the comment anchor and deleting its text hid the range. The fixture's historical local-fold cases were outside this run.

The final assembled Web build from Doca revision `fbb77c2b`, browser log, Slate archive, baseline probes and screenshots are under `artifacts/verification/issues-255-261-262-263/`. Verification covered the shared Web workspace on macOS. Native desktop installers and a Linux runtime were outside this run.
