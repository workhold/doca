# Feature Specification: Assistant registry and pluggable runtime

**Level**: full
**Status**: accepted
**Created**: 2026-12-27
**Decision**: The owner proposed using real Codex for the second runtime and prioritizing an administrator's choice for the whole team. This updates the planning baseline from [PR 316](https://github.com/workhold/doca/pull/316). Acceptance concerns direction only. Implementation, compatibility, external processing and rollout remain separate decisions.

**Implementation decision (after PR 317)**: The owner authorized PR A only, covering the default assistant, host lifecycle, registry and parity tests. PR B, PR C and compatibility decisions remain open.

## Scope

A site administrator can change which assistant handles **new team conversations** without restarting Doca or asking each member to configure an agent. A member sees the active assistant, its limits and where their question and selected material will go. Their own account and resource permissions always apply.

P1 offers two preconfigured choices. Mastra (`default.doca-assistant`) remains the initial full assistant. Hosted Codex answers questions about explicitly selected documents and cannot edit them. The administrator can switch back. Changing the default leaves existing conversations and their jobs with the original assistant. Disabling an assistant stops its use. Neither action silently reroutes a turn.

This is the product goal for P1. [SDD 109](../109-assistant-runtime-contract/spec.md) isolated Mastra imports, but Doca 0.3.39 at [143a0c11](https://github.com/workhold/doca/commit/143a0c11d62c8d7fd43935f37af348f3288eed3e) still delegates both execution paths to one runner. The earlier plan to build a separate TypeScript question-answering assistant is retired. Codex itself must demonstrate substitution through the existing chat service.

| Delivery | Independently reviewable outcome |
| --- | --- |
| PR A · Host lifecycle | The default assistant keeps its behavior. Doca owns execution authority, delivery and the assistant registry. |
| PR B · Real Codex, read only | An isolated Doca installation uses Codex to search, read and cite authorized documents through a real queued turn. Team activation stays off. |
| PR C · Team switching and recovery | An admin changes the site default and switches back live. Conversation and job bindings survive restarts. Stale clients, revocation and corrupt records fail safely. |

“Team” uses the existing site administration boundary. P1 adds no organization hierarchy, personal assistant selector, member credential store or dynamic package installer. Members can already use their own local agents through [MCP](../../docs/mcp.md). Revisit personal in-product assistants only if teams need simultaneous different assistants inside Doca. This prioritization is a product hypothesis, with no usage-frequency claim.

Ordinary Doca chat is in scope. Browser-restricted chat stays on Mastra. Independent MCP, document suggestions, standalone image tasks and knowledge-book jobs retain their entry rules. Codex writes, remote desktop dispatch, untrusted extensions and a new memory engine are out of scope.

## User Scenarios & Testing

### US1 · Keep the default assistant predictable (Priority: P1)

1. A member requests a document in a Mastra conversation. Chat approvals, refusals, background waits, image review and delivery still work. A local agent using its own MCP grant continues independently.
2. On cancellation, revocation or shutdown during a claim, the old worker loses authority to call tools or deliver a late answer. Committed work and actual usage remain accounted for.

### US2 · Answer from selected evidence with Codex (Priority: P1)

1. A member asks which problems recurred in two selected retrospectives. Codex chooses the allowed search and read tools. Doca shows progress, checks the citations and stores a single answer that the member can reopen.
2. A missing selection asks for material. No matches produce an insufficient-evidence answer. A delete request is declined. No case delegates to another assistant or expands the search to all documents.
3. A second member cannot retrieve the first member's documents, history, tools or process state. Revocation between search and delivery blocks further disclosure. An unavailable Codex reports the problem without falling back.

### US3 · Switch the team default and recover the original task (Priority: P1)

1. The administrator checks Codex readiness, sees the read-only limitation and data destination, and saves it as the default. Members on two servers see Codex in new conversations. An open Mastra conversation, even an empty saved one, keeps Mastra. Switching back has the same rule in reverse.
2. A member comes online with an unsent draft after the switch. Doca preserves the text and selections and obtains confirmation before sending to a changed destination. A stale administrator cannot overwrite a newer decision.
3. A worker restarts after the default changes. Retries, approvals, dependency wakes and resends preserve original ownership. An emergency disable blocks further use and late callbacks. History remains readable under its normal permissions.
4. On upgrade, valid historical chats retain Mastra. One corrupt record cannot stop the next conversation, hide healthy history or grant access.

## Acceptance

- **AC-001**: Each instance admits its own enabled, compatible assistants, rejects duplicate and invalid registrations and releases each registration once. Mastra is the initial default. Only explicitly prepared, healthy assistants are selectable. A missing or disabled selection causes an explicit failure.
- **AC-002**: The host enforces one active turn per conversation and the existing concurrency bound. Cancellation, lease loss, revocation and shutdown during a claim prevent further unauthorized work, including late progress, writes and delivery.
- **AC-003**: Default chat preserves approval, refusal, continuation, review, image and attachment behavior. Only the host can publish a pause or completion. Each successful job yields one visible answer and one logical terminal event, even after a failed delivery attempt. A partial save cannot create a usable orphan answer.
- **AC-004**: Existing MCP grants, task ownership and audit survive changes to chat registration. Chat never borrows MCP authority. Browser and plugin entry constraints remain effective. A contribution cannot replace the runtime or grant itself approval.
- **AC-005**: A real Codex process completes a queued Doca turn with search, paged reads, progress, verifiable citations and history, without invoking the default planning or review loop. No evidence yields an explicit insufficient-evidence answer.
- **AC-006**: Only the two authorized read operations are available to that assistant. Empty selection, denied retrieval, revoked access, forged identifiers and write requests yield no out-of-scope data or change to user content, revisions, files or grants, including on direct invocation and resume.
- **AC-007**: Both assistants use an admitted Doca model under the proposed P1 integration. Every actual provider attempt retains its own host usage record, including failed and cancelled attempts. Replaying delivery adds no charge. Uncertain usage stays distinguishable from zero.
- **AC-008**: Each new chat job, including browser jobs, has one immutable server-selected binding. Duplicate sends preserve request identity and conflicts. Explicit retries inherit the original assistant and recheck authority. Clients cannot supply trusted routing or state.
- **AC-009**: Only an owned, supported, safe checkpoint can resume. After a real process restart or default change, queued work, retries, approval and dependency wakes use the original assistant or stop explicitly. No replay of unresolved paid requests or writes is automatic.
- **AC-010**: Malformed input, result or checkpoint data is isolated per job during scheduling, recovery, shutdown and user-facing reads. Healthy work proceeds, damaged evidence remains available for diagnosis and no invalid approval expands access.
- **AC-011**: Verified historical chat formats retain their original default and data without a manual inventory or backfill. Unknown formats stop safely. Historical and independent MCP work stay outside chat. Upgrade and recovery demonstrations prevent an old worker from consuming bound jobs.
- **AC-012**: Only a site administrator can change the default. Two competing saves at one revision yield one winner and one conflict. A failed readiness check preserves the previous default. Each successful decision is audited without secrets.
- **AC-013**: Without a restart, new ordinary conversations on two instances use the committed default in both switch directions. Existing sessions, including empty ones, and queued or waiting work keep their original assistant. Disabling it stops new work, calls and late delivery without transferring history.
- **AC-014**: Members see assistant identity, read-only capability and destination before sending. Stale pages, offline drafts, plugin launches and incompatible clients cannot silently send to a changed destination or choose another runtime. A rejected send preserves the pending content.
- **AC-015**: Real Codex sessions for two members share no private state or ambient credentials. Unapproved commands, resources, network destinations and tool callbacks are denied. Cancellation, timeout, disable and process failure leave no usable authority or orphan child.

## Architecture and contracts

The [current runtime contract](../../docs/ai-runtime-contract.md) describes the implemented internal boundary. The [plugin SDK](../../docs/plugin-sdk-contract.md#8-ai-tools-skills-and-usage), [continuations](../../docs/plugin-ai-continuations.md), [MCP](../../docs/mcp.md) and [browser](../../docs/browser-assistant.md) boundaries remain in force. This documentation update changes future direction only. The [plan](plan.md) assigns contract updates to the PR that changes each behavior.

## Compatibility decision

**Proposed, awaiting separate agreement.** The [format and recovery proposal](data-model.md) covers site policy, existing and new sessions, job identity, checkpoints, pending messages, older clients and mixed workers. This is a full SDD because it crosses architectural, authorization, deployment and persistence boundaries. A and B leave shared formats unchanged. Before C or any earlier compatibility work obtain the owner's explicit decision under [repository rules](../../AGENTS.md#compatibility-changes-require-prior-agreement).

## Review guide

Read the [source findings](research.md), [implementation plan](plan.md) and [data decisions](data-model.md) together. [Tasks](tasks.md) and [validation](validation.md) distinguish documentation review from future acceptance. P1 requires a real Codex turn **and** an administrator switching the team live. [Requirements checklist](checklists/requirements.md) · [SDD workflow](../../docs/sdd.md) · [Module index](../../docs/sdd-module-index.md)
