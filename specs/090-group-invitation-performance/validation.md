# Group invitation performance validation

[Specification](spec.md)

**Result**: passed

On 2026-12-22, local tests compared release 0.3.33 (227dfcf1) with changes based on f6d785d5. Both revisions started with the same server and core sources. The runs used Node 26.0.0, pnpm 11.25.0 and Vitest 4.1.11.

## HTTP reproduction

A temporary file-backed SQLite database contained two accounts, an empty group and a group with reader access to a library of 400 synthetic Markdown documents. Each document had one indexed chunk of about 2,500 Chinese characters with overlapping terms. The server used its normal knowledge timer. An independent worker sent three concurrent authenticated loopback GET requests about 1.1 seconds after the action. The acceptance run sent the invitation and accepted it immediately, before the first indexing batch.

| Action | Version | Group detail | Notifications | Account |
| --- | --- | ---: | ---: | ---: |
| Send | 0.3.33 | 10,301 ms | 15,542 ms | 20,821 ms |
| Send | Fixed | 8 ms | 9 ms | 8 ms |
| Accept | 0.3.33 | 10,399 ms | 15,587 ms | 20,809 ms |
| Accept | Fixed | 9 ms | 11 ms | 11 ms |

- **AC-001** passed. The original send queued 401 search and 401 knowledge jobs. The fixed send queued zero. The empty group queued zero in both versions. The [group tests](../../tests/user-groups.test.ts) also check group revisions, audit and event counts, and unchanged resource and folder versions.
- **AC-002** passed. Pending membership granted no document access. Acceptance restored the normal permission events, inherited access, folder version and projection revisions. All 400 indexed documents included the new reader after the knowledge queue drained.
- **AC-003** passed. In a separate fixed run, 185 rounds of requests spaced by 100 ms yielded 555 HTTP 200 responses, p95 12 ms and maximum 18 ms. All 401 knowledge jobs finished. Regression tests exercise an I/O callback between jobs, identical candidate text with different readers and the existing three-decimal similarity scores.

## Checks and limits

- SQLite and local unit checks passed 74 tests with `pnpm exec vitest run tests/{user-groups,knowledge-records,permissions-v2,permission-inheritance,knowledge-query-readonly,job-host-projection-adapter,webhooks,search-source-integration,search-reconciliation,job-host}.test.ts`.
- With DOCA_TEST_POSTGRES pointing at temporary PostgreSQL 17.11 and 18.6 containers, `pnpm exec vitest run tests/{user-groups,permissions-v2,permission-inheritance}.test.ts` passed 50 tests on each.
- Type checking, documentation and SDD checks passed. The [group contract](../../docs/user-groups.md) documents the invitation boundary. No stored format or schema changed.
- Raw local probes and logs are under `artifacts/verification/group-invite/`. Durations are single local samples. PostgreSQL timing, external Meilisearch indexing, production data and deployment were outside this run.
