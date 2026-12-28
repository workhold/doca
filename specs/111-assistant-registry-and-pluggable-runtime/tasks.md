# Tasks: Assistant registry and pluggable runtime

**Spec**: [SDD 111](spec.md) · [Plan](plan.md) · [Validation](validation.md)

PR A tasks are historical implementation records. The remaining tasks are proposed and require their listed approvals.

## Retained PR A baseline

- [x] T001 Recheck runtime versions, source findings and current contracts. AC-001.
- [x] T002 Reproduce ordinary and browser lifecycle, approval, delivery, memory, usage and MCP baselines. AC-001.
- [x] T003–T011 Implement and verify the Doca-owned Mastra registry and host lifecycle. AC-001.

## PR B · ExternalAssistantRuntime

- [ ] T012 Define the application-store manifest, trust metadata, SDK range, capabilities, endpoint declaration and readiness result. AC-002, AC-003, AC-004.
- [ ] T013 Define the standard external single-turn stream and bounded event parser. AC-006, AC-007.
- [ ] T014 Implement the host adapter and endpoint allowlist without importing provider management APIs or exposing raw credentials. AC-002, AC-004, AC-007.
- [ ] T015 Route only `knowledge_search`, `file_search`, `rag_retrieve`, `document_outline` and `document_read` through the host tool gateway. AC-005.
- [ ] T016 Add host ACL, citation, cancellation, revocation and usage tests with a controlled external endpoint. AC-005–AC-008.
- [ ] T017 Verify a real approved staging assistant separately from protocol doubles. Record destination, model, limits and unverified scope. AC-006–AC-008.

## PR C · Administrator-only store and durable team policy

- [ ] T018 Obtain separate compatibility agreement for manifests, site policy, session/job bindings, checkpoints, credentials and recovery. AC-009–AC-011.
- [ ] T019 Add administrator-only install, enable, disable, readiness, select, rollback and emergency-stop operations. AC-003, AC-004, AC-011, AC-012.
- [ ] T020 Add member-facing store filtering, capability and externalization notices, stale-draft review and i18n coverage. AC-011, AC-012.
- [ ] T021 Add server-owned session/job binding and revisioned two-instance policy coordination. AC-009, AC-010.
- [ ] T022 Fence disabled generations across queue, approval, wake, retry, inference, tools and final delivery. AC-006, AC-007, AC-010, AC-011.
- [ ] T023 Validate retained old data, repeated/concurrent startup, old clients, two instances, rollback and restore on isolated SQLite and PostgreSQL 17/18. AC-009–AC-011.

## Closeout

- [ ] T024 Update current AI, plugin, deployment and release contracts with actual exported behavior. AC-001–AC-012.
- [ ] T025 Review every acceptance row against validation evidence, run `pnpm sdd:check`, applicable tests and `pnpm docs:check`. AC-001–AC-012.

## References

[Doca SDD workflow](../../docs/sdd.md)
