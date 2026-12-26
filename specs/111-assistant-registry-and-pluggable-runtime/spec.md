# Feature Specification: Assistant registry and pluggable runtime

**Level**: full
**Status**: accepted
**Created**: 2026-12-27
**Decision**: The owner authorized documenting and merging the P1 scope and the PR A/B/C breakdown. Acceptance covers this planning baseline only. Implementation, activation and the proposed stored-format decision remain outside this authorization.

## Scope

Can two different assistants answer through the same Doca conversation service while Doca retains control of access, approvals, cost and delivery? [SDD 109](../109-assistant-runtime-contract/spec.md) isolated Mastra imports. In Doca 0.3.39 at [143a0c11](https://github.com/workhold/doca/commit/143a0c11d62c8d7fd43935f37af348f3288eed3e) the server still delegates both execution paths to the same runner. Registering a new model, skill or tool alone cannot change who plans and resumes a turn.

P1 would keep `default.doca-assistant` (Mastra) as the production default. A second, read-only knowledge assistant would run only in isolated verification. Both would use the existing chat endpoint, queue, access rules, model accounting, history and event stream. One job keeps its original assistant through retries, waits and restarts. A missing implementation stops the job with a reason the operator can act on.

| Delivery | Independently reviewable outcome |
| --- | --- |
| PR A · Host lifecycle | The existing assistant keeps its behavior while Doca gains a single place to enforce execution authority and publish results. |
| PR B · Second assistant | A different planning loop answers from authorized documents, cites its evidence and declines writes. |
| PR C · Durable routing | New chat jobs record their assistant. A new worker can recover valid work after restart and isolate damaged or incompatible work. |

The milestone covers trusted, embedded implementations. It excludes production switching, new user or team settings, public SDK changes, external processes, new MCP services, desktop dispatch, credentials, a store and a new memory engine. Browser restrictions, independent MCP executions, document suggestions, standalone image and knowledge-book jobs retain their own entry rules. No editor, collaboration, transport or client storage changes are proposed.

## User Scenarios & Testing

### US1 · Keep the default assistant predictable (Priority: P1)

1. A member asks the default assistant to create a document. Current chat policy governs the request. Approval, rejection, background waits, image review and final delivery still work. A local agent using an existing MCP grant continues independently.
2. While an answer is streaming, the member cancels or access is revoked. The old worker loses authority to use tools or deliver a late answer. Committed work and real usage remain accounted for.
3. An operator runs two instances. Closing one during a claim drains its work without disabling the other instance or transferring an in-flight job to another assistant.

### US2 · Answer from selected evidence (Priority: P1)

1. In an isolated instance, a member asks which problems recurred in two retrospectives. The knowledge assistant searches, reads and produces a single answer with references the member can open. The member can reload the conversation and inspect progress and usage.
2. With no matching evidence, it says so. With a request to delete an old retrospective, it declines. Neither case delegates to another assistant or expands the authorized scope.
3. A document is withdrawn between retrieval and delivery. No further call or final answer may reuse the withdrawn material. A user without retrieval access cannot obtain it by guessing a tool name.

### US3 · Recover the original task (Priority: P1)

1. A worker saves a safe point after retrieval. The operator changes the test default and restarts against the same database. The original assistant continues once under renewed authority, or Doca explains why the task cannot continue.
2. The client resends a request, retries a stopped job, approves a request or receives a background wake. None of these actions silently changes the assistant or duplicates a committed operation.
3. On upgrade, a valid historical chat can resume under the original default. One corrupt record cannot block the next conversation, hide healthy history or gain approval.

## Acceptance

- **AC-001**: Each instance admits its own enabled, compatible assistants, rejects duplicate and invalid registrations and releases each registration once. Production admits only the existing default. A missing or disabled selection causes an explicit failure.
- **AC-002**: The host enforces one active turn per conversation and the existing concurrency bound. Cancellation, lease loss, revocation and shutdown during a claim prevent further unauthorized work, including late progress, writes and delivery.
- **AC-003**: Default chat preserves approval, refusal, continuation, review, image and attachment behavior. Only the host can publish a pause or completion. Each successful job yields one visible answer and one logical terminal event, even after a failed delivery attempt. A partial save cannot create a usable orphan answer.
- **AC-004**: Existing MCP grants, task ownership and audit survive changes to chat registration. Chat never borrows MCP authority. Browser and plugin entry constraints remain effective. A contribution cannot replace the runtime or grant itself approval.
- **AC-005**: The isolated knowledge assistant completes a real queued turn with search, paged reads, progress, verifiable citations and history, without invoking the default planning or review loop. No evidence yields an explicit insufficient-evidence answer.
- **AC-006**: Only the two authorized read operations are available to that assistant. Empty selection, denied retrieval, revoked access, forged identifiers and write requests yield no out-of-scope data or change to user content, revisions, files or grants, including on direct invocation and resume.
- **AC-007**: Both assistants use an admitted Doca model. Every actual provider attempt retains its own host usage record, including failed and cancelled attempts. Replaying delivery adds no charge. Uncertain usage stays distinguishable from zero.
- **AC-008**: Each new chat job, including browser jobs, has one immutable server-selected binding. Duplicate sends preserve request identity and conflicts. Explicit retries inherit the original assistant and recheck authority. Clients cannot supply trusted routing or state.
- **AC-009**: Only an owned, supported, safe checkpoint can resume. After a real process restart or default change, queued work, retries, approval and dependency wakes use the original assistant or stop explicitly. No replay of unresolved paid requests or writes is automatic.
- **AC-010**: Malformed input, result or checkpoint data is isolated per job during scheduling, recovery, shutdown and user-facing reads. Healthy work proceeds, damaged evidence remains available for diagnosis and no invalid approval expands access.
- **AC-011**: Verified historical chat formats retain their original default and data without a manual inventory or backfill. Unknown formats stop safely. Historical and independent MCP work stay outside chat. Upgrade and recovery demonstrations prevent an old worker from consuming bound jobs.

## Architecture and contracts

The [current runtime contract](../../docs/ai-runtime-contract.md) describes the implemented internal boundary. The [plugin SDK](../../docs/plugin-sdk-contract.md#8-ai-tools-skills-and-usage), [continuations](../../docs/plugin-ai-continuations.md), [MCP](../../docs/mcp.md) and [browser](../../docs/browser-assistant.md) boundaries remain in force. This PR updates only future direction in the current runtime document. The [plan](plan.md) assigns contract updates to the PR that changes each behavior.

## Compatibility decision

**Proposed, awaiting separate agreement.** The [format and recovery proposal](data-model.md) covers 0.3.39 ordinary and browser chat, stored results, historical exclusions and mixed workers. This is a full change because it crosses architectural, authorization and persisted JSON boundaries. This documentation PR introduces no reader, writer, conversion or compatibility behavior. A and B must leave stored formats unchanged. Before implementing C or any earlier compatibility change, record the owner's explicit decision under [repository rules](../../AGENTS.md#compatibility-changes-require-prior-agreement).

## Review guide

Read the [source findings](research.md), [implementation plan](plan.md) and [data decisions](data-model.md) together. [Tasks](tasks.md) and [validation](validation.md) distinguish document review from future acceptance. P1 is complete only when all three slices pass. [Requirements checklist](checklists/requirements.md) · [SDD workflow](../../docs/sdd.md) · [Module index](../../docs/sdd-module-index.md)
