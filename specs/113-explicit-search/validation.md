# Validation: Explicit search filters

**Spec**: [spec.md](./spec.md)
**Result**: passed

## Scope

AC-001 through AC-005 on isolated fixtures. Node 24.22.3, pnpm 11.25.0. Baseline 50 tests passed.

## Acceptance results

| Acceptance | Verification |
| --- | --- |
| AC-001 | [Route regressions](../../tests/search-intent.test.ts) inspect both outgoing queries for 53 inputs, including embedded English substrings, extensions, repeated letters, standalone format terms and Chinese phrases. [Excerpt checks](../../tests/search-excerpts.test.ts) and title tiers cover matching and ranking. |
| AC-002 | [MCP](../../tests/mcp.test.ts), [assistant](../../tests/rag-assistant.test.ts) and [filter](../../tests/search-filters.test.ts) checks cover original inputs, invalid filters, owner and library intersections, selected resources, hidden sources and a literal Unicode folder. Tests add 1,000 newer files in another group and a parent with 300 earlier siblings. [Ranked pages](../../tests/search-ranking.test.ts) check offset and cursor continuation across ties. |
| AC-003 | [Server checks](../../tests/search-engine.test.ts) verify authentication, no-store and the status-only response. [Index tests](../../tests/search-chunk-sync.test.ts) distinguish empty hybrid results from keyword fallback. [File tests](../../tests/files.test.ts) assert actual mode and fallback notice even on zero hits. |
| AC-004 | [Web](../../tests/search-navigation.test.ts) and [App](../../tests/mobile-search.test.ts) cover independent source errors, retry, missing status or mode, summary mode, plugin sources and fallback. Local desktop and 390×844 Web ran the three issue terms and source tabs. On desktop and Android 15, disabling semantic search after opening the view returned a document 503, kept keyword file results with a notice, allowed retry and restored both sources without retyping. |
| AC-005 | [Five-path regression](../../tests/search-literal-live.test.ts) runs real Fastify routes and MCP calls on synthetic accounts, three Markdown documents from #319, file uploads and two distractors. The extracted text of `Survey.txt` is seeded. For each of `profile`, `customer profile`, `password`, `reset policy`, `excellent` and `feedback`, document and file searches and `knowledge_search` find the corresponding source. The indexed runs also require the HTTP RAG and MCP `rag_retrieve` results to contain exactly that document and file. No model is called. |

## Evidence and exclusions

### Final local run

- `pnpm test --maxWorkers=4` with isolated SQLite, local Meilisearch and WeasyPrint 70.0 passed 4,200 tests with 16 skipped and no failures across 424 files. The count includes 421 passing files and three skipped files.
- `pnpm typecheck`, `pnpm --filter @doca/mobile typecheck` and `pnpm build` passed. The production build reported bundle size warnings.
- `pnpm check:dsh-doca` passed type checking, 337 tests and the host and client builds. All five conditional HTTP contract tests passed separately against a temporary local Doca account. The DSH HTTP client found exactly the expected document for each of the three reported keywords using its existing auto-mode request.
- `pnpm sdd:check`, `pnpm docs:check`, the six `pnpm test:docs` tests, `pnpm docs:build` and `git diff --check` passed.

### Reproduction and rechecks

- Before the fix, provider assertions saw `Pass vault` for `Password vault`. The issue fixtures also failed with the previous implicit format restrictions. The replacement tests preserve #320's examples, including standalone type words, and exercise the actual outgoing query.
- The first full run exposed a mismatch between Web's personal/public scope values and the document route validator. Both now use the same explicit scopes. The next run passed 4,199 tests with 16 skipped.
- Additional filter tests reproduced offsets restarting at the first page. PostgreSQL also exposed an ordering difference when ranking after a partial offset. Tests now check the displayed order, access limits and cursor continuation. Separate regressions exposed file group and parent filtering after candidate limits.
- On isolated PostgreSQL 17.12 and 18.7, `pnpm exec vitest run tests/search-ranking.test.ts tests/search-filters.test.ts tests/rag-assistant.test.ts tests/search-literal-live.test.ts tests/mcp.test.ts --maxWorkers=2` passed 40 tests per version with one live-provider case skipped. With `TEST_DOCA_CHUNK_MEILI` pointing to a fresh local index, all four selected tests on each version passed, including the previously skipped MCP authorization case and the live five-path fixture. Each focused run filtered out 28 unrelated cases.

Local evidence stays under `artifacts/verification/113-search/`, including browser events and the Android report. The five-path run uses a disposable loopback Meilisearch 1.59.0 instance. The database-only run covers the three applicable paths. Browser and Android semantic controls used deterministic test vectors. Android ran the native search screen in an isolated Expo Go shell. No physical device, iOS, signed APK, live model quality test or deployment.

## Contracts and compatibility

Existing mode identifiers and tool names remain usable. The status probe carries no model names or keys. A missing status route on an older server permits the request, and a missing mode yields no matching-method label. Site RAG settings and explicit grants still apply. No schema, stored preferences, indexes or grants require migration.

The existing file tool bounds remain. It checks up to 1,000 recent file candidates in the chosen scope and group, with access checks before returning results. A group query adds a distinct MIME lookup. Without an explicit parent, the folder search checks the first 300 names.
