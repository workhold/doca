# Validation: Assistant registry and pluggable runtime

**Spec**: [SDD 111](spec.md)
**Result**: partial

T012–T016 are locally implemented and verified. T017 remains pending.

## Scope

The PR A baseline was reviewed and implemented on Doca 0.3.39. The 2026-12-28 planning revision at `ce7ec0fc` retired the hosted Codex direction. The 2026-12-31 design review uses `83b44122` (#351). B1–B5 were approved before implementation. T012–T016 are implemented in this isolated worktree. No production registration, live acceptance or deployment has occurred. PR C is deferred.

## PR A retained results

The existing isolated runtime, lifecycle, delivery, memory, usage, browser and MCP suites recorded in the prior validation remain the evidence for AC-001. They establish the Doca-owned Mastra host lifecycle. They do not establish an external runtime, application-store trust or team switching.

### Pre-implementation checks on 83b44122

Node 24.22.3, pnpm 11.25.0, Vitest 4.1.11. The new worktree passed baseline SDD and documentation checks. The following command exercised the existing runtime, delivery, MCP, RAG assistant and Hub chat paths on isolated fixtures.

```sh
pnpm exec vitest run tests/ai-runtime-*.test.ts tests/ai-delivery.test.ts tests/mcp.test.ts tests/rag-assistant.test.ts tests/ai-hub-chat.test.ts --maxWorkers=2
```

The first run passed 110 tests and skipped the live MCP retrieval case. Repeating with `TEST_DOCA_CHUNK_MEILI` set to a disposable loopback Meilisearch 1.59.0 passed all 111 tests in ten files. The process was stopped. Local evidence is under `artifacts/verification/111-pr-b/`. These results concern the current host only. No external model, reference assistant, customer data or PostgreSQL upgrade was exercised in this design review.

## Acceptance matrix

| Acceptance ID | Planned slice | Required observation                                                                                                                               | Result                                                                                                                                                           |
| ------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001        | PR A          | Registry, Mastra default, lifecycle, delivery, cancellation and MCP separation continue to pass current suites.                                    | Retained PR A evidence.                                                                                                                                          |
| AC-002        | PR B          | Valid and invalid manifests, package trust, SDK range, duplicate IDs and no execution before activation.                                           | Passed in `tests/external-assistant-admission.test.ts` with exact signed-byte, digest, signer, endpoint and SDK checks.                                          |
| AC-003        | PR C          | Administrator-only install/enable/disable/select and member store filtering.                                                                       | Pending                                                                                                                                                          |
| AC-004        | PR B/C        | B rejects failed endpoint, slot, capability or tool readiness in isolation. C must preserve the previous policy on failure.                        | B passed in isolated admission and runtime tests. C remains deferred.                                                                                            |
| AC-005        | PR B          | Only five approved host tools are discoverable and callable, with ACL and content checks at each stage.                                            | Runtime enforces the five-tool allowlist and tests denied tools plus host attribution. Full production host-tool adapter remains isolated and is not registered. |
| AC-006        | PR B          | Controlled stream emits progress, deltas, tool calls, citations, terminal result, bounded error and cancellation.                                  | Passed by `tests/external-assistant-stream.test.ts` and runtime round tests.                                                                                     |
| AC-007        | PR B/C        | Revocation, disable, timeout and late-event tests fence external calls and delivery.                                                               | Runtime checks authority each round and blocks unverified final delivery. Harness revocation and cancellation cases are covered locally. C remains deferred.     |
| AC-008        | PR B          | Successful, failed, cancelled and unknown usage map to host attempts, and delivery retry adds no model call.                                       | Passed for attribution, unique provider attempt IDs, indirect embedding/rerank, settlement and public/event projection tests.                                    |
| AC-009        | PR C          | Session/job binding survives default changes, retries and wakes. Malformed or unsupported rows stop safely.                                        | Pending                                                                                                                                                          |
| AC-010        | PR C          | Two instances share one revisioned policy and stale workers cannot execute disabled generations.                                                   | Pending                                                                                                                                                          |
| AC-011        | PR C          | Member notices, audit, switch-back and emergency disable preserve history without secrets.                                                         | Pending                                                                                                                                                          |
| AC-012        | PR B/C        | B preserves independent MCP grants and audit. Future C filters member store and settings.                                                          | PR B has no MCP registration or grant borrowing. C remains deferred.                                                                                             |
| AC-013        | PR B          | The isolated adapter is unreachable from production routing. Old sessions, jobs, checkpoints and SDK consumers remain unchanged. No silent replay. | Passed by source inspection and adapter tests. No production registry, route or scheduler hook was added.                                                        |
| AC-014        | PR B          | A real independent reference process and approved model produce a verified citation and pass denial and cancellation cases.                        | Pending. Only controlled local harnesses were run. No approved external HTTPS/mTLS reference assistant or real model was available in this worktree.             |

## Required PR B evidence

Use an isolated installation, test accounts and sanitized documents. Preserve a control run for Mastra. Record reproducible, redacted results and actual versions under `artifacts/verification/111-pr-b/`. The T012–T016 rows below have local evidence. T017 remains pending because it requires an approved independent process and real model.

| Decision                            | Checks required before closing PR B                                                                                                                                                                                                                                                                                                                                                                                                         | Result                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| B1 · AC-002, AC-004                 | Accept one trusted descriptor. Deny unknown signer, duplicate key, modified payload, incompatible versions, reserved ID and unsupported capability without importing code or contacting the endpoint. Preserve the existing open manifest shape test.                                                                                                                                                                                       | Passed in `tests/external-assistant-admission.test.ts` with exact signed bytes, digest, signer, trust tuple, semver ranges, duplicate keys, strict fields, endpoint and SDK checks.                                                                                                                                                                                                        |
| B2 · AC-004, AC-007                 | Empty trust list, swapped path, forbidden address, redirect and revoked trust deny further disclosure. Check pinned destination and bounded readiness. A missing or changed client certificate cannot continue a turn, even with the correct ID. Inspect transmitted fields and logs for secrets, private identifiers and unapproved data.                                                                                                  | Admission rejects unsafe, non-canonical, non-allowlisted and private-management endpoints, duplicate JSON keys, unsupported permissions and fail-open readiness. Production transport uses the existing DNS-pinned `gatewayPinnedFetch`. mTLS remains a T017 environment requirement and was not configured locally.                                                                       |
| B3 · AC-001, AC-006, AC-007, AC-013 | Fragmented UTF-8, overlong frames, excessive aggregate bytes, action limits, idle and absolute timeouts, duplicate or missing terminal records, out-of-order and cross-turn data, invalid resume, disconnect, cancellation, lease loss and process stop. Reopen the isolated database with the harness alone and verify interrupted jobs cannot reach a normal scheduler. No late disclosure, requeue, stale completion or second delivery. | Stream framing, limits, 30-second idle and 120-second total turn fencing are implemented. Stream parsing, cancellation, terminal fencing, action deduplication, per-round host checks, host-signal propagation, generic error mapping, controlled progress and resume rejection passed locally. `text_delta` remains host-buffered. T017 transport and scheduler isolation remain pending. |
| B4 · AC-005, AC-007, AC-012         | Exercise all five tools with allowed and denied actors. Check RAG off, altered slot revision, resource revocation after read, changed content, fabricated or stale citations and omitted sources. Deny hidden tools and borrowed MCP grants. Check every outbound projection and buffered answer.                                                                                                                                           | Runtime allowlist, host callback, citation verification, buffered final delivery and indirect retrieval attribution passed locally. Full existing runner adapter remains unregistered by design.                                                                                                                                                                                           |
| B5 · AC-008, AC-013                 | Isolated SQLite and PostgreSQL 17/18 with retained 0.3.39 and #351 snapshots, repeated startup, unchanged old bytes, absent and malformed attribution, admin projection and stable SDK payloads. Compare actual provider sends to call rows, rates and settlements for chat, query embedding and rerank. Duplicate events, uncertain outcomes, cancellation and delivery retry add no second reservation.                                   | SQLite attribution, event/public projection, malformed input rejection, unique provider attempt, embedding and rerank tests passed. PostgreSQL 17/18 and retained-release evidence remain pending because Docker and local PostgreSQL 17/18 binaries were unavailable.                                                                                                                     |
| T017 · AC-014                       | Separately approved, independently running assistant and real host-mediated model. Record version, approved destination, disclosure limits, time budget, one verified answer, denied access, cancellation, call counts, usage and teardown. Mark any untested scope explicitly.                                                                                                                                                             | Pending. No approved reference assistant, mutually authenticated TLS endpoint or real model turn was executed.                                                                                                                                                                                                                                                                             |

Rerun PR A checks after implementation. Verify the ordinary default, public exports and readable historical state after removing test trust. T017 remains open because only simulated endpoints pass. PR B stops here even when all its checks pass.

## Required PR C evidence (deferred)

Run two workers against the supported shared configuration. Test administrator install, readiness failure, enable, switch to external runtime, switch back to Mastra, emergency disable, stale revision conflict, empty sessions, old clients, offline drafts, queued jobs, approval wakes, retries and restore. Validate retained data on isolated SQLite and PostgreSQL 17/18 after the separate compatibility agreement. Keep all logs under `artifacts/verification/111-assistant-runtime/`.

## Contracts and compatibility

PR A changed no database structure or public SDK. The [AI runtime contract](../../docs/ai-runtime-contract.md) records the implemented Mastra boundary. [B1–B5](data-model.md#pr-b-review) propose no persistent credential or routing change. The optional usage extension was approved for newly admitted external attempts only. PR C needs its own T018 agreement.

## Process observation

The original SDD 111 investigation effort and documentation cost were not measured. This revision caught a scope mismatch between the former Codex plan and the agreed external-assistant direction. PR B and PR C should record implementation rework and verification duration.

## Local implementation evidence

The following commands were run with Node 24.22.3 and pnpm 11.25.0 in the isolated worktree. Logs are under `artifacts/verification/111-pr-b/`.

```sh
pnpm exec vitest run tests/external-assistant-*.test.ts tests/ai-external-usage.test.ts --maxWorkers=1
# 4 files, 27 tests passed
pnpm exec vitest run tests/external-assistant-*.test.ts tests/ai-external-usage.test.ts tests/ai-runtime-*.test.ts tests/ai-delivery.test.ts tests/mcp.test.ts tests/rag-assistant.test.ts tests/ai-hub-chat.test.ts --maxWorkers=2
# 14 files, 143 tests passed, 1 skipped
pnpm typecheck
# passed with NODE_OPTIONS=--max-old-space-size=8192
pnpm build
# passed
pnpm check
# passed with the repository WeasyPrint 70.0 environment
pnpm exec vitest run tests/document-pdf.test.ts --maxWorkers=1
# 10 passed with the repository WeasyPrint 70.0 environment
```

The earlier default-shell `pnpm check` reached 4,411 passed tests but stopped at 8 PDF renderer failures because that shell lacked WeasyPrint. The final `pnpm check` passed with the existing pinned local WeasyPrint 70.0 environment. This is an environment limitation of the default shell, not evidence of a PR B regression.

The implementation adds no database tables or columns. `assistantAttribution` is written only on newly admitted provider attempts, with a fresh `providerAttemptId` per attempt. Public admin snapshots, `ai.call` policy facts and `ai.usage.recorded` integration payloads omit the internal attribution. The production registry, scheduler, browser routes and MCP grants were not changed.

The local runtime uses the existing `gatewayPinnedFetch` for non-injected transport, which resolves and pins all DNS answers and rejects metadata, link-local, mapped IPv6 and rebinding-to-private destinations through the existing AI Hub policy. The isolated tests inject a deterministic transport and do not contact an external assistant.

T017 is intentionally not claimed. No approved reference assistant, mutually authenticated TLS endpoint or real model turn was executed.
