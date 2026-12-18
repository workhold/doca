# Validation

[Specification](spec.md)

**Result**: passed

On 2026-12-18, validation used the feature checkout based on Doca 0.3.25, Node.js 26.0.0 and pnpm 11.25.0. All data came from isolated synthetic libraries. The published 0.3.25 source was exercised separately at `44b9a1e6` using the newly built Web frontend.

| Acceptance | Observed evidence |
| --- | --- |
| AC-001 | The HTTP tests passed at 100 siblings, a second root and child page, stable tie ordering, child hints and localized landing selection. Chromium and WebKit used one root page and one focused landing query on entry, then fetched children and continuation pages when requested. The mobile bundle builds and list tests cover the branch controls in the native layout. |
| AC-002 | SQLite and PostgreSQL retained a restricted directory node over a readable child and rejected cursors used against a different branch or account. They checked a public outline, denied private libraries and document-share access to an unrelated outline, and rejected deleted and cross-library parents. Chromium and WebKit opened a deep link through a restricted ancestor beyond the first root page. |
| AC-003 | Chromium and WebKit displayed an injected branch failure and retried the branch without an entire-tree request. Chromium dragged a resource into a wide branch, reloaded the source and target, and found the moved item on the continuation page. It also created and trashed a child through the UI. Mobile tree tests verified the ordering and position of pagination controls relative to documents and existing move targets. |
| AC-004 | The legacy whole-tree shape stayed available on the current host. Chromium used it when bootstrap omitted the capability. A real 0.3.25 source host served the new Web bundle, which selected the correct landing document through the legacy requests. |
| AC-005 | The HTTP tests compared byte-identical decoded JSON, cache policy, negotiation exclusions and compression on whole-tree and paged reads. The in-memory SQLite fixture had 1,352 documents, including eight roots. The old whole-tree response was 1,377,785 bytes with identity and 100,841 bytes with gzip. The first page was 3,297 bytes with identity and 845 bytes with gzip. Median server time for the root read was 0.6 ms with identity and 0.8 ms with gzip across five warmed, in-process Fastify requests. |

## Checks and scope

- PostgreSQL 17.11 and 18.6 each passed 22 tests across directory, outline and ordering. The SQLite full run passed 3,824 tests and skipped 11. Eight PDF cases reported an unavailable renderer in that run. Configuring the existing WeasyPrint 70.0 environment made all 10 PDF cases pass in a focused rerun.
- Web and mobile TypeScript checks passed. The Web production build, desktop shell build and iOS and Android Hermes exports passed. The shared workspace frontend ran in Chromium and WebKit. Native mobile evidence covers the compiled bundles and ordering tests. This verification did not run packaged desktop or mobile apps on devices.
- Both browser scenario runs, the old-host run, the benchmark and native export output are under `artifacts/verification/issue-237-library-directory/`. No publication or deployment was made.
