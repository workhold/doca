# Delivery verification

**Spec**: [Scope](spec.md)
**Result**: partial

AC-001, AC-002 and AC-003 are tracked separately from local editor development. Raw logs stay under artifacts/verification/release-0.3.38.

## AC-001

Rebuilt the libraries and compared every dist file to the local artifacts in 099 and 100. Identical across all five. The merged source trees match the tested trees at smartdoca/slate e3b4681, sheet e035336, markdown 41a6902, slides b896d79 and canvas b6beb9c. The local archive run of pnpm test passed 3,896 tests with 11 conditional skips. The new release guard rejected the local overrides. The regression test also checks precise pins without overrides.

Published Slate 0.4.44, Sheet 0.2.25, Markdown 0.4.10, Slides 0.3.0-alpha.9 and Canvas 0.5.26 to npm. Checked all five latest tags, downloaded each public tarball and compared bytes, SHA-512 and installed dist files. The frozen installation fetched all five packages. Registry-based typecheck, build, nine Chrome Office clipboard cases and all five official template round trips passed. The dependency resolver reported peer and engine warnings and Vite reported large chunks. DSH checks passed with Node 24.15.0 despite the engine warning.

## AC-002

Published [v1.0.0](https://github.com/workhold/doca-templates/releases/tag/v1.0.0) at e571d60. The pack workflow passed. Downloaded both assets and independently checked SHA-256 and byte equality. With isolated in-memory SQLite, imported all five drafts through the authenticated HTTP route, compared stored bodies, verified draft invisibility, published as administrator and created documents as a member. Read back representative content for each type, including a spreadsheet sum. After withdrawal all five existing snapshots remained identical and discovery was empty.

## AC-003

Used git archive v0.3.37 with its frozen install to create isolated data, including live and trashed resources and a retained document_templates row. After startup, concurrent reconciliation and repeated startup, all 142 prior non-baseline tables matched their original rows and the two additions remained empty on SQLite 3.53.4 and disposable PostgreSQL 17.11 and 18.6. The schema footprint itself changes. With isolated Redis, 63 tests passed on each PostgreSQL version across ten files including templates, collaboration, cluster and database checks. No user data or production services used.

Local desktop build and 32 Rust tests passed. The mobile type check, 13 SDD tests, six documentation tests and eight-language docs build passed. No physical device testing or production deployment.
