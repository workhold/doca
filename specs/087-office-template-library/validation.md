# Validation for [enterprise Office template import](spec.md)

**Result**: partial

2026-12-22 on Windows, upstream 227dfcf1 plus this change, Node 24.24.0, pnpm 11.25.0, installed locked dependencies offline with lifecycle scripts disabled. The SQLite tests used the packaged native binary. No production data or accounts.

## Acceptance results

| IDs | Exercise | Observed |
| --- | --- | --- |
| AC-001, AC-002, AC-003 | `pnpm exec vitest run tests/office-template-library.test.ts tests/creation-resources-http.test.ts tests/creation-resources.test.ts tests/presentation.test.ts tests/file-import.test.ts --maxWorkers=1` | 38 passed. Includes synthetic packages, editable slide text and outlines, inherited image references, spreadsheet formulas, title conflicts, malformed files, member rejection and interrupted publication. |
| AC-001, AC-002 | Compared the pinned PPTX converter with the command on a public five-slide corporate deck in local verification storage. | Recovered four placeholder positions, seven static labels and five picture placements from three distinct images. One solid red text outline became a separate rectangle. The final slide went from empty to four text objects and one image. Animation and theme warnings remain. No external samples are committed. |
| AC-001, AC-003, AC-004 | Ran both CLI modes against a disposable SQLite site with official plugin 0.1.6 installed from a directory. Used an illustrated DOCX, an XLSX and the public PPTX. | Rejected a wrong digest, member publication and repeat publication. Published three system templates as administrator. A member created all three document types with four total attachment records. Withdrew the three templates via administrator API. The three document records remained readable. |
| AC-002 | Existing Web import suite `tests/spreadsheet-xlsx-import.test.ts` | 3 passed and the 1,048,576-row round trip exceeded its 30 s deadline twice, including a single-file run. All 4 passed in an ignored diagnostic copy with only deadlines raised to 150 s. The repository timeouts and Web importer are unchanged. |
| AC-001–AC-004 | TypeScript, SDD and documentation checks | See PR verification for final results. |

## Web administration follow-up

On 2026-12-22, verified the production Web build with a disposable site and plugin 0.1.6. No uploaded samples or credentials are included in the change.

- **AC-001, AC-002, AC-003, AC-005**: `pnpm exec vitest run tests/office-template-library.test.ts tests/creation-resources-http.test.ts tests/creation-resources.test.ts tests/presentation.test.ts tests/file-import.test.ts tests/i18n.test.ts tests/module-boundaries.test.ts --maxWorkers=2` passed 77 tests with one PostgreSQL-only skip. Repeating the module-boundary and creation-resources HTTP suites with isolated PostgreSQL 17 passed 14 tests, including the skipped case.
- **AC-003, AC-004**: Reran CLI review and publication on SQLite with the plugin, three Office formats and four attachment records. Rejected a wrong digest and duplicate titles. Member-created documents remained readable after template withdrawal.
- **AC-005**: Ran `node --import tsx scripts/qa-office-templates.mts` in Chrome on the standalone build. The member upload returned 403. A PPTX preview did not publish. Cancellation left the library empty. With the defaults route absent, the administrator published a DOCX and a member created a document from it.
- **AC-005, AC-006**: A local merge with site defaults commit 967e3705 produced the same tree in either order. Built that combined tree and ran the same Chrome test with `--defaults`. Reviewed PPTX, illustrated DOCX and XLSX, published all three and opted into each default. A member used the Web quick-create action and the creation request referenced the published template. Concurrent settings changes rejected a stale default update without losing the new template. Duplicate publication created no additional template.
- **AC-001–AC-006**: `pnpm build`, `pnpm typecheck`, `pnpm sdd:check`, PR event checks, `pnpm docs:check` and `git diff --check`. The Web build retained existing large chunk warnings.

## Limits

No full repository run, PostgreSQL browser integration, live Kubernetes Job, binary downgrade, production deployment, native-client testing or pixel-level PowerPoint comparison. The Office converters are lossy. See [operator guidance](../../apps/server/src/bootstrap/office-templates/README.md) for limits and recovery.
