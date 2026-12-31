# Tasks: Assistant registry and pluggable runtime

**Spec**: [SDD 111](spec.md) · [Plan](plan.md) · [Validation](validation.md)

PR A tasks are historical implementation records. The active design ends at T017. A design review or a passing baseline suite does not complete a PR B task.

## Retained PR A baseline

- [x] T001 Recheck runtime versions, source findings and current contracts. AC-001.
- [x] T002 Reproduce ordinary and browser lifecycle, approval, delivery, memory, usage and MCP baselines. AC-001.
- [x] T003–T011 Implement and verify the Doca-owned Mastra registry and host lifecycle. AC-001.

## PR B · ExternalAssistantRuntime (T012–T016 implemented locally; T017 pending)

B1–B5 were approved before implementation. The implementation remains isolated and does not authorize sending documents to an endpoint. T017 still requires separate real-environment approval and evidence.

- [x] T012 Implement the signed external manifest validator and non-disclosing readiness checks in isolation. Keep the v2 shape check, plugin SDK and production registration unchanged. AC-001, AC-002, AC-004, AC-013.
- [x] T013 Implement turn v1 framing, byte and event limits, host continuations and terminal-state checks. Reject malformed, duplicate and late events before effects. AC-006, AC-007, AC-013.
- [x] T014 Implement the isolated host adapter, explicit endpoint admission and host-mediated chat. Reject credential forwarding, checkpoint resume, silent failover and replay. AC-002, AC-004, AC-007, AC-013.
- [x] T015 Expose only `knowledge_search`, `file_search`, `rag_retrieve`, `document_outline` and `document_read` under one host policy. Recheck source identity, access and citations before disclosure and delivery. AC-005, AC-007, AC-012.
- [x] T016 Test the controlled endpoint, cancellation, revocation, billing, indirect retrieval, retry deduplication, old snapshots and unchanged caller contracts on isolated SQLite. PostgreSQL 17/18 matrix execution remains pending CI. AC-001, AC-005, AC-006, AC-007, AC-008, AC-013.
- [ ] T017 Verify an approved independent reference process with a real host-metered model. Record sanitized evidence, contract updates, known limits and teardown. Simulations alone leave this open. AC-004, AC-005, AC-006, AC-007, AC-008, AC-013, AC-014.

## After PR B · Mastra first

Stop SDD 111 implementation after T017. Reproduce [#345](https://github.com/workhold/doca/issues/345) and [#284](https://github.com/workhold/doca/issues/284) on current main as separate Mastra work. Trace approval clicks through job wake and final delivery, then compare actual prompt and model limits in a new short-document session. Track the [Markdown format feedback](https://github.com/workhold/doca/issues/345#issuecomment-8248581653) separately from approval handling. These reports have no confirmed root cause in this review.

## PR C · Administrator-only store and durable team policy (deferred)

- [ ] T018 Obtain separate compatibility agreement for manifests, site policy, session/job bindings, checkpoints, credentials and recovery. AC-009–AC-011.
- [ ] T019 Add administrator-only install, enable, disable, readiness, select, rollback and emergency-stop operations. AC-003, AC-004, AC-011, AC-012.
- [ ] T020 Add member-facing store filtering, capability and externalization notices, stale-draft review and i18n coverage. AC-011, AC-012.
- [ ] T021 Add server-owned session/job binding and revisioned two-instance policy coordination. AC-009, AC-010.
- [ ] T022 Fence disabled generations across queue, approval, wake, retry, inference, tools and final delivery. AC-006, AC-007, AC-010, AC-011.
- [ ] T023 Validate retained old data, repeated/concurrent startup, old clients, two instances, rollback and restore on isolated SQLite and PostgreSQL 17/18. AC-009–AC-011.

## Full SDD closeout (deferred with PR C)

- [ ] T024 Update current AI, plugin, deployment and release contracts with actual exported behavior. AC-001–AC-012.
- [ ] T025 Review every acceptance row against validation evidence, run `pnpm sdd:check`, applicable tests and `pnpm docs:check`. AC-001–AC-012.

## References

[Doca SDD workflow](../../docs/sdd.md)
