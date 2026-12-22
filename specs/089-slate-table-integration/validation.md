# Slate and workspace verification

[Specification](spec.md)

**Result**: pending

## Local candidate

The source baseline is Doca 0.3.33, first at f6d785d5 and then at 7af4aae3 with #288. The candidate was packed from smartdoca/slate commit 6ef048f (0.4.42) with npm. All editor fixtures use synthetic documents. No user data or live deployment was used.

- **AC-001**. Before the fix, the new restored-cell test left the first composition in place on undo. With the fix the local edit, undo and redo each generated one update and preserved the concurrent peer text. Slate type checking, all 282 Vitest cases, library build and Node ESM checks passed. The idle test with 1,000 lines and 100 selections produced zero updates in 60 seconds.
- **AC-002**. On the packed candidate, Chromium and WebKit passed [resizing](../../scripts/qa-rich-table-resize.mts), [cell selection](../../scripts/qa-rich-table-cell-select-all.mts), [media clipboard and moves](../../scripts/qa-rich-media-move.mts) and [source toolbar](../../scripts/qa-rich-code-selection-toolbar.mts) with --mermaid. Both replicas matched after release and undo. Preview and cancellation caused no document updates. Only desktop pointer dragging was tested.
- **AC-001, AC-003**. On 7af4aae3 with the integrated changes, Web type checking and production build passed. [Two-tab editing](../../scripts/qa-rich-table-history.mts) covered idle, first IME commit, immediate undo and redo, rapid cell changes and automatic history at updates 50 and 100. The Office shortcut, rich snapshot and second-row sheet save scenarios also passed. Browser composition is simulated.
- **AC-003**. On f6d785d5 plus the changes, weak-network and offline workspace checks passed. The targeted 24-file run passed 345 tests and skipped one. [Group invite evidence](../090-group-invitation-performance/validation.md) records the separate database checks. The earlier workspace evidence is in [087](../087-weak-network-workspace/spec.md).
- **AC-004**. Confirmed #288 merged at 7af4aae3. The separate DSH 0.2.0 release workflow passed on that revision. Its attached archive matched its SHA-256. The application release is a separate operation.

The initial post-merge full run automatically reinstalled Slate 0.4.41 from the previous lockfile and could not load Pango. The first-composition assertion and eight PDF cases failed. In a separate checkout with the 0.4.42 tarball, WeasyPrint 70.0 and an explicit local Pango path, both affected suites passed. The full Vitest run with four workers passed 3,856 tests with 11 skipped. The SDD tooling suite passed 13 tests. Native IMEs, touch dragging, Redis and deployed clients were not verified here.

## Registry integration

On 2026-12-23 local time, npm served @smartdoca/slate 0.4.42 as latest. The downloaded tarball matched the tested pack byte for byte (SHA-256 aafa3b859812d3cf8bf43c76142f5d1ac5f528b58c8f4d72afa422b507302915). The tree merged in [Slate #32](https://github.com/smartdoca/slate/pull/32) matched the candidate. The previous and new manifests differ only in version. Exports, dependencies and existing public declarations are unchanged. The DSH 0.2.0 npm archive also matched its GitHub release byte for byte.

- **AC-003**. The Doca lockfile records the exact registry integrity. Frozen installation, editor source check, comparison of the installed distribution with the source build, Web production build and deployment packaging passed. The registry rerun passed 363 tests in 28 files with one skip.
- **AC-004**. The 0.3.34 Compose and deployment archive checksums passed locally. Tag publication, hosted builds, registry manifests and release assets require separate post-merge checks.

The final TypeScript, SDD and documentation checks passed. These results cover the local release inputs. AC-004 remains pending for the hosted outputs.
