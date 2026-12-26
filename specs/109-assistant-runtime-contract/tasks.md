# Tasks: Assistant Runtime Contract and Mastra Adapter

**Spec**: [Assistant Runtime Contract and Mastra Adapter](spec.md)

- [x] T001 Inspect current Mastra imports, exports, persisted formats and host contracts and record ownership. AC-001 AC-002 AC-004.
- [x] T002 Add the Doca-owned Assistant Runtime Contract package and default assistant descriptor. AC-001 AC-003.
- [x] T003 Add the Mastra adapter and route production AI-service Mastra imports through it. AC-002 AC-003.
- [x] T004 Add focused contract and adapter tests without using user documents or shared databases. AC-005.
- [x] T005 Update the authoritative AI runtime and module-index documentation. AC-006.
- [x] T006 Run typecheck, focused AI/plugin tests and `pnpm sdd:check`; record results and limitations. AC-004 AC-005.
- [x] T007 Define Doca-owned agent, tool, memory, message and workflow facade types and adapter-only implementation handles. AC-007 AC-008.
- [x] T008 Move runner, memory, history and delivery workflow construction and calls to the facade. AC-007 AC-008.
- [x] T009 Add facade and adapter delegation tests for stream, generate, memory and workflow outcomes. AC-009.
- [x] T010 Run the expanded focused AI suite, typecheck, SDD and documentation checks; record prior-phase and expanded-phase evidence. AC-008 AC-009.
- [x] T011 Verify direct tool validation, dispatch, metadata guards and facade event and outcome shapes. AC-001 AC-003 AC-008 AC-009.
- [x] T012 Isolate parallel test builds and browser storage, compare large byte buffers natively, document the pinned PDF environment and rerun targeted and full checks. AC-010.
- [x] T013 Check the host version, nonblank manifest fields, guarded input rejection and runner lifecycle delegation during PR review. AC-001 AC-003 AC-008 AC-009.

## References

[Doca workflow](../../docs/sdd.md)
