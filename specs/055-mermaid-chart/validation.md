# Mermaid chart validation

[Feature specification](spec.md)

**Result**: passed

The published Slate 0.4.34 and Canvas 0.5.24 archives matched the tested candidates by SHA-512. Doca 0.3.20 pins both registry versions in its frozen lockfile. The release checks ran against Git tag `v0.3.20` on 2026-12-12.

| Acceptance | Verification | Result |
| --- | --- | --- |
| AC-001 | Use the left add menu, slash menu, and top toolbar in the browser. | Each entry created a native chart. |
| AC-002 | Select modes by hover and keyboard, reload, and open the same document in a second tab. | Modes stayed local. Both tabs loaded the chart view. |
| AC-003 | Paste multiline source, press Enter, copy source, and render valid and invalid edits. Run the Slate editor tests for the shared input. | Source and line breaks survived. Invalid source showed feedback. |
| AC-004 | Merge distinct Yjs text edits in Slate tests. Compare view-switch WebSocket traffic and inspect a remote text caret in Doca. | Merge and remote caret passed. View switches sent zero content updates. |
| AC-005 | Open the shared viewer, copy the diagram, and download it through the image menu. | The clipboard contained PNG data. The downloaded image had a valid SVG header, and the viewer displayed the generated image. |
| AC-006 | Read restored chart data and export its Markdown fence. Run rich-text and Markdown PDF renderers in the same Chromium page. | The original source and both PDF projections passed. |
| AC-007 | Restore a 0.4.29 checkpoint plus saved and pending changes. Open the new chart data with 0.4.29 and restore the latest bytes after an unrelated 0.4.29 edit. | Schema 3 preserved prior data and the latest Mermaid source. The 0.4.29 renderer uses its existing generic block fallback. |
| AC-008 | Run both package builds and tests, compare the published archives, install the frozen host lockfile, and run the Doca build, types, docs and SDD checks. | Slate passed 268 tests and Canvas passed 30 model tests. Doca passed 3811 candidate tests with 11 skips. The registry-installed host passed 130 targeted tests with one skip, and all named build and structure checks passed. |
| AC-009 | Import into a populated rich-text drawing, undo and redo, then compare each original node and edge with the saved result. Test invalid source and cancellation. | Original records matched. Undo and redo applied the import as one addition. |
| AC-010 | Import both LR spellings from the Canvas menu and test invalid source plus cancellation. Compare the existing scene with the saved result. | The import added one editable group. Existing scene nodes matched. |
| AC-011 | Review desktop editing and export, check split mode on a narrow touch viewport, and leave isolated Doca running. | Candidate checks covered both layouts. The registry-installed Doca 0.3.20 instance passed the browser and PDF scenarios. |
| AC-012 | Inspect light and dark SVGs and browser screenshots. Check short graphs fit in split mode, wide graphs scroll, and wide PDF charts fit the page. | Desktop and PDF checks passed. The dark SVG retained the authored fill and carried its own background. |
| AC-013 | Open both import dialogs by their front-facing controls at desktop width and at 390 CSS pixels. Test the Canvas menu action as well. | Both labeled controls stayed in view and opened by mouse or touch. The Canvas menu action still imported the same native objects. |
| AC-014 | Inspect the shared frame, text styles and gutter scroll. Switch to code-only view and copy source. Check the two-tab caret and a four-participant sequence preview. | Code-only had its own label and plain source. The gutter followed the scrolled input. Both panes aligned and the sequence fit the split preview. |
| AC-015 | Add all ten examples through the editor and verify the SVG labels, stored source and rendered result after reopening. Track each example by the inserted block ID. | All examples passed in isolated Chromium using the published packages. The ID-based check also covers insertion order changes. |
| AC-016 | Right-click the diagram in split and chart views. Check copy, download, and keyboard preview. | The shared menu supplied both image actions and the image opened in the viewer. Both views omitted the floating format controls. |
| AC-017 | Verify the tagged GitHub release assets and the Docker Hub manifests after publication. | The public [GitHub Release](https://github.com/workhold/doca/releases/tag/v0.3.20) includes the deployment bundle and both Linux archives. The downloaded deployment files passed their SHA-256 checks. Docker Hub `0.3.20` and `latest` resolved to the same index with Linux amd64 and arm64. Both [release](https://github.com/workhold/doca/actions/runs/48965225531) and [container](https://github.com/workhold/doca/actions/runs/48965225644) runs passed. |

Raw verification artifacts belong in `artifacts/verification/mermaid-chart/`. Use isolated documents and databases.
