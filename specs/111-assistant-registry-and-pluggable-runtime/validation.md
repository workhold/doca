# Validation: Assistant registry and pluggable runtime

**Spec**: [SDD 111](spec.md)
**Result**: pending

## Scope

On 2026-12-27 the documentation review used Doca 0.3.39 source at `143a0c11`, Node 26.13.0, pnpm 11.25.0 and Vitest 4.1.11. The review traced all three server job insertion paths and the separate memory, queue and approval paths in [source findings](research.md). The [requirements checklist](checklists/requirements.md) covers the proposal only.

### Existing behavior baseline

The following local run on unchanged application and test code passed 105 tests across 12 files. It used the suites' isolated fixtures. Node emitted its experimental local storage warning. This run establishes the starting behavior only.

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

Local `pnpm sdd:check`, `pnpm docs:check`, `pnpm docs:build` and `git diff --cached --check` passed. `pnpm test:sdd` passed 13 tests and `pnpm test:docs` passed 6. Check the PR body with `pnpm sdd:check --pr-event` and record revision-specific CI results on the documentation PR. Structural checks cannot approve compatibility or establish runtime acceptance.

## Acceptance results

All cases below are future tests. Use isolated users, documents, storage and database instances. Keep deterministic provider stubs behind the real host meter and trace the actual invocation count. Pair success with denial and read back persisted effects after each run.

| Acceptance ID | Slice and tasks | Required observation | Result |
| --- | --- | --- | --- |
| AC-001 | A · T003, T006 | Mount two applications. Reject blank, duplicate, unsupported and runtime-managed entries. Dispose twice, fail a mount, then start again. Verify no leaked registration, cross-instance effect or production fixture. | Pending |
| AC-002 | A · T004, T007, T009 | Race two claims in one session and across sessions at the limit. Cancel during streaming, expire or renew a lease, revoke access, close mid-claim. Assert no late progress, call, write or answer, including a turn without resources. | Pending |
| AC-003 | A · T004, T007–T009 | Compare early-failure user message, approvals, questions, dependency waits, reviews, image batches, attachments and history. Inject failure before memory save, after it but before DB commit, and after commit before events. Verify one logical turn and no orphan in reads, summaries or later prompts. | Pending |
| AC-004 | A/B · T005, T010, T014 | Send the same create through normal chat and a separately authorized MCP service. Verify their own grant, approval, refusal, audit, task count and receipts. Remove chat registration and repeat MCP. Test a browser target escape and a plugin with missing approval wiring. | Pending |
| AC-005 | B · T013, T015 | Through HTTP ask about two selected documents. Trap both Mastra factories. Observe queued execution, multiple read pages, progress, scoped citations, one answer after reload and an explicit no-match response. Verify the traps with a separate default control. | Pending |
| AC-006 | B/C · T012, T014, T015, T019 | Run the evidence isolation cases below, including a resumed job. Compare actual model input, tool output, scope, source records and durable business data. | Pending |
| AC-007 | A/B/C · T004, T006, T009, T013, T015, T021 | Match successful, failed, interrupted and unresolved provider attempts to user, model, job, call and attempt. Replay events and delivery. Require unchanged raw facts, no double settlement and no fabricated zero. | Pending |
| AC-008 | C · T018, T020, T022 | Race same-ID resends, changed content, changed actor, injected fields, retry chains and changed model. Inspect both writers, file snapshots, browser display, job membership and plugin-initiated chat. Verify stable original binding and no duplicate work. | Pending |
| AC-009 | C · T019, T021, T022 | Run the two-process procedure below. Cover approval, refusal, dependency wake, model mismatch, disabled or missing runtime, transient error budget and lost operation response. | Pending |
| AC-010 | C · T019, T021, T022 | Mix malformed and healthy jobs in the same session and across sessions. Test expiry, approval, wake, close, history, session list and browser display. Retain malformed bytes. Require no grant, repeated claim loop or starvation of healthy work. | Pending |
| AC-011 | C · T017, T018, T020, T023 | Exercise the old/new matrix below. Record retained values, actual released fixture versions, activation ordering and safe recovery. | Pending |

## Reproduction requirements for later PRs

### Evidence isolation

Give one actor access to A and B, select only A and place a unique canary in B. Include a second actor's inaccessible C. Test an empty selection, a library ID, direct reads of B and C, revoked `ai.rag`, guessed writes, forged citations, a file-evidence query and a registered intent that would mutate content. Deny unlisted callbacks as well as tools. Revoke A between read and inference, during streaming and before delivery. Inspect further provider calls, output, citations and stored answers. Previously sent content cannot be recalled.

Compare initialized documents, file associations and grants before and after the entire HTTP path. Also run first-open documents against an equivalent ordinary host read. Identify any initialization separately from user edits. Keep expected job, usage, source and history writes visible.

### Two-process restart

1. In a fresh isolated service register both assistants and select the knowledge fixture for ordinary chat. Create one queued job and stop another at a durable post-read checkpoint before synthesis. Capture job, lease, usage and memory identifiers.
2. Terminate the first process. Start a different process over the same database and memory with Mastra as the default. Exercise conditional lease expiry and the existing recovery path. Check that the queued job executes and the interrupted job resumes under their original assistant. Verify actual factory calls, current permissions, answer IDs, event IDs, receipts and provider attempts.
3. Repeat with the original assistant unavailable, a changed contract or state version, cross-job state, missing private data, progress alone, denied source and uncertain paid or write effects. Assert explicit stops without cross-routing or duplicate side effects.
4. Reverse the default change for Mastra jobs waiting on approval and dependency completion. Exercise approval, rejection, repeated wake, retry and cancellation. Race a renewed lease against the expiry scan. Verify only the winning transition updates reservations or emits events.

### Old and new records

Follow the [classification and recovery decision](data-model.md) on SQLite and PostgreSQL 17/18. Include real released data, legacy ordinary and browser jobs, current independent MCP, historical MCP, both valid markers, each marker missing alone, null or blank values, unsupported versions, conflicting metadata, syntactically corrupt JSON and completed history. Verify no startup rewrite, compare retained data after repeated and concurrent starts, and account for intentional status transitions separately. Demonstrate that an old worker is excluded before enabling new writes and that no downgrade reclaims bound waiting jobs.

## Evidence and exclusions

Record later runs by exact revision, dependency and database versions, commands, outcomes, failures and exclusions. Local raw evidence belongs in `artifacts/verification/111-assistant-registry-and-pluggable-runtime/`. Reusable fixtures belong in `tests/fixtures/`. This PR tests no new runtime, persistent format, live model, remote CLI, multi-instance upgrade or production deployment. No full application regression is claimed.

## Contracts and compatibility

Only the [future work section](../../docs/ai-runtime-contract.md#future-work) points to the proposal. Actual internal exports and current storage contracts are unchanged. No separate compatibility agreement is recorded. The review caught the independent browser digest and read-time media cleanup before implementation. Investigation time and documentation cost were not measured.
