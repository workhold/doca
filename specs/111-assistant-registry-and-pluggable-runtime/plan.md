# Implementation Plan: ExternalAssistantRuntime in isolation

**Spec**: [SDD 111](spec.md)
**Reviewed base**: `83b44122` · 2026-12-31

## Delivery boundary

PR A is the implemented Mastra lifecycle. PR B ends at T017. The next work after acceptance is Mastra reliability, beginning with [#345](https://github.com/workhold/doca/issues/345) and [#284](https://github.com/workhold/doca/issues/284). PR C is parked. This revision changes the design only.

This is a `full` change because host authorization, external disclosure, runtime contracts and persisted usage facts are involved. The [five decisions](data-model.md#pr-b-review) were approved for this isolated implementation. Doca owns routing, authority, usage, tools and delivery. The independently running reference process owns its orchestration. No editor behavior or editor package changes are involved.

```text
Ordinary chat    -> existing host scheduler -> Mastra
Personal agent   -> existing MCP service -> explicit MCP grants
Isolated harness -> verified descriptor -> ExternalAssistantRuntime
                     |                   <-> one approved assistant endpoint
                     +-> host-authorized reads and AI Hub chat inference
                     +-> check sources and citations -> one test result
```

## PR B implementation sequence

### T012 · Admission and readiness

Use a host-private external descriptor validator adjacent to the [registry](../../apps/server/src/services/ai/runtime/registry.ts). Follow [B1 and B2](data-model.md#pr-b-review). A signature, compatible SDK range, contract version, allowed destination, approval of data classes and live capability checks are all required. Reject identity conflicts, unsigned or altered manifests, unsupported memory and unavailable required tools or model slots. Readiness returns bounded reason codes and version information. It sends no documents or inference requests.

Use a separate registry and database in the harness. Only its dedicated test worker may claim fixture jobs. Leave [production composition](../../apps/server/src/plugins/composition.ts), the private v2 runtime contract, business plugin loader and ordinary Mastra factory unchanged. No new public SDK, HTTP selector, environment switch, installation path, store UI or deployment component.

### T013–T014 · External turn v1

Implement a host adapter using `AssistantRuntime.execute` and current host checks. Reject external `resume` before network or billing. The host owns a live isolated member job, lease and budget. The remote process receives only the projected request. Never serialize internal `AssistantExecutionRequest`, context, job or tool handles.

| Direction | Proposed wire behavior |
| --- | --- |
| Host to reference process | HTTPS POST to the preapproved turn path with protocol version, opaque turn ID, round, deadline and sanitized question or result of one host action. Include only admitted schemas and opaque resource handles. |
| Process to host | UTF-8 NDJSON records with the same version, turn ID, round and strictly increasing sequence. Allow bounded progress, text deltas and host-issued citation handles. |
| Round boundary | Exactly one last record, either a tool request, a chat inference request, a final answer or a bounded error. Verify the complete round and clean EOF before acting. A request ends the round. Doca validates and executes at most one action and POSTs its result as the next round of the same turn. No callback URL or second user turn. |
| Completion | Require one final result for success. Buffer untrusted text until the host verifies output. Only host-defined progress may be visible earlier. Close on cancellation, loss of trust, expiry, unknown or duplicate events, out-of-order data, trailing bytes or an incomplete round. No automatic reconnect or replay. |

Start with limits of 64 KiB per record, 1 MiB aggregate decoded response bytes, 256 records and 16 host actions per turn, 30 seconds idle and 120 seconds total. Apply lower host step, time, token and cost limits first. Bound outbound projections too. Reject oversize data before buffering or invoking tools. Use the same abort signal across transport, inference and tools. Unknown completion is an interruption. A remote error never supplies the user-facing message or a destination.

### T015 · Read tools and evidence

Use the [existing handlers](../../apps/server/src/services/ai/runner.ts) through a small host-owned interface. Keep the original authorization and resource recording. Do not forward the complete tool catalog or invoke a user's MCP service.

| Allowed operation | External result and final check |
| --- | --- |
| `knowledge_search`, `file_search` | Bounded hits in the approved scope. Recheck every disclosed resource, including file identity and current metadata. A search hit alone cannot substantiate an unseen document body. |
| `rag_retrieve` | Require current RAG access, site enablement, approved source and snippet. Validate content hash and anchor against the current source. |
| `document_outline`, `document_read` | Bounded structure or sections. Record document identity, revision and a digest of disclosed content. Never grant write or download authority. |

Check the member, session, active job, lease, model permission and policy before each operation, before sending any result out and before delivery. Keep a host-only map of every disclosed source and citation handle. Recheck **all** disclosed sources even when omitted from the answer. Changed, deleted or inaccessible sources invalidate delivery. Resolve citations from this turn only. Never turn model-provided links or IDs into evidence. Preserve the existing Mastra review and delivery semantics.

### T016 · Inference, accounting and failure cases

Use the current [host](../../apps/server/src/services/ai/runtime/lifecycle.ts) and [meter](../../packages/core/src/modules/ai/usage.ts) for chat and indirect retrieval attempts. Enforce [B4 and B5](data-model.md#pr-b-review) with a per-attempt host action sequence. Mark an action claimed before reservation or any provider I/O. Remote action IDs do not grant permission or deduplicate charges. Recheck lease and cancellation immediately before sending. Disable opaque transport retries. Every newly admitted provider attempt must have its own reservation. A repeated event, failed delivery or uncertain provider result cannot initiate another call.

Use a controlled endpoint to force invalid frames, denied tools, policy changes, loss of lease, unknown cost, duplicate results and cancellation. Exercise old and new snapshot reads using isolated SQLite and PostgreSQL 17/18. Keep exact evidence in [validation.md](validation.md). Recheck the ordinary Mastra, browser and MCP paths.

### T017 · Independent reference assistant required

Run a separately approved reference process outside the Doca host over mutually authenticated TLS. It may issue a read, request host-mediated chat inference and return a cited answer. Use an approved real model, a disposable test member and synthetic content. Record destination, egress scope, limits, duration, call attribution and denial or cancellation evidence. Neither a protocol double nor a successful model probe completes T017. If authorization or the endpoint is unavailable, leave T017 pending and report the gap. No production rollout is part of acceptance.

## Stop and recovery

Stop the harness and revoke the test trust entry. Abort streams, settle known usage and retain unresolved calls for review. Verify ordinary jobs still dispatch to Mastra, old checkpoints are readable and no test selector, secret, package or external queue item remains. Preserve audit and billing records. See [recovery and future records](data-model.md).

## PR C deferred

T018–T023 stay out of PR B. A future restart must separately approve package and policy persistence, immutable session and job bindings, checkpoint recovery, old clients, backups and mixed-worker handling. Only then consider administrator installation, enablement, selection, switch-back, emergency stop, member notices and two-instance recovery. T024–T025 close the whole SDD later. PR B must still document its actual internal contracts and limitations at delivery.

[Current AI contract](../../docs/ai-runtime-contract.md) · [Plugin development](../../docs/plugin-development.md) · [Database evolution](../../docs/database-schema-evolution.md)
