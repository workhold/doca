# Validation for [site defaults](spec.md)

**Result**: passed

## Scope

2026-12-22, upstream 227dfcf1 plus this change, Node 24.24.0 and pnpm 11.25.0. Used the locked Windows dependencies with the bundled SQLite binary after the source build required unavailable Visual Studio tools. All application data was disposable.

## Acceptance results

| IDs | Checks | Observations |
| --- | --- | --- |
| AC-001, AC-003 | `pnpm exec vitest run tests/document-defaults.test.ts tests/creation-resources-http.test.ts tests/creation-resources.test.ts tests/i18n.test.ts tests/site-logo.test.ts --maxWorkers=2` | 43 passed on SQLite. Covers anonymous access, non-admin writes, stale settings, conflicts, audit, format and parameter checks, revision pinning, replacement, denial and unavailable providers. |
| AC-001, AC-003, AC-004 | Repeated the first two test files on isolated PostgreSQL 17 with DOCA_TEST_POSTGRES and one worker | 4 passed, including concurrent first write, clear and rejection of malformed persisted settings. |
| AC-002, AC-003 | `pnpm build` and `node --import tsx scripts/qa-document-defaults.mts` | Headless Chrome with separate admin and member sessions. Saved a default, opened the alternate picker, created and read the expected content, removed the provider, verified no implicit create, then cleared the default. |
| AC-002, AC-004 | Local integration run with a SQLite file initialized by v0.3.31 database sources and a retained settings row. Installed the official resources plugin 0.1.6 from a directory. | No default on first read. Pinned three system templates, reopened the database and created a document, spreadsheet and presentation as a member. Cleared all defaults, checked all three documents remained readable and the original settings row was intact. |
| AC-001–AC-004 | `pnpm typecheck`, `pnpm sdd:check`, `pnpm docs:check`, `git diff --check` | Passed. |

## Limits

The upgrade fixture exercised database sources and the new server, not a production image upgrade. Rollback verification covered clearing defaults. Binary downgrade, full monorepo suite, PostgreSQL 18, native devices, complex Office import and production rollout were outside this run. See the [resource contract](../../docs/creation-resources.md) for preservation and access rules.
