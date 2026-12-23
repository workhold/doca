# Reaction participant verification

[Specification](spec.md)

**Result**: passed

Local checks on 2026-12-23 used Node 24.15.0, Chrome, isolated SQLite databases and synthetic users and documents. The current working tree was based on 0.3.34 at 22be3a10.

- AC-001 passed. Both a whole-document and an anchored comment showed “🚀 共 1 人回应”. The narrow view showed “👍 共 42 人回应” and retained separators between names in the summary.
- AC-002 passed. Both thread types opened the expected profile. Two rows named 周宁 opened reader0 and crowd-0 respectively. The list fetched no crowd profiles before selection. Clicking names produced no reaction requests. The card stayed visible when the pointer moved onto it. Close and Escape worked. A signed-in reader opened the card with Tab and Enter after retrying. Keeping keyboard focus active fixed an early dismissal when the popup resized.
- AC-003 passed. At 390 px the list loaded 20, 20 and 2 participants without horizontal overflow. [Community](../../tests/community.test.ts) and [HTTP](../../tests/cloud.test.ts) checks covered the two response shapes, null IDs for anonymous public reads, equal timestamps, scoped cursors, denied access and deleted threads.
- AC-004 passed. The new Web client connected to the server before the new route was registered. Both types of lists received 404 and offered retry. The editor, two comments and reaction summaries remained visible. The [browser fixture](../../scripts/qa-comment-reactions.mts) also simulated a one-time 404 and retried successfully.
- AC-005 passed. With the new server, Chrome serving the prior Web sources from 22be3a10 received string arrays on reaction-people and displayed the names in both lists. The workspace stayed open and no document updates were sent. The earlier trial returning objects on that same route had triggered workspace recovery. The separate endpoint supersedes that trial.

The targeted command `pnpm exec vitest run tests/community.test.ts tests/i18n.test.ts tests/cloud.test.ts` passed 72 tests. `pnpm exec tsx scripts/qa-comment-reactions.mts` passed. Screenshots and logs are under `artifacts/verification/comment-reactions/`. The mixed-version runs used local source builds and current installed dependencies. They did not cover a packaged desktop application, PostgreSQL or a deployed server.
