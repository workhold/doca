# Implementation Plan: Assistant registry and pluggable runtime

**Spec**: [SDD 111](spec.md)
**Date**: 2026-12-27

## Summary

Prove internal substitution in one milestone. Ship the host boundary first, demonstrate a genuinely different loop in a fixture, then verify routing across restarts. These are proposed PRs. The current PR contains documentation only.

```text
chat request -> Doca admission and job creation -> existing queue and lease
           -> instance registry -> one executor -> outcome
           -> Doca revalidation, delivery, events and recovery

user's local agent -> existing MCP service and grant -> independent MCP job
```

## Technical context and constitution check

The [source findings](research.md) cover Doca 0.3.39 at `143a0c11`, private `@doca/ai-runtime` and `@doca/ai-host` 0.1.0, internal contract `"1"`, Mastra core 1.66.0 and patched memory 1.29.0. Use [package.json](../../package.json) and the [lockfile](../../pnpm-lock.yaml) for exact dependencies. No new framework or storage backend is needed.

This full SDD assigns security and durable state to Doca. The server controls trusted composition, identity, ACLs, provider access, usage facts, approvals, audit and delivery. The runtime plans and executes a single turn. [Plugin services](../../docs/plugin-development.md#public-services) keep their existing roles. In-process code remains trusted. Narrow interfaces do not provide process isolation.

A and B leave database and wire formats unchanged. C is conditional on [separate agreement](data-model.md#approval-and-recovery). Stop any earlier slice that would need a compatibility decision and present that decision first. There are no editor interactions, public exports for business plugins or localization changes in this design PR. Keep test data isolated and preserve existing data and credentials.

## PR A · Default assistant under one host lifecycle

### Composition and proposed internal contract

At `apps/server/src/plugins/composition.ts` and `routes/ai.ts`, compose one `EffectRegistry` per mounted application alongside `AIContributionHost`. Register a factory with its descriptor under `id === assistantId`. Validate nonblank identity, package and contract versions, supported capabilities, model source and enabled state. Freeze a defensive copy including nested capabilities. Keep execution state per job. Reject duplicates and dispose registrations on failed startup or close. No process-global selector, dynamic plugin loading or mutable shared assistant instance.

Change the private contract and its callers together. Assign the revised execution contract a distinct version in A. The current version `"1"` describes a different shape. No legacy interface adapter is proposed. The following describes planned behavior, with names local to Doca.

| Proposed boundary | Responsibility |
| --- | --- |
| `AssistantRuntimeDescriptor.modelSource` | Distinguish `host_managed` and `runtime_managed`. Admit only `host_managed` in P1. Preserve `requireModel`, real `model_id` and admission checks. |
| `execute(request, host, signal)` | Run one new turn from validated input. Doca constructs the job, session and actor context. Expose no raw DB, credentials, queue or authority to settle usage. |
| `resume(request, state, host, signal)` | Run one continuation after Doca validates ownership and the runtime validates its state. No assistant can request a different owner or elevate its scope. |
| `host` | Provide scoped history, metered inference, tool listing and calls, progress, checkpoint and pause operations. Each closure captures the job, lease, actor and signal. Never take these from model output. |
| `completed` | Return answer and evidence references. The host resolves them from authorized operations and owns the final write. |
| `waiting` | Identify an existing host-validated approval or dependency wait. A tool may already have persisted the pause. Return its host receipt and perform no second transition. |
| `failed` or `interrupted` | Return a bounded diagnostic and last safe state if available. Doca determines retry eligibility, preserves uncertain effects and handles thrown errors through the same path. |

Move `pump`, active jobs, cancellation and shutdown to the host. Route Fastify lifecycle hooks, send, approval, wake and cancel through that owner. Maintain a host entry for `externalTools` independent of chat selection. Adjust `runtime/facade.ts` and `runtime/mastra-adapter.ts` so a new executor need not construct Mastra primitives.

Keep the current executor, reviewer, delivery workflow, visual checks, image batches and their private state transitions together behind the Mastra adapter. They decide when an answer is ready and supply reviewed evidence. Existing trusted internal helpers can run the image-specific transaction checks through the host. Do not grant arbitrary executors access to that transaction or duplicate review rules in the scheduler. Preserve the special handling of incomplete first reviews, user questions and clarification turns.

### Authority and delivery

Before runtime-specific planning, the host ensures the submitted user message exists once under the job ID. Preserve the original context, stable `turn/start` and `user/message` event IDs and visibility of a failed submission. Resume must not append the user turn again. Emit events only at their existing authorized stages.

1. Preserve the existing claim order, same-session serialization, concurrency and retry budgets. Claim conditionally, renew only a live matching lease and stop on cancellation, idle timeout, lost authority or browser revocation. Check authority even on paths with no resources. Scope every progress flush to the current attempt.
2. Use host pause operations for approval and continuation checkpoints. Preserve the current wait projection, wake deduplication and attempt accounting. A paused turn must release its lease. A stop request invalidates authority before signaling the executor. On close, stop taking work, await outstanding claims and reconciliation, drain active work, and release factories and storage last.
3. Before inference, tool use, resume and final delivery, recheck active identity, operation permissions, current session and entry boundary, model eligibility where relevant and execution authority. Track resources actually supplied, including dynamic hits, separately from grants. Recheck sources and targets before publication. Retain committed artifacts and charges on revocation.
4. Keep `meteredModel` and `beginCall`/`settleCall` around each real model attempt. Use existing call and attempt IDs, reservations and rate snapshots. No extra turn charge. Recover uncertain attempts through existing pending reconciliation. A retry of delivery cannot initiate another model call.
5. Under the existing user lock and conditional job update, recheck cancellation, live lease, resource and image scope. Use the deterministic `<jobId>-answer` identity and existing message format. A completion must correspond to one matching answer. Reconcile a prior save by identity and ownership before any repeated write. An ambiguous save stops further generation. Prove that an uncommitted answer is absent from visible history, future model context and compaction. If that requires changing stored semantics, stop for compatibility review.
6. Publish existing session events after commit with stable event IDs. If notification fails, recover from the committed job and message, deduplicate events and never re-execute the turn. Verify both failed-memory and failed-transaction orderings. A memory call inside the DB callback does not establish cross-store atomicity.

### Tool policy

`ToolGateway` is a task-bound list/call interface over existing handlers. Use the same effective allowlist at discovery and invocation. Validate schemas, cancellation, lease, scope, ACL and applicable approvals before dispatch. Validate outputs and preserve operation receipts, audit and delivery/abort callbacks. Policy comes from the host entry point.

| Caller | Policy |
| --- | --- |
| Default chat | Retain existing chat approval choices, including eligible user-configured skips. Preserve browser target constraints. Revalidate the approved operation and arguments before mutation. |
| Contributed tool | Use the current contribution host and `ToolPipeline`. Check real guard and approval wiring. Never infer grant from a schema, skill or registration alone. |
| Existing MCP | Keep service identity, grants, ACL, catalog filtering, independent job, lease, audit and close behavior. No chat dispatch, extra task or new server. |
| Read-only fixture in B | Allow only the two built-ins below. A hidden, guessed or contributed tool is denied even with approval skips. |

A establishes policy ownership. Keep existing tool closures where possible. B extracts only the handlers it consumes. Update [runtime ownership and implemented contract](../../docs/ai-runtime-contract.md) in A and preserve [SDK section 8](../../docs/plugin-sdk-contract.md#8-ai-tools-skills-and-usage).

## PR B · Independent knowledge assistant

Register a pure TypeScript executor only by explicit composition in an isolated test application. Select it for ordinary chat in that application alone. Use a fresh isolated queue with one fixed selection for its lifetime. Do not expose it by request field, environment switch, browser path or public plugin API. A and B cannot establish durable routing.

1. Send through `POST /api/v1/ai/sessions/:id/messages`. Bind the fixture scope to the current document and explicit authorized document references for that turn. Intersect with current permissions. Keep `allowedResources: []` when empty, `exactResources: true` and `writable: false`. Never expand from a prior session, a library or a tool result.
2. Require `ai.rag` for the fixture at admission, on direct calls to **both** tools, before evidence reuse and at delivery. Keep default Mastra access rules unchanged. Share `knowledge_search` input validation, `ai.rag`, intent checks, `searchKnowledge` and source recording. Use its database keyword path for this assistant. Decline file, hybrid and unsupported requests before reaching media cleanup. Keep Mastra's current injected search path intact.
3. Share `document_read` scope, `readAIDocument`, `documentReadPayload`, paging and source recording. Return only necessary document metadata, bounded text and reference identifiers. Omit editing instructions, unrelated history, raw native payloads and credentials. Bypass contributed intent routing, workflows and acceptance callbacks for this fixture to prevent effects outside the tool list. Limit pages and prompt size to configured budgets. Report insufficient evidence when needed.
4. Synthesize from those reads with the host model and stream progress. Resolve citations against the host's actual reads and recheck access. Reject forged citations and refuse writes. Cancel through the host. A test provider can supply deterministic content behind the real metering boundary.
5. Compare user content, revisions, files and grants before and after the whole request. Account separately for existing first-read initialization, source tracking, memory, events and usage. Fail tests on any Mastra Agent or delivery-workflow factory invocation for this path. Host-owned Mastra Memory may still serve history. Check a control Mastra turn separately. Record the verification-only boundary in the runtime document.

## PR C · Durable routing

Implement the [proposed format and recovery matrix](data-model.md) only after agreement. Cover both writers and all readers. Apply the same validated routing decision on claim, retry, user decision, wake, expiry and shutdown. Isolate decode failures per row. A bad row must never force another job through recovery or prevent the next claim. Record the actual binding, checkpoint and upgrade rules in the runtime contract, [database evolution contract](../../docs/database-schema-evolution.md), applicable [deployment guidance](../../docs/deployment.md) and release notes in C.

## Acceptance mapping

| Acceptance ID | Owning slice and source | Evidence required |
| --- | --- | --- |
| AC-001 | A · composition, registry and private contract | Two instances, rejection, teardown |
| AC-002 | A · runner and core execution | Claim, heartbeat, cancel and close races |
| AC-003 | A · runner, memory, history and events | Default parity and injected failures |
| AC-004 | A · chat policies, MCP and contribution host | Paired chat and MCP calls, browser checks |
| AC-005 | B · test executor and shared handlers | End-to-end queued answer and factory traps |
| AC-006 | B and C · gateway and source checks | Direct invocation, revoked reads, resume and no content mutation |
| AC-007 | A and B · model and usage | Compare provider attempts to host facts |
| AC-008 | C · ordinary and browser routes | Duplicates, retries and field injection |
| AC-009 | C · scheduler, approvals and continuations | Restart against retained data |
| AC-010 | C · stored-job readers | Corruption mixed with healthy jobs |
| AC-011 | C · format admission and rollout | Old-version fixtures and recovery rehearsal |

## Validation and recovery

Use the [validation matrix](validation.md) and [ordered tasks](tasks.md). Each PR must pass its own checks before the next depends on it. For A or B, stop the isolated application and remove its fixture registration on failure. Keep production on the default and preserve data. C requires its own tested [upgrade and recovery procedure](data-model.md#approval-and-recovery).
