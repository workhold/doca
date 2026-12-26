# Validation: Assistant registry and pluggable runtime

**Spec**: [SDD 111](spec.md)
**Result**: pending

## Scope

The initial [PR 316](https://github.com/workhold/doca/pull/316) review on 2026-12-27 used Doca 0.3.39 source at `143a0c11`, Node 26.13.0, pnpm 11.25.0 and Vitest 4.1.11. The review traced all three server job insertion paths and the separate memory, queue and approval paths in [source findings](research.md). The [requirements checklist](checklists/requirements.md) covers the proposal only.

### Existing behavior baseline

The following historical run for PR 316 on unchanged application and test code passed 105 tests across 12 files. It used the suites' isolated fixtures. Node emitted its experimental local storage warning. This run establishes the starting behavior only.

```sh
pnpm exec vitest run --maxWorkers=2 \
  tests/ai-runtime-contract.test.ts tests/ai-runtime-facade.test.ts \
  tests/ai-checkpoint.test.ts tests/ai-source-lifecycle.test.ts \
  tests/ai-host-tools.test.ts tests/plugin-ai-capability.test.ts \
  tests/ai-continuations.test.ts tests/mcp.test.ts tests/mcp-review-grants.test.ts \
  tests/browser-assistant.test.ts tests/ai-pending-store.test.ts \
  tests/ai-session-source.test.ts
```

### Document checks

For PR 316, local `pnpm sdd:check`, `pnpm docs:check`, `pnpm docs:build` and `git diff --cached --check` passed. `pnpm test:sdd` passed 13 tests and `pnpm test:docs` passed 6. The team-default revision was reviewed against `d24cf56b`. Local `pnpm sdd:check`, `pnpm test:sdd` (13), `pnpm docs:check`, `pnpm test:docs` (6), `pnpm docs:build` and `git diff --check` passed. Each of 15 acceptance IDs maps to planned work and a verification case. These checks do not establish compatibility approval or runtime acceptance.

## Acceptance results

All cases below are future tests. Use isolated users, documents, storage and database instances. Use protocol doubles for repeatable denial and fault tests. Also run a real pinned Codex executable with an authorized test model and sanitized documents. Count actual provider attempts. Pair success with denial and read back persisted effects after each run.

| Acceptance ID | Slice and tasks | Required observation | Result |
| --- | --- | --- | --- |
| AC-001 | A · T003, T006 | Mount two applications. Reject blank, duplicate, unsupported and runtime-managed entries. Dispose twice, fail a mount, then start again. Verify no leaked registration, cross-instance effect or accidental Codex activation. | Pending |
| AC-002 | A · T004, T007, T009 | Race two claims in one session and across sessions at the limit. Cancel during streaming, expire or renew a lease, revoke access, close mid-claim. Assert no late progress, call, write or answer, including a turn without resources. | Pending |
| AC-003 | A · T004, T007–T009 | Compare early-failure user message, approvals, questions, dependency waits, reviews, image batches, attachments and history. Inject failure before memory save, after it but before DB commit, and after commit before events. Verify one logical turn and no orphan in reads, summaries or later prompts. | Pending |
| AC-004 | A/B · T005, T010, T014 | Send the same create through normal chat and a separately authorized MCP service. Verify their own grant, approval, refusal, audit, task count and receipts. Remove chat registration and repeat MCP. Test a browser target escape and a plugin with missing approval wiring. | Pending |
| AC-005 | B · T013, T015, T016, T025 | Send a real HTTP turn with two selected documents. Observe the Codex process requesting both tools, multiple read pages, scoped citations, progress and one answer after reload. Trap Mastra Agent and review factories. Test a no-match case and a separate Mastra control. | Pending |
| AC-006 | B/C · T012, T014, T015, T019 | Run the evidence isolation cases below, including a resumed job. Compare actual model input, tool output, scope, source records and durable business data. | Pending |
| AC-007 | A/B/C · T004, T006, T009, T013, T015, T021, T025, T026 | Match successful, failed, interrupted and unresolved provider attempts to user, model, job, call and attempt. Replay events and delivery. Require unchanged raw facts, no double settlement and no fabricated zero. | Pending |
| AC-008 | C · T018, T020, T022 | Race same-ID resends, changed content, changed actor, injected fields, retry chains and changed model. Inspect both writers, file snapshots, browser display, job membership and plugin-initiated chat. Verify stable original binding and no duplicate work. | Pending |
| AC-009 | C · T019, T021, T022 | Run the two-process procedure below. Cover approval, refusal, dependency wake, model mismatch, disabled or missing runtime, transient error budget and lost operation response. | Pending |
| AC-010 | C · T019, T021, T022 | Mix malformed and healthy jobs in the same session and across sessions. Test expiry, approval, wake, close, history, session list and browser display. Retain malformed bytes. Require no grant, repeated claim loop or starvation of healthy work. | Pending |
| AC-011 | C · T017, T018, T020, T023 | Exercise the old/new matrix below, including the new session column. Record retained values, actual released fixture versions, activation ordering and safe recovery. | Pending |
| AC-012 | C · T027, T030, T031 | Deny a member's attempted change. Test a missing executable, incompatible version, unavailable model and failed usage check. Verify the previous policy survives and only one concurrent admin save succeeds, with one matching audit record. | Pending |
| AC-013 | C · T027, T029, T030, T031 | Run the live team switch below, including empty sessions, old conversations, disable and re-enable. | Pending |
| AC-014 | C · T028, T031 | Exercise current, stale and offline clients, mobile and desktop Web, direct API calls and plugin auto-send. Verify notices precede sending, unsupported edits are blocked and no draft changes destination silently. | Pending |
| AC-015 | B/C · T013, T015, T025, T026, T027, T030 | Run two real users concurrently. Prove isolation, denied process capabilities, no direct provider bypass and no orphan process or valid callback after cancellation, expiry, failure or disable. | Pending |

## Reproduction requirements for later PRs

### Live team switch

1. Start two workers on the same prepared installation. Keep both running throughout. Prepare members with different resources, an empty saved Mastra conversation, a pending Mastra approval and an unbound draft. Verify a Mastra-only deployment also starts without Codex.
2. As admin, switch from Mastra to Codex. On both instances verify that new conversations use Codex and display the read-only limit, destination and selected scope before sending. A page racing the save must either create the original session first or refresh for confirmation. Verify no external request precedes the required notice.
3. Continue the empty Mastra session and resolve the old approval. Verify both remain on Mastra. Race a second administrator using a stale revision. Verify a vendor configuration save cannot revert the choice.
4. Switch back to Mastra during a Codex turn. New chats use Mastra while the original turn and subsequent messages in its conversation stay with Codex. Disable Codex during another turn. Verify stopped work, readable history, blocked late calls and no replay after re-enabling. Confirm MCP and restricted browser behavior throughout.
5. In both switch directions, including a return to the initial default, replay accepted and unaccepted messages, a stale unbound offline draft, a pre-feature pending record and an automatic plugin launch. Change the destination under an unchanged model ID. Preserve original hashes and text, avoid duplicates, and hold any unconfirmed external send.

### Real Codex evidence

Capture the actual CLI and protocol version, Doca revision, model identity, isolation settings, sanitized tool sequence, usage linkage, timings and exit status. Compare provider requests with settled or pending attempts, including a controlled transport retry. Capture one successful upstream response and distinct ledger entries for the failed and retried attempts during T025. Attempt unlisted tools, arbitrary network and filesystem access, cross-member callbacks, stale leases and a child crash. Check for leaked data in prompts, output, events, logs and temporary storage. Missing credentials or an unsupported transport leave real integration pending.

### Evidence isolation

Give one actor access to A and B, select only A and place a unique canary in B. Include a second actor's inaccessible C. Test an empty selection, a library ID, direct reads of B and C, revoked `ai.rag`, guessed writes, forged citations, a file-evidence query and a registered intent that would mutate content. Deny unlisted callbacks as well as tools. Revoke A between read and inference, during streaming and before delivery. Inspect further provider calls, output, citations and stored answers. Previously sent content cannot be recalled.

Compare initialized documents, file associations and grants before and after the entire HTTP path. Also run first-open documents against an equivalent ordinary host read. Identify any initialization separately from user edits. Keep expected job, usage, source and history writes visible.

### Two-process restart

1. On an isolated site create one queued Codex job, an active Codex job and a Mastra job with a proven safe checkpoint. Capture job, lease, usage and memory identifiers. Include an approval and a dependency wait on Mastra.
2. Stop the original worker. Change the site default and start a different process over the same database and memory. Verify the queued job executes through Codex and Mastra resumes from its checkpoint. Recover active Codex work only with validated safe state. Otherwise require a visible interruption and no silent resend.
3. Repeat with an unavailable assistant, incompatible versions, cross-job state, progress alone, changed destination, revoked source and unresolved attempts. Assert explicit stops without cross-routing, leaked history or duplicate side effects.
4. Exercise approval, refusal, repeated wake, cancellation and explicit retry. Race a renewed lease against expiry. Only the winning transition may change reservations or emit events.

### Old and new records

Follow the [classification and recovery decision](data-model.md) on SQLite and PostgreSQL 17/18. Include real released data, new and pre-feature site settings, nullable and bound sessions, empty sessions, legacy ordinary and browser jobs, current independent MCP, historical MCP, both valid markers, each marker missing alone, null or blank values, unsupported versions, conflicting metadata, syntactically corrupt JSON and completed history. Verify no startup rewrite, compare retained data after repeated and concurrent starts, and account for intentional status transitions separately. Demonstrate that an old worker is excluded before enabling new writes and that no downgrade reclaims bound waiting jobs.

## Evidence and exclusions

Record later runs by exact revision, dependency and database versions, commands, outcomes, failures and exclusions. Keep the initial baseline under `artifacts/verification/111-assistant-registry-and-pluggable-runtime/` and revised planning checks under `artifacts/verification/111-team-default-codex/`. Reusable fixtures belong in `tests/fixtures/`. No Codex integration, team switch, new persistent format, live model, multi-instance upgrade or production deployment has been validated. No full application regression is claimed.

## Contracts and compatibility

Only the [future work section](../../docs/ai-runtime-contract.md#future-work) points to the proposal. Actual internal exports and current storage contracts are unchanged. No separate compatibility agreement is recorded. The review caught the independent browser digest and read-time media cleanup before implementation. Investigation time and documentation cost were not measured.
