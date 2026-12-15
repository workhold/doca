# Stable Mermaid preview and source sizing

**Level**: standard

**Status**: verified

**Created**: 2026-12-13

**Decision**: Fill the preview width, scroll long source inside the block, and keep a shared frame height across all three modes. The sizing change merged in [Slate PR #26](https://github.com/smartdoca/slate/pull/26) ships with the exact Slate 0.4.37 package used by Doca 0.3.23.

## Scope

Adjust the layout introduced in Slate 0.4.35. The independently tested Slate 0.4.36 candidate preceded the verified registry release of Slate 0.4.37. Doca 0.3.23 takes the official 0.4.37 package, which includes the merged sizing change.

## Acceptance

- **AC-001**: The diagram fills its preview column at its original aspect ratio. Wide and tall diagrams scroll inside the preview. The surrounding document fits the available width.
- **AC-002**: For the same source and available width, the chart, split and code modes have the same frame height. A long source for a short diagram scrolls inside the source pane with its line numbers. On touch layouts the stacked panes stay within the shared frame.
- **AC-003**: Saved Mermaid charts reopen, the image menu and PDF projection work, and switching view modes produces zero content updates.
- **AC-004**: The tested Slate archive is published to npm. Doca pins the exact registry version in its lockfile and the GitHub branch.

## Design

Derive the frame height from the diagram aspect ratio and the available block width within responsive bounds. Compute preview dimensions independently of the selected mode. Give the source and preview separate scrolling areas inside the frame. The existing document shape and collaboration codec carry the original source.

## Tasks

- [x] T001 Implement the responsive sizing and verify all modes and both scrolling areas. AC-001, AC-002.
- [x] T002 Verify saved charts, image and PDF actions, and mode-switch collaboration traffic. AC-003.
- [x] T003 Publish Slate and verify the exact registry package used by Doca's integration on GitHub. AC-004.

## Validation

**Result**: passed

- Slate 0.4.36 passed 268 tests, TypeScript, the library build, and Node ESM imports. Its 88 declaration files matched the Slate 0.4.35 npm archive.
- Doca 0.3.21 with the packed Slate candidate passed the nine scenarios in `scripts/qa-mermaid-chart.cjs` against isolated documents. The browser measured frame height and proportional image width, scrolled a 42-line source with a mouse wheel, and checked horizontal and vertical overflow. It also exercised touch layout, image actions, two-client edits and mode switching, and the ten saved sample types. AC-001, AC-002, AC-003.
- The published Slate 0.4.35 codec saved a schema 3 checkpoint containing all ten sample types. The 0.4.36 candidate restored it, and 0.4.35 reopened the checkpoint encoded by the candidate. Both reads produced the same blocks and source. AC-003.
- `scripts/qa-document-pdf.mts` verified the PDF images and export projection with isolated fixtures. AC-003.
- The sizing source merged in Slate PR #26 is included in [Slate 0.4.37 on npm](https://www.npmjs.com/package/@smartdoca/slate/v/0.4.37). The registry archive matched the publisher's tested artifact by SHA-512, and [Doca PR #242](https://github.com/workhold/doca/pull/242) locked that version and passed a frozen install. AC-004.

- The nine browser scenarios passed again with the production Web build of Doca 0.3.23 and the published Slate 0.4.37 package. Isolated PDF projection passed for both the rich-text and Markdown fixtures. AC-001, AC-002, AC-003.

## References

[Editor integration](../../docs/editor-integration.md) · [Mermaid layout](../056-mermaid-block-layout/spec.md) · [Discussion #223](https://github.com/workhold/doca/discussions/223) · [Doca workflow](../../docs/sdd.md)
