# Validation: Assistant registry and pluggable runtime

**Spec**: [SDD 111](spec.md)
**Result**: partial

## Scope

The PR A baseline was reviewed and implemented on Doca 0.3.39 with its recorded Node, pnpm and Vitest versions. This revision is documentation-only on Doca `ce7ec0fc`, 2026-12-28. It preserves PR A evidence and replaces only the future PR B/C validation plan. No external assistant is installed or deployed.

## PR A retained results

The existing isolated runtime, lifecycle, delivery, memory, usage, browser and MCP suites recorded in the prior validation remain the evidence for AC-001. They establish the Doca-owned Mastra host lifecycle. They do not establish an external runtime, application-store trust or team switching.

## Acceptance matrix

| Acceptance ID | Planned slice | Required observation | Result |
| --- | --- | --- | --- |
| AC-001 | PR A | Registry, Mastra default, lifecycle, delivery, cancellation and MCP separation continue to pass current suites. | Retained PR A evidence. |
| AC-002 | PR B | Valid and invalid manifests, package trust, SDK range, duplicate IDs and no execution before activation. | Pending |
| AC-003 | PR C | Administrator-only install/enable/disable/select and member store filtering. | Pending |
| AC-004 | PR B/C | Endpoint allowlist, model-slot readiness, capability and tool compatibility failure preserve prior policy. | Pending |
| AC-005 | PR B | Only five approved host tools are discoverable and callable, with ACL and content checks at each stage. | Pending |
| AC-006 | PR B | Controlled stream emits progress, deltas, tool calls, citations, terminal result, bounded error and cancellation. | Pending |
| AC-007 | PR B/C | Revocation, disable, timeout and late-event tests fence external calls and delivery. | Pending |
| AC-008 | PR B | Successful, failed, cancelled and unknown usage map to host attempts, and delivery retry adds no model call. | Pending |
| AC-009 | PR C | Session/job binding survives default changes, retries and wakes. Malformed or unsupported rows stop safely. | Pending |
| AC-010 | PR C | Two instances share one revisioned policy and stale workers cannot execute disabled generations. | Pending |
| AC-011 | PR C | Member notices, audit, switch-back and emergency disable preserve history without secrets. | Pending |
| AC-012 | PR C | Personal store and settings omit assistant replacement, while MCP grants and audit remain independent. | Pending |

## Required PR B evidence

Use an isolated Doca installation and sanitized documents. First run protocol doubles to test malformed events, unknown tools, cancellation, revoked resources, duplicate terminal events, late callbacks, usage settlement and citation conflicts. Then run one approved staging assistant through the same path and record its exact endpoint, model, contract version, timeout, externalization notice and limitations. A real assistant run is required for runtime acceptance. A double alone cannot justify deployment.

## Required PR C evidence

Run two workers against the supported shared configuration. Test administrator install, readiness failure, enable, switch to external runtime, switch back to Mastra, emergency disable, stale revision conflict, empty sessions, old clients, offline drafts, queued jobs, approval wakes, retries and restore. Validate retained data on isolated SQLite and PostgreSQL 17/18 after the separate compatibility agreement. Keep all logs under `artifacts/verification/111-assistant-runtime/`.

## Contracts and compatibility

PR A changed no database structure or public SDK. The [AI runtime contract](../../docs/ai-runtime-contract.md) records the implemented Mastra boundary. The external manifest, stream, site policy and binding are proposed. Compatibility approval for those formats, package archives and Token Hub credentials is still pending. No claim of installation, staging, production or deployment acceptance is made here.

## Process observation

The original SDD 111 investigation effort and documentation cost were not measured. This revision caught a scope mismatch between the former Codex plan and the agreed external-assistant direction. PR B and PR C should record implementation rework and verification duration.
