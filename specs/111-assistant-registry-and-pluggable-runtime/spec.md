# Feature Specification: Assistant registry and pluggable runtime

**Level**: full
**Status**: accepted
**Created**: 2026-12-27
**Decision**: PR A established the Doca-owned Mastra runtime lifecycle and private registry contract. The former PR B/C plan for a hosted local Codex process is retired. Future assistant replacement uses an administrator-controlled application-store plugin and `ExternalAssistantRuntime`. Installation, trust, persisted routing and external processing remain proposed and require their own implementation and compatibility approvals.

## Scope

Doca keeps Mastra as the official default assistant. A site administrator may later install, enable, disable and select a third-party team assistant from an application store. The selected assistant handles new ordinary team conversations after readiness checks. Existing conversations and jobs retain their recorded assistant binding. An administrator can switch back to Mastra or disable the external assistant without silently rerouting a running turn.

A third-party assistant is an application-store plugin that declares an immutable manifest, supported runtime contract, capabilities, tool namespaces, model requirements, external endpoint and readiness checks. The host communicates through a standard external streaming single-turn protocol. The host owns actor identity, resource authorization, tool gateway, cancellation, revocation fencing, citation verification, audit and usage facts.

The allowed assistant tools are `knowledge_search`, `file_search`, `rag_retrieve`, `document_outline` and `document_read`, each with explicit host-side authorization. The external assistant cannot import Doca source, access the database, receive a bearer token, or choose a broader scope from model output. When a site model is reused, the runtime obtains a short-lived restricted credential through the future Token Hub contract in [SDD 114](../114-token-hub-and-model-routing/spec.md).

Personal application-store entries do not include assistant replacement. Members and external agents use the standard [MCP service](../../docs/mcp.md) and its explicit grants. The existing PR A Mastra lifecycle, registry, memory, delivery and MCP separation remain in scope and remain the current implementation baseline.

### Exclusions

- No hosted Codex CLI, App Server process, Codex adapter or Codex-specific checkpoint is planned.
- No personal assistant selector, personal model-key storage or personal assistant installation is planned.
- No trusted in-process plugin sandbox is implied by an application-store manifest. Runtime isolation, endpoint allowlists and package trust must be explicit.
- No change to editor packages, document formats or MCP grants is part of this design revision.
- No assistant package is installed or deployed by this documentation change.

## User scenarios and testing

### US1 · Keep Mastra predictable

The default assistant continues to handle ordinary chat through the existing host lifecycle. A cancellation, revocation or shutdown prevents late tools, writes, delivery and usage settlement from an invalid attempt. MCP remains independent.

### US2 · Install a team assistant safely

An administrator reviews a manifest, endpoint, capabilities, model destination and readiness result, then installs or enables an assistant. A member sees the active assistant and externalization notice before sending. A denied tool, changed permission or revoked resource fails closed.

### US3 · Switch and recover

An administrator changes the team default on two instances. New conversations use the committed selection, while existing sessions, empty sessions and queued jobs retain their original binding. A stale save conflicts. Disabling an assistant stops new calls and late delivery without transferring the conversation to another runtime.

### US4 · Keep personal agents on MCP

A member's external agent uses a manually granted MCP service. The application store does not expose a personal assistant replacement control, and an assistant plugin cannot inherit MCP grants.

## Acceptance

- **AC-001**: PR A's registry, Mastra default, lifecycle, cancellation, delivery and MCP separation continue to pass their existing isolated tests.
- **AC-002**: A valid external manifest declares a nonblank ID, version, contract range, capabilities, endpoint, tool namespaces, model requirements and deployment mode. Invalid, duplicate, incompatible or untrusted packages are rejected without executing package code.
- **AC-003**: Only a site administrator can install, enable, disable or select a team assistant. The personal application store filters assistant replacement entries for members.
- **AC-004**: Readiness checks validate endpoint allowlists, protocol version, declared capabilities, model slot availability and host tool compatibility. A failed check leaves the previous selection unchanged.
- **AC-005**: The host exposes only the five approved read and retrieval tools after current actor and resource ACL checks. Discovery and invocation use the same allowlist, and every returned reference is rechecked before delivery.
- **AC-006**: The external stream supports one request, progress or text deltas, tool requests through the host gateway, cited references, a terminal result, bounded errors and cancellation. Malformed events, unknown tools and late events fail closed.
- **AC-007**: Cancellation, timeout, revocation, disable and endpoint failure fence further external calls and delivery. No stale callback can restore authority or create a second answer.
- **AC-008**: Every provider attempt is recorded by the host usage ledger with actor, assistant, model slot and attempt identity. Unknown usage remains distinguishable from zero, and delivery retries do not start another model call.
- **AC-009**: A new ordinary session and job have one immutable runtime binding. Existing conversations, empty sessions, retries and wakeups retain their original binding. Conflicts and malformed bindings preserve raw data and stop safely.
- **AC-010**: Two instances sharing the supported configuration observe one administrator decision, with revision conflict handling and no stale-worker execution after disable.
- **AC-011**: A successful switch, rollback to Mastra and emergency disable are audited without secrets. Members see the assistant identity, capability limits, destination and data-externalization notice before sending.
- **AC-012**: Personal assistant replacement is absent from member-facing store and settings surfaces. Independent MCP grants and audit remain unchanged.

## Architecture and contracts

The current [AI runtime contract](../../docs/ai-runtime-contract.md) is the source for the implemented Mastra boundary and PR A exports. Future work adds a host-owned `ExternalAssistantRuntime` adapter and application-store trust contract. The adapter translates the standard external stream into host-owned events and never hands raw database, credentials, leases or authorization handles to the external assistant.

Doca owns identity, ACLs, tool policy, model admission, Token Hub credentials, usage facts, job leases, cancellation, citation validation, audit and final delivery. The third-party plugin owns its remote assistant implementation and receives only the protocol data admitted by the host. The application store owns package distribution metadata, while the host validates signatures, SDK range, endpoint policy and readiness before activation.

No editor package is involved. No new public SDK export is claimed in this revision. Any exported runtime or store interface must update the plugin and AI contracts in the same implementation PR.

## Compatibility decision

**Proposed, awaiting separate agreement.** The affected formats include assistant manifests, administrator selection, session and job runtime bindings, stream checkpoints, package archives and any Token Hub credential reference. Before implementation changes persisted settings or resumes an old job under a new runtime, the owner must approve affected versions, reject/retain/convert behavior, preservation, validation, mixed-worker handling, backup and recovery. This document does not grant that approval.

## Review guide

Read [plan.md](plan.md), [tasks.md](tasks.md), [data-model.md](data-model.md), [research.md](research.md) and [validation.md](validation.md) together. PR A facts are retained as implemented baseline. PR B and PR C remain proposed and must not be treated as deployed behavior.

[Doca SDD workflow](../../docs/sdd.md) · [AI runtime contract](../../docs/ai-runtime-contract.md) · [Plugin SDK contract](../../docs/plugin-sdk-contract.md)
