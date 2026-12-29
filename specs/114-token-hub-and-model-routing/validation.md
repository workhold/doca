# Validation: Doca AI Hub and model routing

**Spec**: [SDD 114](spec.md)
**Result**: partial

## Scope

Documentation-only planning on Doca `ce7ec0fc`, 2026-12-28. No source code, database structure, credentials, index or deployment was changed. Future evidence belongs under `artifacts/verification/114-token-hub-and-model-routing/`.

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

## Acceptance results

| Acceptance ID | Planned evidence | Result and limits |
| --- | --- | --- |
| AC-001–003 | Catalog DTO, preset snapshot and gateway allowlist tests | Pending implementation |
| AC-004–006 | Five slot tests, protocol health checks and redacted diagnostics | Pending implementation |
| AC-005, AC-009 | Host ACL, usage, cancellation and externalization tests | Pending implementation |
| AC-007–008 | Embedding fingerprint, rebuild, alias cutover and rollback on retained indexes | Pending compatibility agreement and implementation |
| AC-010–011 | Two-instance revision test and deployment-path review | Pending implementation |
| AC-012 | SQLite, PostgreSQL 17/18 and controlled provider verification | Pending implementation |

## Evidence and exclusions

No Doca provider assignment, gateway, Meilisearch instance or production deployment was exercised in this documentation phase. The local Infinity profile smoke is isolated evidence for T004A/T004B and does not prove existing Doca behavior or enable a provider. A real Doca provider or gateway staging run is required before any rollout claim.

## Contracts and compatibility

The [AI runtime contract](../../docs/ai-runtime-contract.md), [deployment guide](../../docs/deployment.md), [plugin SDK contract](../../docs/plugin-sdk-contract.md) and [file/RAG design](../../docs/file-rag-wiki-design.md) remain authoritative. Compatibility approval for persisted model settings, credential references and embedding indexes is separate and still pending.

## Process observation

Investigation effort and documentation maintenance cost were not measured for this planning-only change. The implementation PR should record review omissions, rework and validation duration as required by the SDD workflow.
