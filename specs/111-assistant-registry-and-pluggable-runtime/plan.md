# Implementation Plan: Assistant registry and pluggable runtime

**Spec**: [SDD 111](spec.md)
**Date**: 2026-12-27

## Summary

Deliver one admin action that switches new team conversations between Mastra and read-only Codex on an already prepared site. A isolates host responsibilities. B integrates Codex in a controlled instance. C adds durable routing, the administrator control and member-facing behavior together. PR A has [local verification](validation.md#pr-a-observations). B and C remain proposed.

```text
admin -> validate installed assistants -> commit site default and revision
new chat -> bind assistant at session creation -> admit job under that session
existing chat -> use session binding -> immutable job binding -> queue and lease
             -> Mastra or hosted Codex -> Doca revalidation, delivery and events

user's local agent -> existing MCP service and grant -> independent MCP job
```

## Technical context and constitution check

The [source findings](research.md) cover Doca 0.3.39 at `143a0c11`, private `@doca/ai-runtime` and `@doca/ai-host` 0.1.0, internal contract `"1"`, Mastra core 1.66.0 and patched memory 1.29.0. Use [package.json](../../package.json) and the [lockfile](../../pnpm-lock.yaml) for exact dependencies. B requires a separately provisioned, pinned Codex executable. Mastra-only installations must continue to start without it.

This full SDD assigns security and durable state to Doca. The server controls trusted composition, identity, ACLs, provider access, usage facts, approvals, audit and delivery. The runtime plans and executes a single turn. [Plugin services](../../docs/plugin-development.md#public-services) keep their existing roles. In-process code remains trusted. Narrow interfaces do not provide process isolation.

A and B leave shared database formats and existing client protocols unchanged. C is conditional on [separate agreement](data-model.md#approval-and-recovery). Stop any earlier slice that would need a compatibility decision and present that decision first. There are no editor interactions, public exports for business plugins or localization changes in this design PR. Keep test data isolated and preserve existing data and credentials.

## PR A · Default assistant under one host lifecycle

### Composition and internal contract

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
4. Keep `meteredModel` for Mastra. Enforce `beginCall`/`settleCall` for each actual attempt from either runtime through the host. Use existing call and attempt IDs, reservations and rate snapshots. No extra turn charge. Recover uncertain attempts through existing pending reconciliation. A retry of delivery cannot initiate another model call.
5. Under the existing user lock and conditional job update, recheck cancellation, live lease, resource and image scope. Use the deterministic `<jobId>-answer` identity and existing message format. A completion must correspond to one matching answer. Reconcile a prior save by identity and ownership before any repeated write. An ambiguous save stops further generation. Prove that an uncommitted answer is absent from visible history, future model context and compaction. If that requires changing stored semantics, stop for compatibility review.
6. Make successful delivery events visible on commit with stable event IDs. PR A writes these existing records in the job transaction. Project the committed assistant event to memory after commit, using the original answer ID. Reconcile missing projections on authorized reads and before compaction. A projection failure cannot requeue generation. Keep existing historical messages, including the failed turns covered by `ai-error-history`. Verify both failed-memory and failed-transaction orderings. A memory call inside the DB callback does not establish cross-store atomicity.

### Tool policy

`ToolGateway` is a task-bound list/call interface over existing handlers. Use the same effective allowlist at discovery and invocation. Validate schemas, cancellation, lease, scope, ACL and applicable approvals before dispatch. Validate outputs and preserve operation receipts, audit and delivery/abort callbacks. Policy comes from the host entry point.

| Caller | Policy |
| --- | --- |
| Mastra chat | Retain existing chat approval choices, including eligible user-configured skips. Preserve browser target constraints. Revalidate the approved operation and arguments before mutation. |
| Contributed tool | Use the current contribution host and `ToolPipeline`. Check real guard and approval wiring. Never infer grant from a schema, skill or registration alone. |
| Existing MCP | Keep service identity, grants, ACL, catalog filtering, independent job, lease, audit and close behavior. No chat dispatch, extra task or new server. |
| Read-only Codex | Allow only the two built-ins below. A hidden, guessed or contributed tool is denied even with approval skips. |

A establishes policy ownership. Keep existing tool closures where possible. B extracts only the handlers it consumes. Update [runtime ownership and implemented contract](../../docs/ai-runtime-contract.md) in A and preserve [SDK section 8](../../docs/plugin-sdk-contract.md#8-ai-tools-skills-and-usage).

## PR B · Codex as the read-only second runtime

Implement a Codex adapter behind the same single-turn contract. In B, select it only through server composition in an isolated installation with a dedicated empty queue and synthetic documents. Fix that selection for the installation's lifetime. No shared production queue or member switch until C. Retain the existing Mastra control. Only protocol doubles belong in tests.

### First prove the integration

Use the [protocol comparison](research.md#codex-integration-evidence) before committing to one transport. Start with a narrow integration experiment. Verify a real upstream call and a forced retry against the existing ledger before building out the adapter. No general-purpose model proxy is planned. Codex must decide when to call the two allowed tools and synthesize an answer. Feeding it a summary already planned by Mastra or by a second Doca planning loop fails this test.

- **Model and accounting.** Start with one real, administrator-configured Responses-compatible model. Verify that a restricted per-job provider route can enforce actor, active lease, allowed model, destination, `ai.call` policy, reservations and host usage recording for each upstream attempt, including retries. Doca holds the provider key. Bind a short-lived capability to the process and job. Deny arbitrary upstreams, model overrides and direct provider egress. Reuse host inference and usage services. A configurable provider URL alone does not establish this capability.
- **Feasibility decision.** A direct CLI call bypasses `meteredModel`. Never manufacture a model ID, count an entire CLI run as one inference or treat self-reported totals as host settlement. If this approach cannot enforce the contract, record the blocker and revisit model admission and usage explicitly before team rollout. Do not substitute another test assistant.
- **Isolation.** Use a fresh process, private working directory and home per attempt. Supply only necessary environment and configuration. Exclude existing user logins, repositories, shell, unrestricted filesystem reads, web tools, other MCP services, skills and hooks. Enforce restrictions outside prompts. Test the effective tools and data paths under concurrent members. If the deployment cannot isolate members, keep Codex unavailable for team selection.
- **Lifecycle.** Bind every callback to the current actor, session, job, live lease and allowed tool. On cancel, timeout, disable or lease loss, revoke the callback and inference capabilities first, interrupt the turn, terminate remaining children and remove temporary state. Discard late events. Keep uncertain usage pending. Use redacted diagnostics.

### Read-only turn

1. Send through `POST /api/v1/ai/sessions/:id/messages`. Check `ai.create` and `ai.rag`. Offer only the member's question and explicitly selected, authorized document references for this turn. Exclude unrelated history, observations, notes, attachments and inherited plugin context. An empty selection prompts the member to select documents without external inference.
2. Bind `ToolContext` to `allowedResources: selectedResourceIds`, `exactResources: true` and `writable: false`. Preserve an empty list as deny-all. Enforce retrieval permission on **both** tool calls, evidence reuse, each model request and delivery. The default chat scope `all` and `sessionSources` cannot widen the selection.
3. Share `knowledge_search` validation, intent handling, source recording and `searchKnowledge`. Use the database document keyword path. Reject file and hybrid requests before media cleanup. Share `document_read`, `readAIDocument` and `documentReadPayload` with bounded pages. Return only required document metadata, text and references. Exclude edit instructions and contributed intents, workflows and acceptance callbacks.
4. Check selected sources before returning each result. Codex can request more pages within configured limits. Relay genuine progress and validate citations against actual reads. Reject invented citations, decline edits and distinguish no evidence from failed retrieval. Publish through the host and keep owner-scoped history.
5. Compare content, revisions, files and grants before and after the entire request, separately accounting for existing first-open initialization and host records. Trap Mastra Agent and delivery-workflow factories on the Codex path. Reuse of host Mastra Memory is allowed. Require real Codex evidence as well as deterministic protocol tests.

## PR C · Team default and durable recovery

Implement the [proposed persistence and recovery rules](data-model.md) only after separate agreement. Complete the binding and recovery work before exposing the admin control within C.

### Administrator experience

Extend the existing AI administration screen and server admin checks. List prepared assistants with readiness, effective model, data destination and capabilities. Before a switch to Codex explicitly warn that new conversations lose editing and other unsupported actions. Check worker readiness, executable version, effective isolation, model configuration and metering without sending team documents. A failed save leaves the previous policy intact. Keep a working path back to Mastra.

Use a version-checked, audited site setting. A successful change takes effect for subsequent new ordinary conversations across instances without restart. Installing binaries, provisioning credentials and upgrading workers are separate operational steps. A request can never install code. An unavailable target after activation pauses admission with an actionable message until an operator restores it or deliberately changes the default.

| Action | New conversation | Existing conversation and in-flight jobs |
| --- | --- | --- |
| Change default, including switching back | Use the new committed choice | Stay on the original assistant, including empty sessions, approval waits, retries and queued turns |
| Disable an assistant | Reject that choice. Require an eligible replacement in the same action if it is the default, or suspend new chat | Fence the disabled runtime across instances, block calls, cancel active work and withhold late results. Retain history and receipts. Re-enabling cannot replay stopped work. |
| Member loses access | Re-evaluate at admission | Recheck on every operation. Stop only affected work and never transfer it to another actor or assistant. |

### Member experience

Show the assistant in the existing chat header and new-conversation screen. For Codex, show read-only limits, the model, destination and selected documents before sending. Hide unsupported actions and reject equivalent direct requests. A new chat picks up the site choice. Members neither supply credentials nor choose a different assistant. Existing model preferences cannot override the admitted Codex model.

Bind even an empty session at creation. Read the current policy transactionally. Reject stale or missing evidence of a required destination notice, preserving the draft for review. Cover Web pending entries, mobile and desktop Web surfaces, plugin launches including `autoSend` and older clients. Keep browser-restricted jobs on Mastra and the original independent MCP service untouched.

Update [runtime](../../docs/ai-runtime-contract.md), [AI guidance](../../docs/ai-efficiency.md), [database evolution](../../docs/database-schema-evolution.md), [deployment](../../docs/deployment.md) and release notes with the actual behavior in the implementing PRs. Keep public plugin APIs unchanged.

## Acceptance mapping

| Acceptance ID | Owning slice and source | Evidence required |
| --- | --- | --- |
| AC-001 | A · composition, registry and private contract | Two instances, rejection, teardown |
| AC-002 | A · runner and core execution | Claim, heartbeat, cancel and close races |
| AC-003 | A · runner, memory, history and events | Default parity and injected failures |
| AC-004 | A · chat policies, MCP and contribution host | Paired chat and MCP calls, browser checks |
| AC-005 | B · real Codex adapter and shared handlers | End-to-end queued answer and factory traps |
| AC-006 | B and C · gateway and source checks | Direct invocation, revoked reads, resume and no content mutation |
| AC-007 | A and B · model and usage | Compare provider attempts to host facts |
| AC-008 | C · ordinary and browser routes | Duplicates, retries and field injection |
| AC-009 | C · scheduler, approvals and continuations | Restart against retained data |
| AC-010 | C · stored-job readers | Corruption mixed with healthy jobs |
| AC-011 | C · format admission and rollout | Old-version fixtures and recovery rehearsal |
| AC-012 | C · admin UI, policy storage and audit | Admin denial, readiness, racing saves and rollback |
| AC-013 | C · session creation, job admission and workers | Two instances, two switch directions and emergency stop |
| AC-014 | C · options, client sends and drafts | Stale, offline and automatic sends under changed destinations |
| AC-015 | B and C · process and provider boundaries | Two users, denied capabilities, interruption and cleanup |

## Validation and recovery

Use the [validation matrix](validation.md) and [ordered tasks](tasks.md). Each PR must pass its own checks before the next depends on it. On A or B failure, stop the isolated application, revoke job capabilities and remove temporary state. Keep production on the default and preserve data. C requires its own tested [upgrade and recovery procedure](data-model.md#approval-and-recovery).
