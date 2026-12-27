# Validation: Assistant registry and pluggable runtime

**Spec**: [SDD 111](spec.md)
**Result**: partial

## Scope

The initial [PR 316](https://github.com/workhold/doca/pull/316) review on 2026-12-27 used Doca 0.3.39 source at `143a0c11`, Node 26.13.0, pnpm 11.25.0 and Vitest 4.1.11. The review traced all three server job insertion paths and the separate memory, queue and approval paths in [source findings](research.md). The [requirements checklist](checklists/requirements.md) covers the proposal only.

### PR A implementation baseline

Completed authorized slice T001–T011 on `b1e6fc88` (Doca 0.3.39, Node 26.13.0, pnpm 11.25.0). Doca owns this private contract and the server lifecycle. No change to editor packages, public plugin API, stored formats, compatibility rules, MCP protocol or assistant routing. The original 12 suites plus `ai`, `ai-continuation-runner`, `ai-delivery`, `ai-history`, `ai-history-flow` and `ai-pending-delivery` passed before extraction (217 tests in 18 files, two workers). PR B and C remain pending.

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

PR A results cover isolated users, documents, storage and database instances. The remaining slices are planned. For B and C use isolated users, documents, storage and database instances. Use protocol doubles for repeatable denial and fault tests. Also run a real pinned Codex executable with an authorized test model and sanitized documents. Count actual provider attempts. Pair success with denial and read back persisted effects after each run.

| Acceptance ID | Slice and tasks | Required observation | Result |
| --- | --- | --- | --- |
| AC-001 | A · T003, T006 | Mount two applications. Reject blank, duplicate, unsupported and runtime-managed entries. Dispose twice, fail a mount, then start again. Verify no leaked registration, cross-instance effect or accidental Codex activation. | A passed locally. `ai-runtime-contract` and `ai-runtime-facade` cover two apps, a failed mount, cleanup, per-turn construction and invalid registrations. `ai-runtime-lifecycle` rejects an absent factory and a forged wait. |
| AC-002 | A · T004, T007, T009 | Race two claims in one session and across sessions at the limit. Cancel during streaming, expire or renew a lease, revoke access, close mid-claim. Assert no late progress, call, write or answer, including a turn without resources. | A passed locally. `ai-runtime-scheduler`, `ai-checkpoint`, `ai-source-lifecycle` and `ai-runtime-lifecycle` cover ownership races, shutdown, expired leases, account revocation and late progress. |
| AC-003 | A · T004, T007–T009 | Compare early-failure user message, approvals, questions, dependency waits, reviews, image batches, attachments and history. Inject job and event commit failures, a failed memory save and a lost save acknowledgement. Verify one logical turn and no orphan in reads, summaries or later prompts. | A passed locally. SQL failure injection covers job status, assistant event and turn end. Memory failure and lost acknowledgement tests cover restart, compaction and next-turn repair. See the ordering note below. |
| AC-004 | A/B · T005, T010, T014 | Send the same create through normal chat and a separately authorized MCP service. Verify their own grant, approval, refusal, audit, task count and receipts. Remove chat registration and repeat MCP. Test a browser target escape and a plugin with missing approval wiring. | A passed locally. `mcp`, `ai-host-tools`, `plugin-ai-capability` and `browser-assistant` cover separate jobs, authorization and denial. B remains open. |
| AC-005 | B · T013, T015, T016, T025 | Send a real HTTP turn with two selected documents. Observe the Codex process requesting both tools, multiple read pages, scoped citations, progress and one answer after reload. Trap Mastra Agent and review factories. Test a no-match case and a separate Mastra control. | Pending |
| AC-006 | B/C · T012, T014, T015, T019 | Run the evidence isolation cases below, including a resumed job. Compare actual model input, tool output, scope, source records and durable business data. | Pending |
| AC-007 | A/B/C · T004, T006, T009, T013, T015, T021, T025, T026 | Match successful, failed, interrupted and unresolved provider attempts to user, model, job, call and attempt. Replay events and delivery. Require unchanged raw facts, no double settlement and no fabricated zero. | A passed locally with provider doubles. `ai`, `ai-runtime-scheduler` and `ai-runtime-lifecycle` check the ledger, stale claims and projection replay. B and C remain open. |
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

## PR A observations

The PR A working tree is based on `b1e6fc88bd84`. Local checks used Node 26.13.0, pnpm 11.25.0, Vitest 4.1.11, SQLite 3.53.4 and isolated provider doubles. PostgreSQL runs used a separate 16.15 cluster on a private Unix socket, a new schema per fixture and SQLite for the separate Mastra memory store. Redis tests used a temporary loopback-only 8.12.2 instance. Both test servers were stopped after verification.

| Check | Evidence |
| --- | --- |
| `pnpm exec tsc --noEmit` and `node docker/prune-runtime-modules.mjs .` | Passed. The Docker check was a dry run. No image build or deployment. |
| `pnpm exec vitest run --maxWorkers=1 tests/ai-runtime-*.test.ts tests/ai-checkpoint.test.ts` | 6 files, 46 passed on SQLite. The checkpoint tests instrument the actual per-turn factory. They verify original context and one persisted edit after three shutdown or lease-recovery scenarios. |
| `DOCA_TEST_POSTGRES` with the runtime, source, tool, plugin, MCP and browser suites below | 12 files, 92 passed. Includes failed commit, event and memory writes, revocation of an account and withdrawal of a dynamically read document before final delivery. |
| PostgreSQL-only cases in `module-boundaries`, `plugin-databases`, `plugin-postgres-permissions` and `schema-reconciliation-postgres` | All eight conditional tests passed in a dedicated run. |
| `DOCA_TEST_REDIS_URL` with `realtime-cluster`, `collaboration` and `plugin-monitoring-cluster` | 3 files, 13 passed, including all three Redis-only tests. |

The final default run used `DOCA_PDF_PYTHON="$PWD/.local/pdf-renderer/python" pnpm test --maxWorkers=2` with a prepared local renderer. It passed 4,003 tests across 395 files. The 11 conditional tests in the 4,014-test collection were skipped in that run. The separate service runs above passed all eight PostgreSQL cases and all three Redis cases. Counts overlap across suites. Node emitted its experimental local storage warning.

To replay the server integration matrix, set `DOCA_TEST_POSTGRES` to a disposable test cluster with permission to create fixture schemas, roles and databases. Clear it to run the same cases on SQLite. The default run uses an isolated PDF renderer interpreter for the unrelated renderer suites.

```sh
pnpm exec vitest run --maxWorkers=1 tests/ai-runtime-*.test.ts \
  tests/ai-source-lifecycle.test.ts tests/ai-host-tools.test.ts \
  tests/plugin-ai-capability.test.ts tests/mcp.test.ts tests/mcp-review-grants.test.ts \
  tests/browser-assistant.test.ts tests/browser-assistant-empty-scope.test.ts
```

### Faults and parity

On the original implementation, aborting the completion update could leave an answer in memory for a failed job. Failing the final event write could leave the job completed with a partial feed. Disabling a user during an empty-scope turn did not prevent delivery. A later fault test caught progress that still contained the disabled user's model output. The current tests check both the final answer and late text or reasoning.

The host now commits successful job status and final events in one transaction. This removes the original ordering in which a memory write could precede a rolled-back status or a final event could be lost after commit. The separate history store receives the answer after commit. Tests interrupt this projection both before the write and after storage has saved the answer, then read the conversation or issue a new model request. The original usage record remains unchanged. The default executor's review, clarification, image and continuation rules remain in the trusted turn.

An approval fixture reused the same provider tool ID on resume. The old finalizer could lose the remaining feed on a digest collision. The regression now checks both tool results, one answer, one final event and one operation. Shutdown and expired-lease replay also verify that retry instructions do not overwrite the saved user's original prompt context.

The compatibility re-audit reproduced an old worker writing `<jobId>-answer` before its SQL delivery transaction committed. PR A now checks for that answer before resuming a checkpoint. It preserves the existing memory message, records an explicit failed task and emits no second provider request or assistant answer event. The cross-version regression and the eight-file lifecycle, memory, registry, scheduler, MCP and browser run passed after this fix. The remaining historical projection and plugin approval behavior changes are documented below and are not silently treated as unchanged.

The plugin tests exercise the existing guard pipeline. A tool declared `approval: "always"` without an approver and a contribution withdrawn from the MCP channel are denied on invocation. Chat approval choices and independent MCP grants still apply to their original channels. No new plugin approval UI is included.

### PR 318 recovery review

The follow-up to `5badfe55` covers AC-002, AC-003 and AC-007 without changing
the stored job or memory formats. The retry classifier looks for a marked
initial image-review error through nested causes. A cycle, a throwing getter
or the 64-object limit ends the search safely. With the default assistant
registered, the recovery tests preserve an existing answer and the job result
with either a checkpoint or an empty result. Neither case starts a provider
call, creates a usage record or emits a new answer.

Chat dispatch, external tool preparation and the expiry scan share the same
top-level result parser. A malformed or non-object result raises an internal
409 error. Queued tasks fail with the original bytes intact. Expiry handling
still interrupts the affected task and continues the scan. Nested checkpoint
validation and history display remain part of AC-010.

The initial local repair run with
`DOCA_PDF_PYTHON="$PWD/.local/pdf-renderer/python" pnpm test --maxWorkers=2`
passed 4,016 tests in 396 files with 11 conditional skips. After the expiry
scan adopted the parser and the recovery fixtures registered the default
assistant, the focused SQLite run passed 98 tests in nine suites. Both initial
connection failure cases in `ai-image-batch-autoreview-flow` passed separately.
TypeScript, SDD and documentation checks passed. Logs include
`after-fixes-full.log` and `pr318-recovery-focused.log`.

A separate PostgreSQL 16.15 run of the state, scheduler and lifecycle suites
passed 31 of 32 tests, including all new cases. The in-flight account revocation
case sometimes observed a reserved call before settlement. One of four isolated
repeats reproduced the ordering. See `pr318-recovery-postgres.log` and
`pr318-pg-revocation-repeat.log`. Redis was not rerun for these repairs.

### Early stream exit (AC-002, AC-007)

Two SQLite checks reproduced the race on `abec6f92`. With delayed provider
frames the disabled user's task ended before usage was confirmed. With a
pending step callback the stream consumer returned before that callback.
Mastra 1.66 detaches the event subscriber on early exit while the underlying
reader continues. The adapter now waits for that same reader. The original
consumer error, cancellation signal and authorization checks are preserved.
No stored formats or retry policy changed.

Both checks passed after the fix. The revocation test asserts a single
confirmed call with the expected input and output tokens and no answer or
late content. The SQLite runtime, checkpoint, source, stream, host tool, MCP
and browser run passed 120 tests across 13 suites. The state, scheduler and
lifecycle suites passed all 32 tests on a new PostgreSQL 16.15 cluster.
Four additional runs of the revocation case passed there. The cluster was
stopped. See `pr318-stream-red.log`, `pr318-stream-green.log`,
`pr318-stream-focused.log` and `pr318-stream-postgres.log` under the PR A
artifacts directory.

The wider regression run on `70241071` then caught 19 image tests across
four suites where waiting for the reader let another step run after the host
had rejected the tool result. An event assertion reproduced a late
`step/end` marked completed for the terminal tool error. The adapter now
combines the executor's stop condition with consumer exit and skips late
step callbacks. A callback already in progress can finish. Mastra retains
its built-in limit when neither a stop condition nor a step limit is supplied.

The four image suites plus `ai-runtime-facade` and `ai-runtime-lifecycle`
passed all 197 tests with the correction. The PostgreSQL 16.15 suite rerun
passed all 32 tests and all four revocation repeats. The original failing run
and the follow-up checks are in `pr318-head-full.log`,
`pr318-image-event-red.log`, `pr318-boundary-images.log` and
`pr318-boundary-postgres.log`.

### Structural checks

`pnpm sdd:check`, `pnpm test:sdd` (13 tests), `pnpm docs:check`, `pnpm test:docs` (6 tests), `pnpm docs:build` and `git diff --check` passed locally. Only `mastra-adapter.ts` imports `@mastra/*` in the application and workspace packages. No published SDK or production deployment was tested.

## Evidence and exclusions

Record later runs by exact revision, dependency and database versions, commands, outcomes, failures and exclusions. Keep the initial baseline under `artifacts/verification/111-assistant-registry-and-pluggable-runtime/` and revised planning checks under `artifacts/verification/111-team-default-codex/`. Reusable fixtures belong in `tests/fixtures/`. No Codex integration, team switch, new persistent format, live model, multi-instance upgrade or production deployment has been validated. Execution logs for PR A stay under `artifacts/verification/111-pr-a/`. See `full-final.log`, `host-final.log`, `postgres-final.log`, `postgres-conditional.log`, `redis-conditional.log` and `doc-suite-final.log`. PostgreSQL 17/18 upgrade testing belongs to the future compatibility slice. These checks do not cover a production provider, a production database or a full P1 rollout.

## Contracts and compatibility

The [runtime contract](../../docs/ai-runtime-contract.md) documents private v2 exports and application ownership in PR A. No compatibility adapter for private v1 is installed. Database structure, stored JSON and public SDK signatures remain unchanged. A resumed checkpoint with an existing same-job answer now fails closed to avoid diverging history and event content. Reads may still repair a missing answer for an older completed task, and a public plugin declaring `approval: "always"` is denied when no approver is wired. Those are observable compatibility changes that remain outside the private v1 decision. The review caught the independent browser digest and read-time media cleanup before implementation. Investigation time and documentation cost were not measured.
