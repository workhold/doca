# Mermaid block controls and empty insertion

**Level**: standard

**Status**: verified

**Created**: 2026-12-13

**Decision**: Bring the chart frame up to the left block handle, put the view controls inside the frame, and start new charts with empty source.

## Scope

Update Mermaid charts in the Slate 0.4.34 editor used by Doca 0.3.20. The left add menu, slash menu and Doca toolbar create the same empty chart. Release the Slate update and integrate the exact npm version into Doca.

## Acceptance

- **AC-001**: The Mermaid frame starts at the top of the block beside its left handle. Code, split and chart views place the three controls inside the frame's upper-right corner. They are reachable by keyboard and touch and leave the code copy control and diagram unobscured.
- **AC-002**: Inserting a chart through any of the three menus creates a stable Mermaid block with empty source. Writers can enter source to render a chart. An explicitly supplied source is stored verbatim.
- **AC-003**: The published Slate archive matches the tested package. Doca integrates the exact npm version and the new Doca version is available through GitHub Releases and Docker Hub.

## Design

Slate places the view group and panes in one frame and reserves a row above the graphic. On narrow screens the source and graphic stack. The existing chart factory supplies an empty string when its caller omits source. The editor integration contract documents the insertion and display behavior.

The change uses the existing Mermaid persisted shape and collaboration schema. It changes the initial content of newly inserted charts, with no stored data conversion or reader fallback.

## Tasks

- [x] T001 Move the controls inside the frame and verify desktop, touch and keyboard layout. AC-001.
- [x] T002 Update the chart factory and verify each insertion entry. AC-002.
- [x] T003 Publish Slate, update and test Doca, and verify both Doca release destinations. AC-003.

## Validation

**Result**: passed

Slate 0.4.35 passed 268 tests, the type check, library build and Node ESM check. The registry archive matched the candidate by SHA-512, and the frozen Doca 0.3.21 lockfile uses that exact version. Isolated Chromium with the registry-installed package verified AC-001 and AC-002 on desktop and at a 390px touch viewport. All ten chart examples rendered and reopened. Both drawing imports and PDF projections passed. Doca passed its type check, production build, docs and SDD checks and 69 relevant tests with one skip.

AC-003 passed on 2026-12-13. The [public GitHub Release](https://github.com/workhold/doca/releases/tag/v0.3.21) includes the Web build, deployment files, Linux archives and macOS and Windows installers. Both downloaded deployment files passed SHA-256 verification. Docker Hub `0.3.21` and `latest` match and include Linux amd64 and arm64. The [release](https://github.com/workhold/doca/actions/runs/49013496513), [desktop](https://github.com/workhold/doca/actions/runs/49013496413) and [container](https://github.com/workhold/doca/actions/runs/49013498280) workflows passed.

## References

[Editor integration](../../docs/editor-integration.md) · [Original Mermaid feature](../055-mermaid-chart/spec.md) · [Doca workflow](../../docs/sdd.md)
