# Mermaid charts in rich-text documents

**Level**: full

**Status**: verified

**Created**: 2026-12-11

**Decision**: The user approved the native Mermaid chart model, insertion points, local views, source controls and editing-presence experience. The user separately approved retaining Slate collaboration schema 3 and the existing unsupported-block behavior for rollback.

## Scope

Add a native Mermaid chart to online rich-text documents, using a `mermaid` block with the original multiline source in `code`. The baseline is Doca 0.3.19 with Slate 0.4.29. The work includes the Slate and Canvas npm packages, the native flowchart workspace, and the Doca host. In addition to the text diagram block, the user approved explicit import of left-to-right Mermaid flowcharts as new native elements in the rich-text flowchart workspace and infinite Canvas.

## User scenarios

- A writer inserts Mermaid图表 from the left add menu, the slash menu or the top toolbar, then sees the starter chart in the document.
- An editor hovers or focuses the chart, switches to the split view, pastes source and sees a live preview. They can switch to code, return to the chart or copy the source from the code toolbar.
- Two editors change different parts of the same source. Each page retains its chosen view and the fused source renders in both sessions.
- A reader opens a chart at full size or exports the rendered image. A teammate can still obtain its original source as text.

## Acceptance

- **AC-001**: All three add menus create the same native block with a stable ID and editable starter `flowchart LR` source.
- **AC-002**: An opened or reloaded document shows charts by default. Three icon buttons at the upper right are reachable by hover and keyboard focus and select code, split, or chart. The current view is local to the page.
- **AC-003**: Code and split views show the copy-source icon at the upper right of the code pane. Source editing preserves newlines, indentation, pasted text, and composition. The chart updates while editing and diagnosable errors keep the source available.
- **AC-004**: The Slate snapshot retains the original `code`. Explicit source edits use the existing collaboration session and incremental text merge. Concurrent edits to distinct locations converge. The existing code-editor presence style is used, and view actions produce zero content updates.
- **AC-005**: The chart opens in Doca's existing large preview. The image menu copies a PNG and downloads the rendered SVG through its download-image action. Authorized readers can view the chart and copy its source.
- **AC-006**: The Doca document read and Markdown export paths expose the original source. Reading, history, and persisted snapshots render the new block through the upgraded Slate package. PDF uses the chart projection.
- **AC-007**: Slate 0.4.29 collaboration schema 3 remains supported. A retained old document reads in the new version. A new Mermaid chart uses the old version’s unsupported-block behavior, and the new version recovers its source from the retained collaboration bytes after an unrelated old-client edit.
- **AC-008**: Verify both package candidates in isolated Doca. The host pins the exact npm releases in the frozen lockfile.
- **AC-009**: The rich-text flowchart toolbar opens a Mermaid source dialog. Confirming a valid left-to-right flowchart adds editable shapes and connections to the current draft in one undoable addition. Existing shapes and edges retain their data and positions.
- **AC-010**: The infinite Canvas upper-left menu opens the same kind of source dialog and adds the editable flowchart to the scene. Invalid source or cancellation leaves both editors' existing contents intact.
- **AC-011**: Exercise the three rich-text views, image export, both imports, collaboration and prior document display in isolated Doca. Start a local Doca instance using the final npm packages for user testing.
- **AC-012**: Render native diagrams with a restrained, legible light or dark palette matching the editor appearance. Preserve readable SVG and PNG output and authors' Mermaid styling. Wide graphs can be browsed in the block and fitted on a PDF page.
- **AC-013**: The rich-text flowchart toolbar and upper-left Canvas controls show a visible icon and the Mermaid name in edit mode. The Canvas main menu also provides the import action.
- **AC-014**: The split view has a shared frame, a line-numbered source pane and a dividing rule. On narrow screens its panes stack. Code-only view uses a distinct plain Mermaid editor with line numbers, a language label and code copy. The gutter follows source scrolling, and the existing collaborative caret still follows the native input.
- **AC-015**: An isolated Doca sample and browser checks cover common Mermaid diagrams. Verify the rendered labels and intact source after reopening the sample.
- **AC-016**: Mermaid images use the shared flowchart and mind-map context menu for copying and downloading. Inline format controls are absent in chart and split views. The existing image viewer opens from the image.
- **AC-017**: The Doca release uses the verified npm packages. The same version is available from GitHub Releases and Docker Hub, where the Docker image supports Linux amd64 and arm64.

## Architecture and contracts

Use the [editor integration contract](../../docs/editor-integration.md), [collaboration contract](../../docs/collaboration-sdk-contract.md), and [file exchange contract](../../docs/editor-file-exchange-contract.md). Slate owns the block model, renderer, insert command and code-text mapping. Doca owns the top toolbar, document authorization, persistent collaboration transport and image gallery. Both projects supply localized labels for the surfaces they own.

## Compatibility decision

The user explicitly approved keeping schema 3. The current reader behavior applies on rollback. Retain existing code blocks, snapshots, checkpoints, and outbox bytes. The new editor inserts native Mermaid blocks through explicit new actions. The release tests old-client projection and subsequent recovery by the new reader on isolated data. See [plan.md](plan.md).

## Design and verification

See [plan](plan.md), [tasks](tasks.md), and [validation](validation.md).

## References

[Doca workflow](../../docs/sdd.md) · [Module index](../../docs/sdd-module-index.md)
