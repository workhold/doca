# Proposed job binding and recovery decision

[SDD 111](spec.md) · [Source findings](research.md) · [Verification cases](validation.md)

**Decision state**: Proposed for PR C. No format change or compatibility implementation is authorized by this document. The affected baseline is the 0.3.39 source at `143a0c11` and verified released fixtures of that format. No arbitrary-version upgrade or downgrade is promised.

## One binding per chat job

Keep the current ordinary or browser input fields at the top level of `ai_jobs.input`. In the same insert, add the following server-only fields. This is a shape illustration, with symbolic version values.

```text
chatInputVersion = 1
runtimeBinding = {
  version: 1,
  assistantId: "default.doca-assistant",
  assistantVersion: descriptor.packageVersion,
  contractVersion: descriptor.contractVersion,
  modelSource: "host_managed"
}
```

`chatInputVersion` identifies the enclosing format so losing the entire binding block alone cannot make a new row look old. `runtimeBinding.version` versions the binding shape. The descriptor contract versions execution, and the assistant package versions the implementation. These values have different lifetimes. The outer marker carries no routing information. There is one authoritative binding, no second registry table, column, session default, index or schema generation change.

Require both markers for new jobs and validate types, nonblank IDs and versions, exact admitted model source, entry constraints and supported descriptor. A single writer helper covers ordinary and browser chat. Do not trust client identity, authority, lease, binding, versions, checkpoint or file snapshot fields. Prevent injection before parsing can strip unknown keys. Keep raw internal fields outside client payloads, events, logs and model prompts. A future configurable assistant would also need an immutable execution configuration revision. P1 has no such setting.

`assistantVersion` records provenance. The default package tracks `HOST_VERSION`. Require an exact match unless an explicitly agreed and tested compatibility rule names the old package, new package, contract and state versions. Never assume a patch version is safe. Never rewrite the original binding, inherit current defaults or silently switch the logical model ID or model source. P1 retains current model admission and per-call configuration checks. It does not freeze a provider endpoint or credentials across restarts under the same model ID. Authentication, permissions, assistant availability, quotas and lease validity remain live checks.

## Classification before execution

Determine origin from trusted session, user, job and service relationships before interpreting chat input. Validate JSON objects and schemas without treating errors as absent values. Do not derive identity from a prompt, display text or model output.

| Stored record | Proposed handling |
| --- | --- |
| Independent MCP execution or historical conversation referenced by `mcp_contexts` | Exclude before chat selection, retries and expiry dispatch. Keep the independent lease, cleanup and audit path. Never reinterpret historical MCP as ordinary chat even when session and model are populated. |
| Both markers absent, verified 0.3.39 ordinary chat | Require an owned non-MCP conversation, real model, matching writer shape and request identity. Validate the sent text, scope, references, attachments, files and any server file snapshot, skill IDs and optional fields against released fixtures. Resolve in memory to `default.doca-assistant` regardless of today's default. |
| Both markers absent, verified 0.3.39 browser job | Recognize the browser writer separately, including its generated context, capture digest, optional target and absence of ordinary `files`. Require the browser session's job membership and live restrictions. Bind to the original default only. Ordinary website jobs in the same conversation must remain distinguishable. |
| Valid new chat | Resolve only the recorded binding. Preserve the restrictions of the originating entry, including browser job IDs, connection and target. |
| Exactly one marker present, explicit null, malformed data, unsupported version, unknown or disabled assistant, incompatible state or ambiguous origin | Never reinterpret as legacy or start fresh. Block execution, leave original input/result intact and expose a bounded reason. An operator can restore the approved implementation or investigate the retained record. |
| Finished history | Preserve original messages, provider metadata, observations, checkpoints, receipts and usage. Never schedule from a history read. Return safe per-record diagnostics for unreadable projections. |

A valid legacy row needs no manual inventory, backfill or startup rewrite. Resume legacy work using the validated legacy Mastra shape and preserve its format on subsequent progress updates. A new retry job uses the new format. Removing **both** markers and all modern evidence could make a corrupt row indistinguishable from a historical row. The markers cannot prove tamper resistance. Test lost individual fields, conflicting result metadata and ambiguous shapes. If evidence cannot support the proposed distinction for a writer, withhold activation for that path and revisit the decision.

## Resend and retry

- **Same job ID.** Authenticate, check the session and current entry, then compare the original canonical request under the existing lock. Preserve ordinary `digest({ session, modelId, input })` over request fields and the separate browser `captureHash(input)` used by display. Exclude server-created binding and snapshots. Revalidate file snapshots and the saved job. A matching resend returns the original job without resolving today's default or creating a second binding. Changed content or owner conflicts.
- **Explicit `retryOf`.** Validate the failed, interrupted or cancelled parent, ownership, session, entry, original input snapshot, retry chain and unresolved image receipts under the existing concurrency guards. Inherit the assistant and model source. A changed model must be an explicit, separately admitted choice under current rules. Never reuse model-specific state with a different model. Resolve a verified legacy parent to the original default and stamp the new job with its admitted descriptor.
- **State transfer.** A retry is a new job. Validate each candidate against its own parent and current scope before importing allowed safe state into a new host-owned checkpoint. Do not copy lease, pending approvals or grants. Matching only `modelId` is insufficient. Verify the inherited binding before returning an existing retry by digest. Reject a conflicting retry, an invalid chain or an unresolved operation. A future explicit assistant selection would require a separate decision on client request identity.

## Checkpoints and transitions

Keep `ai_jobs.result.progress` for display and `result.messageId` for completion. Preserve `result.checkpoint`, including current Mastra messages, model output metadata, image batches, plan and versioned `continuations` where applicable. Avoid wrapping the current checkpoint in a new payload that would break existing readers.

For new resumable rows, add a host-written sibling `result.checkpointMeta` with its own format version, job, user, session and model IDs, a validation fingerprint of the exact original binding, the runtime state version and the resource IDs actually used. Compute the fingerprint on a fixed ordered representation of binding fields. It is a consistency check, never a routing or authorization source. The runtime validates its own bounded state. The fixture needs only document and revision references and a safe step, with no copied bodies, access tokens or credentials. Re-read evidence under current access and reject unavailable or changed state that cannot be reconciled.

Use one classification policy on dispatch, lease expiry, transient failure, close, retry, approval and continuation. Preserve checkpoint metadata when progress, image or wake handlers update results. Distinguish valid waits, partial state and terminal results before interpreting the checkpoint.

| Observation | Host action |
| --- | --- |
| New queued job, no prior attempt or effects | Acquire a live lease and execute once under the resolved assistant. |
| Only progress, empty result after an attempt, or no safe checkpoint | Never call `resume` from truthiness. Only an independently proven fresh execution or explicitly authorized safe retry may start. Otherwise interrupt and retain the evidence. |
| Recoverable work | Validate job, actor, session, model, origin, exact binding, state version, complete exchanges, receipts and phase. Validate legacy state against its own approved rules. Reauthorize, claim conditionally and resume only the original assistant. Preserve attempt limits and non-retryable review failures. |
| Approval or dependency wait | Preserve `awaiting_approval` and the current progress/continuation projection. Validate the pending decision, owner, binding and recoverability in the host transition before extending grants or queuing. Ordinary rejection cancels. Browser rejection can return to its existing decision path. Neither may perform the rejected action. Repeated decisions and wake notifications must not duplicate work. Cancellation remains available without a usable checkpoint. |
| Expired lease or worker closing | Compare the observed lease, status and cancellation state, and for expiry recheck the deadline. Only the winning transition can requeue or interrupt, move affected reserved calls to pending and emit events. A renewed lease wins over a stale scan. Never automatically repeat an uncertain provider request or mutation. |
| Damaged row or incompatible checkpoint | Fail or interrupt only the affected runnable job through a guarded existing status transition. Do not invent a new SQL status. Preserve raw data, redact diagnostics and continue scanning. A malformed result cannot invalidate an entire session view, masquerade as revoked access, enter later prompts or grant approval. |

Cover `runner.ts` progress and previous-plan reads, `routes/ai.ts`, `routes/browser-assistant.ts`, `conversation.ts`, `continuations.ts`, `image-retry-guard.ts`, image batch input parsing and `image-saved-revision.ts`. Keep the existing approved [independent MCP behavior](../../docs/database-schema-evolution.md#approved-independent-mcp-executions-2026-11-01). No migration of memory, historical tasks or MCP receipts is proposed.

## Approval and recovery

Before C, record a separate owner decision covering the markers, checkpoint metadata, legacy shape recognition, retry transfer, supported version pairs, failure behavior and rollout below. Apply the [database evolution contract](../../docs/database-schema-evolution.md) even with unchanged DDL. A changed format or newly discovered historical writer reopens the decision.

1. **Verify first.** Retain released old-version data and memory on isolated SQLite and PostgreSQL 17 and 18. Test fresh, repeated and concurrent startup, old and new queued work, malformed rows, retries, partial saves and rejection without partial conversion. Record the actual released build and hashes. Source fixtures alone cannot establish release upgrade support.
2. **Single instance.** Back up the database, memory, storage and required keys together. Replace the old process before starting new writes. Valid historical chats are recognized automatically. No per-job migration or manual inventory is expected.
3. **Multiple instances.** Old workers can claim any queued conversation with a model and ignore bindings. Keep new-format admission and second-assistant selection off until every worker, writer, wake handler and scheduled replica has been upgraded and old claims have drained. Verify versions and exclude stale replicas before enabling writes. If coordinated activation is unavailable, quiesce intake and stop all old workers before replacement. No mixed-worker routing guarantee.
4. **Recovery.** Stop intake, fence old workers, revoke outstanding authority, retain pending approvals, continuations, calls and receipts, and preserve post-backup work. Recover on a binding-aware build or roll forward. Never let an older binary consume bound jobs, including future wakes and retries. Rehearse restoration on an isolated copy and reconcile later writes before any separately approved restore. Never reset live data or assume downgrading the image restores compatibility.
