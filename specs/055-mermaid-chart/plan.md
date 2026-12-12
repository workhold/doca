# Mermaid chart implementation plan

[Feature specification](spec.md)

## Baseline and integration

- Doca 0.3.19 pins @smartdoca/slate 0.4.29. Its left add menu and slash menu come from the editor package, and its top toolbar uses the package handle.
- Slate already projects the code block's string-valued `code` from a Y.Text slot scoped by the native block ID and field. Register Mermaid in that same mapping.
- Doca's code-pane presence uses native block IDs and the source input selection. Use the same input target and code selection presentation for Mermaid.
- Slate exposes view-only generated SVG items through `onMediaPreview`. Add the Mermaid item to that gallery path and use the same chart projection for image actions.

## Editor and host design

Use the native source textarea for the plain Mermaid editor and derive its line numbers from the current source. A shared frame contains both panes in split view. The code-only view has its own Mermaid label. Browser examples use the normal insertion and save paths for each chart type and confirm source and rendering after the document reopens.

- Define a native Mermaid block, one insert command, and an editor-local mode initialized to chart. Supply stable translated labels, three icon controls, a source pane and a chart pane.
- Use the existing edit operation boundary for multiline `code`. Keep source copy, cursor and line handling consistent with the code editor. An asynchronous render from an older source must not replace the newest result.
- Render Mermaid only on browser surfaces that need the chart. Use the same sanitized SVG for preview and image export. PDF's readonly projection waits for chart rendering.
- Doca adds the toolbar entry, uses the package's rendering and gallery API, and reads the original Mermaid source in its AI and Markdown paths.
- Verify the packed Slate artifact in an isolated Doca checkout, then switch the host to the exact published dependency and frozen lockfile.

## Approved compatibility

Keep the current Slate collaboration schema 3 and snapshot schema 2. Existing Doca 0.3.19 code blocks, flowcharts, history and Yjs state use existing reading and writing paths. Newly created Mermaid uses the native block type and its own existing-style code text slot. Reopening or loading the data does not convert a plain Mermaid code block.

On rollback to Slate 0.4.29, keep its existing fallback for unrecognized blocks. Preserve the raw checkpoint, incremental and pending bytes. Verify that a schema 3 replica from 0.4.29 can perform an unrelated edit and that the upgraded replica can still project the original Mermaid source, including edits made after insertion. Verify that the upgraded replica restores old snapshots and updates.

## Native flowchart import

Slate and Canvas expose a Mermaid import action at the user-selected toolbar/menu positions. Parse explicit `flowchart LR` or `graph LR` input and project the result to each editor’s current native shape and connector model. Compute placement from the scene at confirmation time and commit one additions-only operation. Validation or cancellation preserves the source text and scope of the existing scene. Use the existing Canvas model and collaboration path for the appended elements. Publish and verify both npm packages before using exact host pins.
