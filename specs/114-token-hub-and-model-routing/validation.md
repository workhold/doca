# Validation: Doca AI Hub and model routing

**Spec**: [SDD 114](spec.md)
**Result**: partial

## Historical PR 1 verification status

This section records the original local run on `codex/114-ai-hub-pr1` based
on `c5e13f3c`. Keep its limitations scoped to that checkout. Later matrices
and fixes have their own entries below. T004C remains conditional and no
live vendor acceptance is inferred from isolated checks.

### PR 1 review follow-up

The following follow-up changes were implemented after the initial PR 1
review. They were recorded in commit `dce6209a` before the merge of #337.

- `PUT /api/v1/admin/ai/hub/unified/slots/:slot` now uses the existing
  embedding fingerprint and rebuild admission path. An incompatible embedding
  replacement queues a T010–T011 rebuild and leaves the old binding and index
  active until the verified atomic cutover. Direct binding and unbinding use
  one CAS transaction for the Hub slot and the corresponding
  `search_settings.embedding_model_id` or `rerank_model_id`. Every write clears
  the legacy `model_id` field when a Hub binding is present or removed.
- `PATCH /api/v1/admin/ai/hub/unified/services/:id` and the revision-checked
  soft-archive `DELETE` are available. Archiving rejects active policy
  references and retains the service row and audit history.
- Image-only models use the image-generation adapter during capability probes.
  They no longer go through the chat probe and can be enabled after a
  successful isolated image request.
- `POST /api/v1/admin/ai/hub/unified/legacy/rollback` clears only the slots and
  search bindings created by one import receipt, archives those imported
  models and connections, and leaves `account_settings(ai)`, usage, audit,
  sessions and indexes untouched. Repeating the same rollback is idempotent.

Focused evidence for this follow-up consists of 12 passing tests on SQLite and
11 passing tests plus one environment-specific skip on each PostgreSQL 17.12
and PostgreSQL 18.7 run. The focused command was

```text
pnpm exec vitest run tests/ai-hub-unified.test.ts tests/ai-hub-unification-schema.test.ts tests/schema-reconciliation-ai-hub.test.ts --maxWorkers=1
```

Docker was unavailable because the local daemon socket was not running. The
PostgreSQL runs therefore used isolated local 17.12 and 18.7 binaries with
private sockets, and both instances were stopped after the run. Logs are in
`artifacts/verification/114-ai-hub-unification/review/current-pg-17.log` and
`current-pg-18.log`.

### Passed on this worktree

- `pnpm typecheck` and `pnpm build` completed successfully.
- The AI Hub focused regression suite covered the unified routes, schema,
  gateway security, discovery, probes, slot binding, legacy preview/import,
  model metadata PATCH and CAS behavior. The latest follow-up run passed 22
  tests across
  `ai-hub-unified`, `ai-hub` and `ai-hub-gateway` after the unverified-model and
  rotation-probe fixes.
- The image regression suites passed 148 tests when run with a 30-second hook
  timeout. The default full-suite hook timeout produced two environment-level
  hook failures in those files and did not reproduce with the targeted command.
- `pnpm check:dsh-doca` passed with 337 tests and five intentionally skipped
  HTTP contract tests.
- `pnpm sdd:check`, `pnpm docs:check`, `pnpm docs:build` and `git diff --check`
  passed. The database inventory documents include the five additive Hub
  tables and `ai_hub_slots.hub_model_id`.

### Pending or blocked evidence

- A full PR 1 PostgreSQL matrix for this worktree has not been run. The focused
  follow-up matrix above is current evidence, while broader T003–T011 records
  remain historical evidence and are not claimed as a new PR 1 full run.
- The current `pnpm check` run reported 4,277 passed and 20 skipped tests out
  of 4,305, with eight PDF tests returning `pdf_render_unavailable` because the
  locked WeasyPrint runtime is absent on this machine. Two image-suite hooks
  also exceeded the default 10-second Vitest hook timeout. These failures are
  recorded in
  `artifacts/verification/114-ai-hub-unification/check-pr1.log` and are not
  treated as a full green result.
- The old `/api/v1/admin/ai/hub/models` catalog write path remains available so
  the existing UI keeps working. PR 3 owns the explicit `ai_hub_required`
  deprecation response. Until then, `ai_hub_catalog` cannot be described as
  exclusively read-only at the HTTP boundary.
- The new model create and legacy import paths create unverified candidates.
  Only a successful capability probe can enable a model for slot binding. The
  full legacy runtime cutover remains outside this PR 1 completion record.

## PR 1 approved scope and pending evidence

This record now covers the approved backend-first extension from `origin/main` `c5e13f3c`. It is intentionally pending until implementation and verification finish. The old T003–T011 evidence remains historical and is not evidence for the new Connection → Models schema or the six-slot policy.

PR 1 must attach evidence for the following matrix:

| Area | Required evidence | Status |
| --- | --- | --- |
| Schema reconciliation | Fresh and retained-row SQLite, PostgreSQL 17 and PostgreSQL 18 databases. Five additive Hub tables, repeated/concurrent startup, rollback and lost-object rejection. | pending |
| Connection → Models | One writable `ai_hub_models` source, read-only `ai_hub_catalog`, immutable origin/base path/protocol, CAS edits and soft-archive reference checks. | pending |
| Credentials | Encrypted connection-scoped references, probe-before-CAS rotation, old credential retention and no legacy API-key migration or dual write. | pending |
| Six slots and services | `chat`, `embedding`, `rerank`, `vision`, `image_generation`, `search_summary`, image operation overrides, web search/fetch references, usage and cancellation preservation. | pending |
| Protocol admission | Four protocol values, capability upper-bound matrix, candidate-only protocol detection and `/models`, capability-specific probes. | pending |
| Destination security | Allowlist and no-allowlist modes, full DNS A/AAAA checks, IP pinning, metadata/link-local and mapped IPv6 rejection, DNS rebinding, redirects and private management paths. | pending |
| Legacy import | Redacted preview, source revision/digest, explicit confirmation, idempotent receipt, transactional failure and old JSON preservation. | pending |
| Checks | `pnpm check`, SDD/docs checks and focused security/database matrix. | pending |

No PR 1 result may be described as deployed or released. The browser UI remains the old UI until PR 2.

## Scope

The original planning and CPU measurements predate the host implementation. T003–T006 are based on `6ae54ac8` (#331). Per-run logs stay under `artifacts/verification/114-token-hub-and-model-routing/`.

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

## PR 2 administrator UI verification

This section records the two-tab administrator cutover on branch
`codex/114-ai-hub-pr2`, based on `440375142d390cada6913544719da5ef55e3ffee` and
PR 1 merge `440375142d390cada6913544719da5ef55e3ffee`. The worktree has not
been pushed, deployed or released. The old write routes remain available for
PR 3 and no database or deployment structure changed here.

### Implemented behavior

- `AIAdmin` now renders exactly two `SettingsTabs` entries. The default is
  `Doca AI Hub` and the second entry is `Official Skills`.
- The Hub page follows the approved order of legacy preview/import, empty-state
  connection guidance or six capability slots, Connection → Models, web
  search/fetch services and conversation defaults.
- Connection origins, base paths and protocols remain immutable after creation.
  Rotation uses the existing CAS route. Model creation accepts comma-separated
  candidates and probes each candidate before it becomes eligible. Model,
  connection and service archive actions use revision-checked confirmation
  routes.
- Embedding rebuild operations are listed and polled while active. The UI
  exposes cancellation, retained-index cleanup only after a confirmed swap and
  an ambiguous-state warning without attempting a blind retry.
- The UI only renders redacted credential state and maps upstream failures to a
  bounded local message set. It never renders credential references, keys or
  upstream response bodies.
- All eight locale catalogs contain the Hub and Official Skills keys. The
  deployment and pending-release documents describe six slots, Connection →
  Models, connection-level CAS rotation, five additive tables, optional
  `DOCA_AI_HUB_ALLOWED_ORIGINS`, DNS/IP pinning and external service boundaries.

### Commands and results

| Check | Result | Evidence |
| --- | --- | --- |
| `pnpm typecheck` | passed | `artifacts/verification/114-ai-hub-unification/pr2/typecheck.log` |
| `pnpm build` | passed | `artifacts/verification/114-ai-hub-unification/pr2/build.log` |
| `pnpm exec vitest run tests/ai-hub-admin-contract.test.ts tests/i18n.test.ts --maxWorkers=1` | 38/38 passed | `artifacts/verification/114-ai-hub-unification/pr2/ui-tests.log` |
| `pnpm sdd:check` | passed | `artifacts/verification/114-ai-hub-unification/pr2/sdd.log` |
| `pnpm docs:check` | passed | `artifacts/verification/114-ai-hub-unification/pr2/sdd.log` |
| `pnpm docs:build` | passed | `artifacts/verification/114-ai-hub-unification/pr2/sdd.log` |
| `git diff --check` | passed | local verification |

The contract suite covers the two-tab IA, all six slots, unified API paths,
revision fields, redaction guards, all eight locales, dark-mode rules and
narrow-layout rules. The browser run used an isolated mock API and Chrome with
synthetic administrator data. It verified the empty state, add-connection
Dialog, two tabs, dark mode, non-empty six-slot state and a 390px viewport.
Screenshots are retained under
`artifacts/verification/114-ai-hub-unification/pr2/`. The browser run did not
contact a real upstream, use a real credential or mutate a deployment.

PR 1's SQLite and PostgreSQL 17/18 schema, gateway and security matrices remain
the authoritative backend evidence for this UI-only batch. No new database
matrix was needed because PR 2 did not change persistence. The four official
path checks remain read-only deployment validation from the preceding batch.

### Limitations

- This batch does not switch every runtime caller to the new tables. The old
  write routes and legacy runtime fallback remain until PR 3.
- The mock browser run does not prove a real vendor response, real Meilisearch,
  signed mobile binaries or a production deployment.
- The current UI displays a CAS conflict with a localized refresh instruction.
  It does not automatically replay a stale write or reuse externalization
  consent.

## PR 3 closeout verification

PR 3 is based on the merged PR 2 main SHA `f2837299f4f71d9e7f66487c5dbe29a9a8f0fa85`. This local closeout covers old-write deprecation, the dedicated Official Skills CAS endpoint, runtime Hub-first routing, and the four official deployment paths.

- The legacy catalog and management writes return `410 ai_hub_required`. `PUT /api/v1/admin/ai` is closed with the same error. `GET /api/v1/admin/ai` remains a masked read, member defaults remain writable, and an unbound Hub slot retains the legacy `account_settings(ai)` fallback.
- Official Skills reads and writes through `/api/v1/admin/ai/hub/unified/official-skills` with administrator authorization and revision CAS. The UI no longer resubmits masked vendors, models, or credentials.
- Hub model routing resolves chat, summary, vision, image generation, embedding and rerank bindings through the unified model tables. Policy values overlay display, history, execution steps, memory, member switching, image operation overrides and web-search/web-fetch services. Unbound values use the legacy configuration.

### Commands and results

| Check | Result | Evidence |
| --- | --- | --- |
| Focused Hub, chat, RAG and embedding tests | 5 files, 89 tests passed | local run in this worktree |
| Hub schema, protocol, gateway, summary and cutover matrix | 11 files, 63 tests passed | local run in this worktree |
| `pnpm typecheck` | passed | local run in this worktree |
| Native install and deployment-session tests | 2 files, 10 tests passed | `artifacts/verification/114-ai-hub-unification/pr3/path-audit/` |
| Native syntax, help and packager checks | passed | generated standalone YAML and SHA-256 evidence in the path-audit directory |
| `pnpm sdd:check` | passed | local run in this worktree |
| `pnpm docs:check` and `pnpm docs:build` | passed | local run in this worktree |
| `git diff --check` | passed | local run in this worktree |

The generated standalone deployment YAML contains only the Doca service and data volume. No Meilisearch, Infinity or external gateway service was added to an official path. The local Docker CLI has no Compose plugin, so `docker compose config` remains a CI or operator-environment check. No service was started and no deployment file was changed.

### PR 3 limitations

The local matrix does not claim a live vendor, Meilisearch or PostgreSQL 17/18 run for this batch. Gateway image generation remains limited to image profiles already supported for the `compatible` provider. Unsupported upstream image IDs fail capability probing rather than silently selecting an adapter. No deployment or release artifact was published.

## Hub administrator follow-up (AC-016, AC-017)

The local follow-up uses Node 24.22.3 and Chrome 159.0.8154.113. The initial panel tests reproduced the missing sections and lost rollback action. The final `pnpm exec vitest run tests/ai-hub*.test.ts tests/i18n.test.ts --maxWorkers=1` passed 126 tests across 17 files, including the administrator contract and rendered panel. `pnpm typecheck` and `pnpm build` passed with the existing Vite chunk-size warning.

- AC-016. `tests/ai-hub-unified.test.ts` passed 12/12 on each of SQLite 3.53.4, PostgreSQL 17.12 and 18.7. The preview excludes mismatched and rolled-back receipts. Isolated Chrome verified redacted warnings, cancellation, explicit import, tab change, reload, rollback, reload and reimport with identical IDs. All eight catalogs include the guidance and warning keys.
- AC-017. The same Chrome run exercised the real local HTTP server and isolated SQLite with a synthetic vendor. All six cards opened setup guidance and the first connection dialog was reachable. The four sections stayed visible after rollback. With no connections, a web fetch service and a policy change persisted across reloads. Light and dark desktop and dark 390 px layouts had no horizontal overflow. No model probes or external inference traffic were sent.
- The deliberately incomplete model fixture originally caused both the slot view and the separate Official Skills read to fail. This stage fixed slot display. The subsequent AC-018 run below covers the skill fix.

Local logs, synthetic screenshots and results are under `artifacts/verification/ai-hub-ui-polish/` and its `followup/` directory. These checks do not certify real inference or a public release.

## Official skills and best-effort legacy import (AC-018)

The first isolated regression reproduced HTTP 500 on skill reads with missing model limits, an unsafe save on invalid settings JSON, and a whole-batch failure on a null vendor. The mixed-source test also exposed a duplicate model masking a valid entry before capability validation. The importer now selects validated records and preserves the original source, including skipped entries.

- Node 24.22.3 and pnpm 11.25.0. `pnpm exec vitest run tests/ai-hub*.test.ts tests/i18n.test.ts tests/ai-attachments.test.ts tests/ai-document-skills.test.ts tests/ai-agent-skills.test.ts --maxWorkers=1` passed 171 tests across 20 files. The skill integration test uses the dedicated admin endpoint, including member denial, enabled-only output and a controlled assistant job. Two image fixtures use the existing core setup helper after the former HTTP writer returned 410.
- `tests/ai-hub-unified.test.ts` passed 17/17 on SQLite 3.53.4 and on each of PostgreSQL 17.12 and 18.7 using isolated databases. Coverage includes skill-only reads and CAS saves, preservation of malformed rows, invalid and duplicate candidates, denied destinations, no empty receipt, rollback and reimport after a partial import. Both temporary PostgreSQL instances stopped.
- Chrome 159.0.8154.113, isolated Fastify and SQLite. Both the complete configuration and the fixture missing `maxInput` and `maxOutput` loaded the Official Skills tab with HTTP 200. A mixed fixture also verified manual setup navigation, preview, rollback and reimport with stable record IDs. Light and dark layouts included 390 CSS pixels. The synthetic server recorded zero provider calls.
- `pnpm typecheck` and `pnpm build` passed. The build reported the existing large-chunk advisory. The earlier test preview at `12de8065` covered AC-016 and AC-017. AC-018 ran locally only. No schema, inference validation or deployment changes were required.

## Post-344 first guard batch

Locally verified on `codex/114-ai-hub-guards` from `09568909` with Node 24.22.3,
pnpm 11.25.0 and Vitest 4.1.11. This record covers T028–T031 only. Earlier
release and optional workload checks keep their previous status.

| Acceptance | Evidence |
| --- | --- |
| AC-019 | React and Ant Design interaction tests reset connection and service targets, clear secrets and ignore a late discovery response. Cancelling retained-index cleanup sent no DELETE. Confirmation sent a single operation-specific request. Unconfirmed swaps offered no cleanup. |
| AC-020 | Isolated HTTP and core tests exercised invalid JSON, incomplete records, orphaned models, retained valid fields and usable Hub chat. Member choices excluded hidden, unverified, archived and inactive entries. Preferences, sessions, exact credential resolution, usage settlement, revoked grants, permission denial and mixed chat/image capabilities were exercised. |
| AC-021 | All three image overrides were checked in the UI and API. Invalid stored overrides were skipped in routing and slot status. Tests exercised provider lists for service creation and update, credential changes, concurrent policy saves, manual siblings, retained references, blocked rollback, stale probes, disabled restoration and repeat rollback. The dedicated rerank slot excluded pending and inactive candidates. |
| AC-022 | Both current and historical whole-object receipts survived skill changes. A stale preview was rejected. An unprovable overlap could not duplicate a connection. Duplicate vendor identifiers were skipped while unrelated candidates imported. Reimport reused the original receipt and encrypted records. |

- `pnpm exec vitest run tests/ai-hub*.test.ts --maxWorkers=1` passed all 141 tests in 19 files on each run. The default fixture uses SQLite 3.53.4. The other runs selected isolated PostgreSQL 17.12 and 18.7 schemas via `DOCA_TEST_POSTGRES`. Browser component tests used jsdom.
- Repeated `tests/ai-hub-cutover.test.ts` with `TEST_DOCA_CHUNK_MEILI` set to a temporary loopback Meilisearch 1.59.0. All seven cases passed, including live index checks with synthetic vectors. The PostgreSQL and Meilisearch instances were stopped.
- The additional document suggestion, image, rerank, rerank UI and i18n suites passed 129 tests in five files. The rerank UI test initially targeted the retired management form. It now checks isolated role selection, actual consent and the scoped Hub write.
- Initial tests also reproduced a disabled primary inference path for a mixed-capability model, an incorrect image fallback indicator and ambiguous vendor selection. The corrected runs include those regressions. Type checking initially identified a widened display policy type. The runtime now validates that enum.
- `pnpm typecheck` and `pnpm build` passed with the existing Vite chunk-size warning. Logs are local under `artifacts/verification/hub-guards/` (`hub-all.log`, `pg-17.log`, `pg-18.log`, `live-meili.log`, `adjacent-final.log`, `typecheck.log`, `build.log`).
- `pnpm sdd:check`, `pnpm docs:check`, `git diff --check` and the staged diff check passed. The documentation check covered all eight locales.
- No schema change, real provider traffic, shared site mutation, browser device run, deployment or release.

## Second guard batch

Baseline `b8e405ec68d92879c798b6fa38ded8dcd5d5488a`. The local V2 prototype informed the administrator flows. All model and account data below were isolated fixtures.

| Acceptance | Evidence |
| --- | --- |
| AC-023 | Created pre-column databases with the baseline tree. SQLite 3.53.4 and PostgreSQL 17.12 and 18.7 reopened them with the same model rows, connection, settings and binding. The nullable text column has no default. Exercised repeated and concurrent reconciliation, refusal on an unknown table or a lost column, disabled and NULL states, malformed receipts, stale probes, reference conflicts, restore and rollback. Existing historical calls still protect model archive. |
| AC-024 | Verified per-capability grants from declaration through probe, binding and inference, dimension invalidation, mixed PDF and ranking, member denial, image-only key rotation, empty-connection setup, protocol candidates, batch retry and restoring summary inheritance. A real loopback server checked that local requests omit authentication headers. A 300 KiB synthetic image exercised the adapter's own response limit. A separate temporary Meilisearch 1.59.0 instance passed all seven cutover tests with synthetic vectors. |
| AC-025 | Tested an empty site, login-scoped notice dismissal through refresh and tab changes, a new login, isolated preview failure and retry, import and confirmed rollback. Switched both web services and changed all five defaults while preserving operation-specific image choices. |
| AC-026 | Tested six guides, four editor manuals first, enabled state, explicit overrides, reset, revision conflicts, required description, custom formats and editing. Reloading skills calls only the skills endpoint. Chrome 159.0.8154.113 exercised 20 flows and captured 61 screenshots, including eight locales on both tabs, light and dark mode, 1440 px and 390 px. No unexpected external requests, browser errors, test secret echoes or horizontal overflow in the captured states. |

Initial browser checks caught a 400 when releasing the summary binding and an obscured archive error. Both were corrected and retested. Dedicated HTTP tests reproduced an empty bearer header, a rejected image above the text response cap and public keyless creation before the fixes. No live provider, physical phone, production data, deployment or release was used.

Local evidence is under `artifacts/verification/hub-v2/`. See `schema/upgrade-*.log`, `runtime/matrix.log`, `runtime/live-cutover.log`, `keyless-green.log`, `ui-3.log`, `browser/report.json` and `browser/final.log`. The code, schema and contract changes belong to the Doca host. The editor packages and deployment topology are unchanged.

### Batch checks

- Node 24.22.3 and pnpm 11.25.0. `NODE_OPTIONS=--max-old-space-size=8192 pnpm typecheck` passed after the default heap was exhausted. `pnpm build` completed the extension, canvas renderer and Web builds with the Vite chunk-size advisory.
- `pnpm exec vitest run tests/ai-hub*.test.ts tests/ai-rerank-ui.test.ts tests/i18n.test.ts tests/schema-reconciliation-ai-hub.test.ts tests/ai-attachments.test.ts tests/ai-agent-skills.test.ts tests/ai-document-skills.test.ts --maxWorkers=1` passed 240 tests in 27 files on SQLite. The UI and locale subset passed 75 tests in seven files. A separate four-file run covering Hub, image adapters and image operations passed 174 tests. These suites overlap. The logs are `final-tests.log`, `ui-3.log` and `keyless-green.log`.
- `pnpm sdd:check`, `pnpm docs:check`, `pnpm docs:build` and `git diff --check` passed. The documentation build covered 874 editions in eight languages.
- The 17-file backend matrix passed 129 of 129 tests on SQLite 3.53.4. PostgreSQL 17.12 and 18.7 each passed 128 tests, with the SQLite-only installed footprint case in `tests/schema-reconciliation-ai-hub.test.ts` skipped on both. The dedicated upgrade tests exercised both PostgreSQL versions. Both temporary clusters were stopped and their disposable data directories removed.

## Third guard batch at e9b49d2d

The baseline was `e9b49d2d9b837d1c784137ec27928f3495cd13bc` (#350).
The host owns these settings, model grants and operation status. This batch
changes no editor package, table, persisted format or grant rule. The owner
approved first-write inheritance and explicit member choice, and confirmed that
clearing a service removes only its Hub binding. No historical records or old
settings were rewritten. Updating or reverting the Web client and server
together preserves the stored data.

### Reproduction and regression coverage

| Acceptance | Pre-fix observation | Local verification |
| --- | --- | --- |
| AC-027 | Changing only history from 17 to 19 replaced real model names with aliases, reduced the step limit from 31 to 12 and turned off member choice. | The policy card, active service selectors and image overrides use the same resolved defaults. Checked both member choices, cancel without a write, conflicts and existing policies. The legacy memory flag in the fixture resolves to true under the host's existing rule. Saving preserves the effective value. |
| AC-028 | Clearing a binding displayed an unconfigured service while the host used Brave and Firecrawl. | Checked the provider shown before and after clearing, built-in fetch, absent search, incomplete SearXNG, malformed old settings and unavailable selected services. Cancelling an initial selection restores the displayed value and permits selecting the same option again. A missing master key leaves the snapshot readable and still blocks credential-dependent execution. No secret or raw endpoint was exposed in the new fields. |
| AC-029 | Saved local image edits failed in preview with `image_model_not_enabled` when the only usable route was the Hub slot or its edit override. | Exercised both routes through preview and execution, legacy-only routing, revoked permission, and a change to a different grant with the same model profile. Stale proofs are rejected before an additional provider call or charge. |
| AC-030 | Returning HTTP 500 for the first rebuild history request hid all four administration sections. | Delayed and failed history requests now allow the page to render. Verified local retry, cancellation, ignored late responses, preserved policy drafts and refreshed bindings after a missed swap. Cleanup remains unavailable while history is unknown. |

Local evidence in `artifacts/verification/hub-closeout/` includes
`browser/red/report.json`, `image/red.log`, `policy-red.log`,
`select-red.log`, `missing-key-red.log` and `missed-cutover-red.log`.
The first full run also found a stale rerank test fixture missing the new
administrator snapshot. The corrected shared fixture keeps the original
grant assertions. See `check-first.log` and `ui-final.log`.

### Local verification

- Node 24.22.3, pnpm 11.25.0 and WeasyPrint 70.0. With an 8 GiB Node heap
  and four Vitest workers, `pnpm check` passed on rerun. Application tests
  had 4,397 passes and 20 skips. Extension, canvas renderer and Web builds
  succeeded with the Vite chunk size warning. DSH type checks and both
  builds passed with 337 tests passing and five skipped. See `check.log`.
- The same 19 backend suites ran with one worker per database. SQLite 3.53.4
  passed 201 of 201. PostgreSQL 17.12 and 18.7 each passed 200 with one
  SQLite-only footprint test skipped. See `backend.txt`, `matrix.sh` and
  `matrix.log`. Both temporary PostgreSQL clusters were stopped and removed.
- The image regression ran 240 tests across six files in SQLite. The seven
  Web and locale suites passed 84 tests. See `image/green.log` and
  `ui-final.log`.
- Meilisearch 1.59.0 on loopback passed seven cutover checks with synthetic
  vectors in `meili/cutover.log`.
- Headless Chrome 159.0.8154.113 ran five flows with 15 interaction checks
  and 37 screenshots. The local Fastify app used an isolated SQLite database.
  Checks covered all eight locales, light and dark themes and widths of
  1440 and 390 CSS pixels. Model probes used controlled responses and the
  browser injected the rebuild error. See `browser/final.json` and
  `browser/README.md`.

- `pnpm sdd:check`, `pnpm docs:check`, `pnpm test:sdd`, `pnpm test:docs`,
  `pnpm docs:build` and `git diff --check` passed. See `docs.log`.

These suites overlap. No real provider, physical phone, shared test site,
deployment or release was exercised in this batch. The optional T004C
Profile B comparison remains outside this run.

## Hub-only release (AC-031–034)

**Passed locally. Breaking change on `codex/114-hub-only-runtime`, based on `cb570f4f`.**
The checks below cover the new Hub-only behavior. Older sections describe
prior builds, including the retired import flow. This change has no new
tables, DDL, database migration, settings rewrite or automatic model grant.

### Contract and regression evidence

- **AC-031 / T042.** Red tests first reproduced old providers and service
  settings leaking into startup defaults. The new tests distinguish stale
  member preferences from explicit invalid requests, check role and usage
  enforcement, and cover the main chat, RAG summary, image operation,
  file recognition, browser assistant, memory and knowledge-book paths.
  A second reproduction showed that a queued scan could use a different
  vision binding, even after switching away and back. Automatic processing
  now skips stale grants and keeps the stored description. A user-requested
  rescan can use the current grant.
- **AC-032 / T042–T043.** Configuration reads and probes, preview, import and
  rollback are gone. Tests check 404, old write tombstones (410), absence of
  login notices and slot hints independent of old settings. Competing skill
  saves return one success and one revision conflict. Original sibling data
  and a prior rolled-back receipt survive both requests. A malformed settings
  object is rejected by the administrator endpoints. It does not disable chat
  or authorize invalid skills. The runner uses the dedicated skill catalog.
- **AC-033 / T043.** A pre-existing vector selection, vector version or
  persisted chunk fingerprint without a binding freezes vector writes.
  Database keywords remain available with ACLs enforced. Tests include
  missing selection and version markers, worker retries, explicit binding
  confirmation, protected rebuild, cancellation, swap recovery and no
  reranking via stale settings. The database-only checks use synthetic data.
- **AC-034 / T044.** The same localized empty state guides administrators on
  fresh and upgraded sites. The pending English and Chinese release notes
  call out the breaking change, pre-upgrade key backup, manual connection
  and slot setup, retention and recovery. API and deployment documentation
  covers all eight locales. The browser harness provisions isolated Hub
  connections rather than copying a site's settings or secrets.

### Local matrix

| Scope | SQLite 3.53.4 | PostgreSQL 17.12 | PostgreSQL 18.7 |
| --- | --- | --- | --- |
| Hub grants, skills, old HTTP endpoints, services, files and schema checks (12 files) | 122 passed | 121 passed, 1 SQLite-only skip | 121 passed, 1 SQLite-only skip |
| Search, RAG and vector cutover with local Meilisearch 1.59.0 (13 files) | 94 passed | 94 passed | 94 passed |

The first group uses `ai-hub`, `ai-hub-member-selection`, `ai-hub-policy-guards`,
`ai-hub-unified`, `ai-hub-unification-schema`, `ai-hub-chat`, `ai-hub-hosts`,
`schema-reconciliation-ai-hub`, `ai-attachments`, `files`,
`ai-session-file-folders` and `knowledge-book-web-sources` under `tests/*.test.ts`.
The SQLite-only installed-footprint case is guarded by `it.skipIf(pg)`.
See `artifacts/verification/114-hub-only/` for `core-sqlite.log`, `pg-final.log`,
`check-{17,18}.log` and `vector-proof-{sqlite,17,18}.log`.

`node --import tsx scripts/qa-ai-assistant-v2-regression.mts` passed 49
scenarios plus the parent test in Chrome 159 on a local Web build with
isolated SQLite and simulated provider transports. The previous setup
asserted the old adapter's forced Anthropic budget. The Hub single-attempt
path leaves Automatic to the provider. The browser checks that neither
forced enablement nor forced disablement is sent and Medium requests a
4,096-token budget. It also covers approval retry, references, shortcuts,
and compatible and DeepSeek selection. See `assistant.log` and `assistant/`.
The local search browser smoke used the built host, isolated search service
and synthetic embeddings. See `artifacts/verification/search-relevance-built/`.

Mobile type checking, targeted TypeScript checking of the changed `.mts`
harnesses and the supported `knowledge-book*.ts` scripts passed. The retired
`knowledge-network-guide-overviews.ts` now asks for a Hub grant but depends
on previously removed knowledge-directory modules and tables. It is outside
those compiler targets and was not executed. No paid model, live site,
physical mobile device, packaged upgrade, release or deployment was tested.
The groups overlap. T004C remains a separate conditional comparison.

### Final gates

- `pnpm check` passed with Node 24. The main Vitest run passed 4,537 tests
  and skipped 20 across 463 files. Type checking, browser extension, canvas
  renderer and Web builds passed. DSH type checks and builds passed with
  337 tests passed and 5 skipped. See `final-check.log`. The interim failing
  runs were superseded by this full run after the skill and vision fixes.
- `pnpm --filter @doca/mobile typecheck` and the separate QA script
  compiler run passed. See `mobile-typecheck.log` and `qa-types-final.log`.
- `pnpm sdd:check`, `pnpm docs:check`, `pnpm test:sdd` (13),
  `pnpm test:docs` (6), `pnpm docs:build` (874 editions in eight languages)
  and `git diff --cached --check` passed. See `final-docs.log`.
