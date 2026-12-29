# Validation: Doca AI Hub and model routing

**Spec**: [SDD 114](spec.md)
**Result**: partial

## Scope

T003–T014 have locally verified results below. The overall record stays partial because the conditional Profile B benchmark (T004C) has not run. The original planning and CPU measurements predate the host implementation. T003–T006 are based on `6ae54ac8` (#331). Per-run logs stay under `artifacts/verification/114-token-hub-and-model-routing/`.

## CPU profile smoke record

Profile A was exercised in an isolated local environment with a pinned `infinity-emb==0.0.79` Python v2 package. The host was an Apple M5 arm64 Mac with 10 CPU cores and 32 GiB memory, running Python 3.12.16. The PyTorch run used `torch==2.16.0`, and the ONNX comparison used `onnxruntime==1.32.0` with `optimum==2.1.0`. Both runs loaded `BAAI/bge-small-zh-v1.5` and `BAAI/bge-reranker-base` and used 500 deterministic, sanitized Chinese and Chinese-English chunks between 300 and 800 characters.

The first PyTorch startup, including model downloads and warmup, reached readiness in about 232 seconds. With the model cache present, the ONNX process reached readiness in about 1 second. The PyTorch run had approximately 753 MiB idle RSS and 2,255 MiB peak RSS. The ONNX run had approximately 3,725 MiB idle RSS and 4,677 MiB peak RSS. These startup timings have different cache conditions and are recorded separately.

The ONNX run required two temporary verification-only adjustments. Infinity v2 `0.0.79` returned an absolute local ONNX filename to Optimum, so the installed test copy returned the basename for local exports. The exported reranker configuration was limited to 512 maximum positions to keep Infinity's tokenizer within the exported position table. These adjustments are recorded in `artifacts/verification/114-token-hub-and-model-routing/onnx-local-path-patch.txt` and `onnx-rerank-context-patch.txt`. They did not modify Doca source.

### Protocol probes

Both backends returned HTTP 200 for Doca's `POST /embeddings` request and produced a 512-dimensional vector. Both returned HTTP 200 for `POST /rerank` with `model`, `query` and `documents`, and returned one result per candidate. Unknown model IDs returned HTTP 400 on both routes. The exact response bodies are in `benchmark-torch.json` and `benchmark-onnx.json`.

### Embedding throughput

The latency columns below are per HTTP request. The total column covers all 500 chunks.

| Backend | Batch | Total | Items/s | P50 ms | P95 ms | P99 ms | HTTP 200 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| PyTorch | 1 | 11.081 s | 45.12 | 21.97 | 26.71 | 29.45 | 500/500 |
| PyTorch | 16 | 7.359 s | 67.95 | 227.00 | 247.67 | 347.66 | 32/32 |
| PyTorch | 32 | 6.805 s | 73.48 | 426.51 | 438.83 | 443.96 | 16/16 |
| ONNX | 1 | 9.962 s | 50.19 | 19.80 | 24.42 | 26.31 | 500/500 |
| ONNX | 16 | 7.849 s | 63.70 | 246.46 | 269.18 | 271.11 | 32/32 |
| ONNX | 32 | 7.635 s | 65.49 | 481.35 | 507.62 | 511.51 | 16/16 |

### Rerank latency and the 2 second gate

Each cell contains 20 requests. Timeout rate means the request completed after 2,000 ms. The full raw distributions and process CPU samples are in the two JSON reports.

| Backend | Candidates | Concurrency | P50 ms | P95 ms | P99 ms | Over 2 s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| PyTorch | 10 | 1 | 719.88 | 771.43 | 816.35 | 0/20 |
| PyTorch | 10 | 4 | 2,982.55 | 3,402.75 | 3,475.51 | 18/20 |
| PyTorch | 10 | 8 | 4,630.93 | 5,030.01 | 5,030.16 | 18/20 |
| PyTorch | 20 | 1 | 1,589.59 | 1,831.25 | 1,838.83 | 0/20 |
| PyTorch | 20 | 4 | 5,606.59 | 5,969.91 | 6,180.31 | 20/20 |
| PyTorch | 20 | 8 | 10,001.97 | 10,286.04 | 10,292.87 | 19/20 |
| PyTorch | 30 | 1 | 2,263.59 | 2,410.38 | 3,011.44 | 20/20 |
| PyTorch | 30 | 4 | 8,473.74 | 9,140.16 | 9,367.03 | 20/20 |
| PyTorch | 30 | 8 | 13,934.00 | 14,392.26 | 14,392.42 | 20/20 |
| ONNX | 10 | 1 | 751.84 | 788.31 | 796.08 | 0/20 |
| ONNX | 10 | 4 | 3,133.91 | 3,201.40 | 3,204.18 | 18/20 |
| ONNX | 10 | 8 | 5,814.93 | 6,553.91 | 6,622.39 | 20/20 |
| ONNX | 20 | 1 | 1,710.56 | 1,787.50 | 1,788.40 | 0/20 |
| ONNX | 20 | 4 | 6,780.94 | 6,886.88 | 6,908.35 | 20/20 |
| ONNX | 20 | 8 | 11,188.35 | 13,192.95 | 13,193.03 | 20/20 |
| ONNX | 30 | 1 | 2,511.15 | 2,788.59 | 2,979.94 | 20/20 |
| ONNX | 30 | 4 | 9,676.61 | 10,799.27 | 10,800.98 | 20/20 |
| ONNX | 30 | 8 | 14,845.45 | 15,770.88 | 16,957.63 | 20/20 |

### Recommendation

On this 10-core CPU, Profile A is suitable for Embedding with batch sizes up to 32. For Rerank, PyTorch is the preferred reference backend because it uses substantially less resident memory and is slightly faster in the tested cells. To stay under Doca's 2 second request timeout, the measured safe operating point is at most 20 candidates with concurrency 1. Ten candidates with concurrency 1 also passes comfortably. Thirty candidates already fails at concurrency 1. Concurrency 4 or 8 fails the timeout budget even with ten candidates. A production rollout should enforce a candidate cap and a low Rerank concurrency limit rather than rely on the model backend to absorb the queue.

No container was created for this run. The local Infinity process and its temporary virtual environment, model cache and exported ONNX files were stopped or removed after the measurements. The retained raw evidence is under `artifacts/verification/114-token-hub-and-model-routing/`.


## Real Doca deployment server smoke record

Profile A was also exercised on the isolated test host that runs the internal Doca deployment. The host was `VM-0-13-debian`, Debian x86_64, Intel Xeon Platinum 8255C, 8 logical CPU cores and 15.6 GiB memory. The Doca container and its database were left untouched. The temporary service used the pinned `michaelf34/infinity:0.0.79-cpu` image, Infinity v2, the PyTorch CPU backend and the two local models. The server startup-to-health measurement was 78.904 seconds.

The model files were downloaded to a temporary directory through ModelScope because the host could not reliably reach Hugging Face. The downloaded BGE-small package did not include the standard Sentence-Transformers `1_Pooling/config.json` and `2_Normalize/config.json` files, so standard configuration files were added to the temporary copy only. No Doca source, database, model configuration or persistent host data was changed.

### Protocol probes

`POST /embeddings` returned HTTP 200 with a 512-dimensional vector. `POST /rerank` returned HTTP 200 with one result per candidate. Unknown model IDs returned HTTP 400 on both endpoints. The active model names were `BAAI/bge-small-zh-v1.5` and `BAAI/bge-reranker-base`.

### Embedding throughput on the deployment host

The total column covers all 500 synthetic, sanitized Chinese and Chinese-English chunks. Latency is per HTTP request.

| Batch | Total | Items/s | P50 ms | P95 ms | P99 ms | HTTP 200 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 43.374 s | 11.528 | 81.884 | 137.180 | 158.681 | 500/500 |
| 16 | 44.028 s | 11.356 | 1516.355 | 1922.849 | 1967.524 | 32/32 |
| 32 | 47.450 s | 10.537 | 3104.475 | 3723.696 | 3723.696 | 16/16 |

### Rerank latency on the deployment host

Each cell contains 20 requests. Timeout rate means the request completed after 2,000 ms.

| Candidates | Concurrency | P50 ms | P95 ms | P99 ms | Over 2 s | HTTP 200 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 1 | 2027.816 | 2498.015 | 2498.015 | 13/20 | 20/20 |
| 10 | 2 | 3861.428 | 4191.619 | 4191.619 | 19/20 | 20/20 |
| 10 | 4 | 8490.928 | 9847.742 | 9847.742 | 20/20 | 20/20 |
| 15 | 1 | 3457.761 | 3693.654 | 3693.654 | 20/20 | 20/20 |
| 15 | 2 | 6870.632 | 7621.434 | 7621.434 | 20/20 | 20/20 |
| 15 | 4 | 13914.767 | 14210.251 | 14210.251 | 20/20 | 20/20 |
| 20 | 1 | 4608.628 | 5226.528 | 5226.528 | 20/20 | 20/20 |
| 20 | 2 | 9648.414 | 10230.148 | 10230.148 | 20/20 | 20/20 |
| 20 | 4 | 19387.766 | 20956.073 | 20956.073 | 20/20 | 20/20 |

The temporary container reported about 1,722 MiB idle RSS and 3,375 MiB peak RSS. `docker stats` samples during the Rerank matrix were about 517–554 percent CPU and 2.40–2.68 GiB memory with an 8 CPU limit. The benchmark's process CPU field was not usable because its sampler ran in a separate PID namespace, so the Docker samples are the only CPU observations retained here.

### Deployment-host recommendation

This host can run local Embedding as a test-only service, with batch 1 giving the lowest per-request latency. It cannot safely run the current BGE reranker under Doca's 2 second budget. Even 10 candidates at concurrency 1 exceeded the budget in 13 of 20 requests, with a 2.498 second P95. Rerank should use a remote compatible inference service or a GPU-backed host for this deployment. Raising the timeout or silently accepting these results would change the product latency contract and requires a separate decision.

The temporary Infinity container, image, model files, cache and scripts were removed after measurement. The Doca container remained healthy and the independently deployed Meilisearch container remained running. No Doca data was deleted or changed.

## T003–T006 host verification

| Acceptance | Exercised behavior | Limits |
| --- | --- | --- |
| AC-001–003 | [Catalog and binding](../../tests/ai-hub.test.ts) and [metadata](../../tests/ai-hub-metadata.test.ts) cover encrypted references, allowlisted origins, rejected paths, failed refresh, expiry and competing writers. | The pinned 11-record subset matches the captured models.dev response. No provider credentials or destinations are imported from metadata. Presets use existing inference protocols. Discovery and vendor interoperability are deferred. |
| AC-004–006 | [Chat](../../tests/ai-hub-chat.test.ts) runs a member session with a tool call, two billed attempts and revocation. [Search summary](../../tests/ai-hub-summary.test.ts) checks summary, chat, member and site fallback, evidence and access denial. [Synthetic probes](../../tests/ai-hub-probe.test.ts) cover five capabilities, fixed inputs, cancellation, timeouts and redacted accounting. | Controlled HTTP fixtures exercise actual host and SDK paths. No live model traffic, browser UI, or commercial billing plugin acceptance. |
| AC-005, AC-009 | Unauthenticated and non-admin calls denied. Probe-time demotion prevents activation. The slot write requires externalization confirmation. No endpoint, key or upstream error body is returned in local diagnostics. | Administrator UI is T012. A synthetic probe does not measure production workload latency. |
| AC-007–008 | Existing vendor JSON remains byte-identical. Incompatible embedding replacement is blocked. Indexing charges the site and queries charge the requesting actor. Unbinding stops new vector requests. | T010–T011 own the new fingerprint, staged full rebuild and verified rollback under swap failures. |
| AC-010–011 | Concurrent writes yield one winner. Clearing a slot preserves revision. Rebinding the same model cannot revive a stale chat ID. All four deployment paths are unchanged. | Multi-host end-to-end switching and release packaging are deferred. |
| AC-012 | [Schema reconciliation](../../tests/schema-reconciliation-ai-hub.test.ts) covers retained values, optional bindings, foreign keys, repeat and concurrent startup, unknown objects and lost installed tables. | This batch validates supported databases locally. It does not approve deployment. |

### Database evidence

The isolated matrix used SQLite 3.53.4, PostgreSQL 17.12 and PostgreSQL 18.7. For each engine, setup used the database code from the released 0.3.39 source at `3aecfca5` and the pre-Hub tree of #331 at `43d9f5bf`. The latter tree matches the squash commit `6ae54ac8`. For both sources the test opened the populated database twice concurrently, validated it, closed both connections and reopened it. All six combinations preserved existing values in settings, users, resources, document states, chunks, search settings, both deprecated embedding tables, AI preferences and calls. All three Hub tables were empty. Evidence is recorded in `upgrade.log`. The PostgreSQL processes used private Unix sockets.

The database workflow runs these Hub fixtures with `DOCA_TEST_POSTGRES`. Run the same Vitest selection on SQLite by omitting that variable. The PostgreSQL inventory check uses the PostgreSQL derived text table and verifies the active schema only. SQLite retains its FTS5 check.

### Local results on the implementation branch

- `pnpm check` passed with Node 24.22.3, pnpm 11.25.0 and WeasyPrint 70.0. The main Vitest run passed 4,218 tests and skipped 19. DSH passed 337 and skipped five HTTP contract tests. Type checking and the browser extension, canvas renderer, Web and DSH builds completed. The final run supersedes an intermediate run with two failing Hub cases during integration.
- `pnpm exec vitest run tests/ai-hub*.test.ts tests/{schema-reconciliation-ai-hub,database-schema,schema-reconciliation,schema-reconciliation-postgres,schema-column-alignment,rag-query-schema}.test.ts --maxWorkers=1` with `DOCA_TEST_POSTGRES` passed 42 tests and skipped three on **each** PostgreSQL version. The separate schema suite passed 17 and skipped three per engine. The skips are excluded from the pass counts.
- A separate SQLite host exercise used the actual search worker and a controlled Meilisearch and embedding transport. The keyword index switched to a vector index and back after clearing the binding. The old index remained present, keyword results stayed readable and the model saw no further requests after clearing. This covers first activation and removal only. See `host-rebuild.log`, `pg-hub-{17,18}.log`, `check.log` and `docs-final.log` in the local evidence directory.
- `pnpm sdd:check`, `pnpm docs:check`, `pnpm test:sdd` (13), `pnpm test:docs` (6) and `pnpm docs:build` (874 editions) passed.

## Contracts and compatibility

The owner approved the eight T002 decisions in [the spec](spec.md), including canonical origin plus an independent base path and unbound summary fallback. See the [AI runtime contract](../../docs/ai-runtime-contract.md) for DTOs, [upgrade contract](../../docs/database-schema-evolution.md) for recovery and [plugin SDK contract](../../docs/plugin-sdk-contract.md) for the unchanged host boundary. No deployment, credential import or application release was performed.

## Process observation

The initial slot integration used one ID for concurrent chat and vision assignments. A revocation regression showed that a second slot could keep an obsolete ID usable. The host now scopes inference selection to the binding revision and opens only the requested credential. A separate negative test caught an overly broad guard that prevented stopping vector requests after indexing. Both cases are covered in the binding tests.

## T007–T009 standard gateway verification

The second implementation started from `c1a50734` (#332). Doca owns the administrator contract, transport, actor checks, receipts and slot coordination. The test hosts use synthetic data and credentials. Logs are local to `artifacts/verification/114-token-hub-and-model-routing/gateways/`.

| Acceptance | Checks and observations |
| --- | --- |
| AC-003, AC-009 | [Gateway policy](../../tests/ai-hub-gateway.test.ts) and [administrator HTTP](../../tests/ai-hub.test.ts) require the origin plus an exact operator grant for custom prefixes. They exercise case and port normalization, invalid paths, denied verbs, target substitution and revoked grants. A catalog read uses one consistent snapshot. |
| AC-003, AC-006 | [Discovery](../../tests/ai-hub-discovery.test.ts) exercises the five preset names, temporary and stored credentials, size and ID caps, audit redaction, revocation, retry, timeout and cancellation. [Protocol tests](../../tests/ai-hub-protocols.test.ts) check each preset over Chat Completions, Responses, embedding and explicit rerank, including exact named tool choice and failure when ignored or rejected. |
| AC-005 | The initial fixture reproduced two physical requests under a single Hub invocation after a 400 or 422. The final SDK path sends one. Legacy provider adaptation remains separate. An intermediate run changed the state of known usage for malformed vectors. The existing [embedding regression](../../tests/search-embeddings.test.ts) established that confirmed means known consumption here. The final implementation preserves that behavior for direct and gateway entries and rejects the invalid vector with HTTP 502. A stopped or timed-out rerank retains the original order on timeout and propagates explicit cancellation. Unavailable usage remains pending. [Stream tests](../../tests/ai-model-stream-boundary.test.ts) cover rejected or stalled cleanup and counts outside PostgreSQL integer range. |
| AC-010 | [Two hosts](../../tests/ai-hub-hosts.test.ts) run independent Fastify apps and database connections in one process. Simultaneous initial probes yield one successful assignment and one 409. Both observe subsequent changes. A stale selection stays invalid after A → B → A. Concurrent settlement of the same call emits one usage event at the original rate. This verifies host accounting, not a third-party billing system. |

### Transport and database runs

A loopback HTTP exercise used the registered administrator routes with a fixed synthetic administrator, native fetch and two local upstream listeners. A 503 during discovery caused one retry, the next directory projected one model ID, and a named-tool chat probe succeeded under `/gateway/v1`. The host rejected a 307 and the redirect listener received zero requests. Disconnecting the client closed the pending upstream connection. Three discovery audit entries contained no credential. The first test harness needed explicit socket cleanup after its assertions. The repeat with forced fixture shutdown exited cleanly. See `loopback.log`.

The same 18-file Vitest selection ran on SQLite 3.53.4, PostgreSQL 17.12 and PostgreSQL 18.7. Each run passed 134 tests and skipped three specific to the other database. It covered `tests/ai-hub*.test.ts`, model stream, provider and embedding tests, Hub and general schema reconciliation, database inventory, column alignment and RAG query schema. See `final-sqlite.log`, `final-pg-hub-17.log` and `final-pg-hub-18.log`. The two temporary PostgreSQL processes used isolated Unix sockets and were stopped.

Both PostgreSQL versions also ran an independent-process exercise. Two Node processes hosted the registered Fastify routes with a synthetic administrator, independent connections and a shared test key. A barrier held both successful probes before the competing writes. The two HTTP responses were 200 and 409, both hosts observed the winning assignment and two settlements produced one event with 13 rated tokens. A third host with no origin grant refused the same gateway before any transport call. The first harness omitted the origin grant on its coordinating process and failed closed before reservation. After granting that process the fixture origin the complete runs passed. See `process-hosts-17.log` and `process-hosts-18.log`.

The upstreams were controlled fixtures. No vendor deployment, production key, live-model interoperability, multi-machine failover or release was tested. This batch leaves the four installation paths, schema and current vector index lifecycle unchanged. T010–T012 retain index cutover and administrator UI.

### Final local checks

`pnpm check` passed on Node 24.22.3 with pnpm 11.25.0 and WeasyPrint 70.0. Main Vitest passed 4,244 with 19 skips and DSH passed 337 with five HTTP contract skips. Type checking and the browser extension, canvas renderer, Web and DSH builds passed. The desktop frontend build and `cargo test --locked --lib` on macOS passed all 32 tests. The 24 focused embedding and Hub tests passed after restoring the existing consumption semantics. The final run supersedes the initial embedding regression. See `check.log`, `desktop.log` and `embedding-final.log`.

## T010–T011 embedding identity and journaled publication

The implementation base is `a6977ef5` (#333). This is a full host persistence, admission and HTTP contract change. The owner explicitly approved the new empty journal in the existing generation and the two-index hold on an unconfirmed swap. The scope of the [administrator API](../../docs/ai-runtime-contract.md#embedding-replacement-and-recovery) ends before T012.

| Acceptance | Local evidence |
| --- | --- |
| AC-007, AC-008, AC-013 | [Fingerprint tests](../../tests/ai-hub-fingerprint.test.ts) pin both encodings. Changing routing source, origin, normalized prefix, protocol, API version, upstream model or dimensions changes v3. A new immutable credential with the same space keeps the published version and uses the new credential for fresh queries. A mismatched marker after restart prevents automatic reindex, regular reindex and semantic requests. Explicit consent allows a three-to-four-dimensional rebuild. |
| AC-005, AC-010, AC-014 | [Host cutover tests](../../tests/ai-hub-cutover.test.ts) hold candidate processing while the original space serves a query. A document edit, reader revocation and file deletion reach staging. Candidate usage requires the operation lease and is billed to the site. Two PostgreSQL connections and two HTTP hosts race for one assignment. One receives 202 and the other 409. The old index remains readable until explicit cleanup. |
| AC-014, AC-015 | [Engine verification](../../tests/meilisearch-embedding-cutover.test.ts) exercises actual Meilisearch 1.59.0 on loopback, including a dropped acknowledgment, a new provider resolving task history, retained data, a same-dimension empty swap and sample search. The engine returns swap tasks without an index UID. Recovery uses the exact task ID or the unique physical pair in index-swap history. |
| AC-008, AC-015 | [Failure injection](../../tests/ai-hub-cutover-failures.test.ts) covers interrupted builds, swap intent, lost POST and poll responses, terminal failure, equal counts with wrong fingerprints, cancellation, name collision and interrupted cleanup. Unavailable evidence keeps both copies, pauses semantic requests and serves database full text. Recovery sends no second swap. Forced expiry and reopening the hosts simulate crashes. |
| AC-008, AC-012 | [Reconciliation](../../tests/schema-reconciliation-ai-hub.test.ts) exercises rollback after DDL, a missing previously installed journal, outstanding operations, a unique active key and large task IDs. Each of SQLite 3.53.4, PostgreSQL 17.12 and 18.7 opened retained data from actual 0.3.39 source (`3aecfca5`) and #333 (`a6977ef5`) on two concurrent connections and again after close. All six upgrades retained the inspected rows and baseline and added an empty journal. Historic fixture credentials were synthetic. |

The first PostgreSQL run exposed two strict comparisons between decimal-string bigint UIDs and numeric UIDs. Assertions now compare the exact decimal representation. Runtime task lookup checks a safe integer. Negative tests also caught unowned staging deletion and a cleanup acknowledgment gap. The worker now requires a persisted creation receipt for recovery cleanup, and a verified missing retained UID can finish a previously interrupted cleanup. An interruption too early to prove ownership may leave a private index for operator inspection.

The embedding upstream was a controlled HTTP transport with synthetic vectors. Tests used isolated databases and a disposable real search instance. They did not exercise paid-model inference, independent physical machines, a deployment, a release or an administrator UI. Preserve both physical copies when task evidence is unavailable. Recovery requires access to the original engine and its history. Logs and per-run fixtures stay in the ignored `artifacts/verification/114-token-hub-and-model-routing/` directory, including `cutover-upgrade.log`, `cutover/` and `t011-meili/`.

### Local verification for T010–T011

- `pnpm check` passed with Node 24.22.3, pnpm 11.25.0 and WeasyPrint 70.0. The main suite passed 4,272 and skipped 20. DSH passed 337 and skipped five HTTP contract tests. An additional `pnpm typecheck` on the final source passed.
- `pnpm exec vitest run tests/ai-hub*.test.ts tests/embedding-rebuild-guards.test.ts tests/meilisearch-embedding*.test.ts tests/search-embeddings.test.ts tests/search-chunk-sync.test.ts tests/knowledge-similar.test.ts tests/schema-reconciliation*.test.ts --maxWorkers=1` used `TEST_DOCA_CHUNK_MEILI` and `DOCA_TEST_MEILISEARCH_URL` for the isolated engine. SQLite passed 115 and skipped three PostgreSQL-only tests. With `DOCA_TEST_POSTGRES`, PostgreSQL 17 and 18 each passed all 118. The targeted results overlap the main suite.
- `pnpm sdd:check`, `pnpm docs:check`, `pnpm test:sdd` (13), `pnpm test:docs` (6), `pnpm docs:build` (874 editions) and whitespace checks passed.

## T012–T014 administrator UI and installation matrix

This run uses #334 (`c5e13f3c`) plus the administrator UI on macOS arm64, Node 24.22.3 and pnpm 11.25.0. Paths below are relative to the ignored directory `artifacts/verification/114-token-hub-and-model-routing/admin/`. The host HTTP, storage and authorization contracts are unchanged. T004C remains a separate conditional CPU comparison. No site or external model was configured.

### Administrator controls · AC-004, AC-009, AC-010, AC-016, AC-017

- The [entry tests](../../tests/ai-hub-entry-ui.test.ts) and [administrator tests](../../tests/ai-hub-admin-ui.test.ts) exercise one-way key input, switching endpoints, transient and stored discovery, snapshot refresh, probe failures, consent, revision conflicts, publication, polling and explicit cancellation and cleanup. With the i18n and rerank UI suites, all 43 tests passed (`ui-final.log`).
- The first interaction tests failed against the missing view. Later tests reproduced a delayed metadata conflict discarding an unrelated draft and the risk of reading an old assignment before a completed swap. The catalog now handles its conflict locally. The UI reads operation history before bindings, then re-reads bindings when a running job finishes. A probe also lost keyboard focus while busy. After the fix, Escape closed the dialog after all five gateway probes.
- Chrome 159.0.8154.113 exercised the production Web build with a real Doca server and temporary SQLite. The browser suite passed 18 flows and 8 additional provider checks. It covered offline refresh and recovery, five independent assignments, unbinding, competing revisions, cancellation, lost swap acknowledgment, recovery and guarded cleanup. No synthetic secret appeared in rendered text, browser storage, URLs, response bodies or console output. The 27 layout checks at 1440×960 and 390×844 covered light and dark themes and all eight locales at narrow width. See `browser/ui.json` and `browser/catalog.json`. Browser upstreams, including the search transport, were controlled fixtures.

### T013 service checks · AC-001–008, AC-010–015, AC-018

| Environment | Result | Evidence and scope |
| --- | --- | --- |
| SQLite 3.53.4 | 115 passed, 3 PostgreSQL-only cases skipped | `matrix-sqlite.log` |
| PostgreSQL 17.12 | 118 passed | `matrix-pg-17.log` |
| PostgreSQL 18.7 | 118 passed | `matrix-pg-18.log` |
| Meilisearch 1.59.0 | Disposable loopback instance used in all three lanes | [Engine cutover](../../tests/meilisearch-embedding-cutover.test.ts), including real swap tasks and recovery, with synthetic vectors. See `meili.log`. |
| Two separate host processes on each PostgreSQL version | One 200 and one 409 on competing assignments. Both hosts observed revision 1. Concurrent settlement recorded 13 tokens and one usage event. | `process-hosts-17.log`, `process-hosts-18.log`. A third process without the origin grant returned 400 with zero outbound attempts. |
| Direct and gateway HTTP | Both named-tool chat probes passed. One discovery retry after 503, no redirect traffic, aborted discovery closed the upstream connection. | `loopback.log`. Local HTTP listeners and synthetic credentials. The initial fixture lacked a file-store ID and was rerun with an isolated store. |

To repeat the 20-file command under T010–T011, use the same database and search variables and exclude the two new UI files with `--exclude "tests/ai-hub-*-ui.test.ts"`. Run the two UI suites separately. The [protocol](../../tests/ai-hub-protocols.test.ts) and [discovery](../../tests/ai-hub-discovery.test.ts) checks cover Responses, Chat Completions, embedding, explicit reranking, redaction and request limits. Browser checks exercised Magpie, New API, Bifrost, LiteLLM and OpenAI-compatible presets. These results establish local protocol behavior. Live vendor versions, paid inference, vendor-managed keys and physical multi-machine failover remain unverified.

### Four installation paths · AC-011, AC-012, AC-018

| Path | Local check |
| --- | --- |
| Native Linux | Bash 3.2.57 syntax, installer help, systemd unit and environment inspection, native configuration and administrator bootstrap in a temporary directory |
| Source Compose | Render the repository YAML with and without an explicit Hub environment override. Check its build stanza, loopback port and data volume. |
| Deployment bundle | Generate temporary configuration fixtures, verify both checksums and the seven-file archive, then render its image-only Compose configuration. |
| Standalone YAML | Substitute a synthetic origin and key into the fresh-install example and render both variants. |

Docker CLI 29.9.3 and standalone Docker Compose 5.7.0 were available. All six renders kept one Doca service. Exporting a variable on the host alone left it absent from the container. Explicit service environment mappings passed. For each path, the current host started against isolated SQLite using the resolved environment. Unauthenticated access returned 401. Administrator reads returned 200 with five unbound slots. An approved custom prefix was accepted and an unapproved one rejected. No external service started. The native and HTTP deployment tests passed 10/10. See `paths/readback.md`, `paths/paths.json` and `paths/paths-smoke.log`.

No package was published, Debian machine provisioned, system service started, container launched or released image pulled. The 0.3.39 image tag in the templates identifies the configuration input only. Use matching builds containing the Hub feature.

### T014 release guidance and final checks · AC-011, AC-012, AC-018

- The [operator instructions](../../docs/deployment.md#doca-ai-hub) in eight languages use matching UI labels and two identical configuration examples. The documented Compose override was checked in six additional renders across the three container variants, with standard and custom prefixes. All preserved the original master key and a single Doca service. See `paths/t014-snippets.log` and the pending release notes in [English](../../docs/releases/pending-ai-hub.md) and [Chinese](../../docs/releases/pending-ai-hub.zh-CN.md).
- `pnpm check` passed with WeasyPrint 70.0. The main run passed 4,288 tests with 20 skips. DSH passed 337 with five opt-in HTTP contract skips. These counts overlap the focused tests. Root type checking, browser extension, Canvas renderer, Web and DSH builds succeeded. Vite 8.2.2 reported chunk size and future configuration loader warnings (`check.log`).
- Mobile type checking passed. Expo 53.0.27 exported iOS and Android production Hermes bundles for the 0.3.19 mobile client (`mobile-final.log`). The first export rejected an output directory outside the mobile project. The successful run used a temporary in-project artifact directory and moved the results under `mobile-final/`. This checks JS bundle production only. No device, signed application, release or deployment was tested.
- `pnpm sdd:check`, `pnpm docs:check`, `pnpm test:sdd` (13), `pnpm test:docs` (6), `pnpm docs:build` (874 editions in eight languages) and whitespace checks passed. See `docs.log`.
