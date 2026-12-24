# Canvas copies, table actions and centering

**Level**: standard
**Status**: verified
**Created**: 2026-12-24
**Decision**: Fix [discussion 301](https://github.com/workhold/doca/discussions/301) and table controls, and add one-click centering. These are editor interactions within the existing API and document model.

## Scope

Doca 0.3.36 used @smartdoca/canvas 0.5.24. The initial verification used a version-scoped patch based on 8df24ac. The maintainer subsequently requested npm publication and Doca release. Publish Canvas 0.5.25, replace the temporary patch with the registry dependency in Doca 0.3.37 and repeat the installed-package checks before release.

## Acceptance

- **AC-001**: Duplicate and copy/paste a card from the retrospective template. The selected copy appears offset by 16 scene units per axis from the original, including after parent and viewport transforms. Preserve the source, fresh IDs, undo and peer visibility.
- **AC-002**: Row and column rail clicks keep the selection and show one usable action menu inside a short embedded canvas. The rails stay flush with the top and left table edges before and after a click. Anchor each menu to its selected rail when space permits and keep connection ports usable. Dismissal restores cell formatting controls. Selection and dismissal do not write content.
- **AC-003**: One click in the zoom controls centers all visible content without zoom or document changes in edit and readonly modes. Hidden elements do not affect the center. An empty drawing stays put. Keep Fit separate and label the button in all eight locales.

## Design

Keep commands in Canvas per [editor integration](../../docs/editor-integration.md). Express clipboard roots relative to the scene before insertion. Bound table controls to their stage and avoid simultaneous overlapping menus. Reuse visible render bounds for centering. No change to the public API, clipboard format, stored scene, existing display rules or collaboration protocol.

## Tasks

- [x] T001 AC-001 Reproduce with the retro template and fix root placement in both insertion paths.
- [x] T002 AC-002 Check both rails, dismissal and resizing in an embedded viewport.
- [x] T003 AC-003 Add localized zoom control and check viewport-only behavior.
- [x] T004 AC-001 AC-002 AC-003 Verify the installed patch and repository checks.
- [x] T005 AC-002 Check edge alignment during editing, selection and viewport movement in Canvas and Doca.
- [x] T006 AC-001 AC-002 AC-003 Publish and verify the registry package in Doca without the temporary patch.

## Validation

**Result**: passed

- AC-001: In Chrome at 100%, the first card in the retro template had scene x = 320. The unpatched duplicate landed at −304 instead of 336. After the fix, toolbar duplication and clipboard insertion (scaled parent and zoomed viewport) preserved geometry, selected new IDs and converged on a second example-host page, including undo.
- AC-002: The original 540 × 300 stage clipped the menu, with the formatting toolbar and navigation controls competing for the same space. Both rails now highlight the selected axis only. Resizing to 475 px, reaching the last action, Escape, batch insertion, right-click actions and no-write selection passed.
- AC-002 follow-up: The previous object-mode stylesheet moved the rails 14 px away when cell editing ended. Removed the offset and kept the connection hit areas clear of rail centers. The selected column menu opens above its rail and the row menu to its left, switching sides or constraining to the stage when needed. Chrome measured a 0 px gap at both table edges and between each rail and its menu in the Doca production build at 1600 × 940. The Canvas run covered editing, panning, dismissal and connection drags (41 passed). After removing an unnecessary 8 px placement margin, the four focused browser cases, Canvas build, type checks, lint, frozen Doca install, Web build and installed Chrome QA passed. See artifacts/verification/301-flush-final/ in Canvas and doca-column.png and doca-row.png in the Doca evidence directory.
- AC-003: Empty, hidden and far-apart objects, edit and readonly centering, unchanged zoom and zero additional local writes passed. Narrow layouts wrap the bottom controls. Fit and search still worked in the Doca mobile browser checks.
- Canvas source: 40 Chrome cases passed across copy-table-center, layout, contained-selection, deep-interactions, table-connection-ports and viewport-navigation. This includes a 60-second idle case. Model tests passed (30), as did the library build, type checks, consumer types and ESLint over src, tests and examples. The initial lint run included archived sources in ignored tmp/. A clean source copy passed yarn run check.
- AC-001, AC-002, AC-003: Doca 0.3.36, pnpm 11.25.0, Node 24.15.0. Frozen installation and Web production build passed. [Chrome QA](../../scripts/qa-canvas-navigation.mts) verified the installed patch using isolated SQLite, including the saved copy, undo, both rails from a table and panning back to the content. [Mobile layout](../../scripts/qa-mobile-canvas-layout.mts) passed in Chromium and WebKit. The eight canvas and AI canvas test files passed (45 tests). TypeScript and pnpm sdd:check passed.
- Documentation checks passed on edba3198 plus this change. The shared checkout also had concurrent changes to the resources schema, which caused the database field inventory check to fail during the run.
- The follow-up SDD check passed on edba3198 with this specification. The shared checkout reported missing or duplicate acceptance IDs in the unrelated 098-history-sampling specification.
- The initial patch run was local only, without publication, deployment, physical devices or production documents. Raw evidence is under artifacts/verification/canvas-301/ in Doca and artifacts/verification/301-regression/ in Canvas.

### Registry integration for Doca 0.3.37

AC-001 through AC-003. Published [Canvas 0.5.25](https://github.com/smartdoca/canvas/pull/31) to npm after a clean-source build, lint, consumer type checks, 30 model tests and five Chrome cases. Removed the temporary patch and verified the registry integrity against the tested tarball. A frozen pnpm installation produced an identical dist directory. The Web production build and isolated qa-canvas-navigation.mts passed with the published package, including saved template duplication, undo, both table menus and centering at unchanged zoom. No editor schema or API changes.
