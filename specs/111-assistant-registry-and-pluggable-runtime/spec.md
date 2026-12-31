# Feature Specification: Assistant registry and pluggable runtime

**Level**: full
**Status**: accepted
**Created**: 2026-12-27
**Decision**: PR A established the Mastra lifecycle and private registry. PR B implements an isolated `ExternalAssistantRuntime` reference integration. B1–B5 were explicitly approved for this isolated implementation. PR C is deferred. The hosted local Codex proposal stays retired.

## Scope

Mastra keeps serving all ordinary conversations. PR B covers T012–T017 on the [reviewed main baseline](research.md). Only an isolated host harness may invoke the external adapter. No client request, store entry, production queue or configuration switch can select it. The reference assistant runs separately and receives one sanitized turn at a time.

A third-party assistant is an application-store plugin that declares an immutable manifest, supported runtime contract, capabilities, tool namespaces, model requirements, external endpoint and readiness checks. The host communicates through a standard external streaming single-turn protocol. The host owns actor identity, resource authorization, tool gateway, cancellation, revocation fencing, citation verification, audit and usage facts.

The maximum tool set is `knowledge_search`, `file_search`, `rag_retrieve`, `document_outline` and `document_read`. Every call needs live host authorization. For PR B, Doca proposes to use [AI Hub](../114-token-hub-and-model-routing/spec.md) inside the host. A model request consumes a short-lived, turn-scoped permission held by the host. The remote process receives no site key, bearer token, SDK handle, lease or database access.

Personal agents continue to use the standard [MCP service](../../docs/mcp.md) and explicit grants. Doca Skill continues to configure skills. Neither surface selects the team assistant.

**Stopping point** — After PR B acceptance, return to the Mastra assistant. Prioritize [#345](https://github.com/workhold/doca/issues/345) and [#284](https://github.com/workhold/doca/issues/284) in separate work. PR C needs an explicit restart and a separate compatibility review.

### Exclusions

- No hosted Codex CLI, App Server process, Codex adapter or Codex-specific checkpoint is planned.
- No personal assistant selector, personal model-key storage or personal assistant installation is planned.
- No trusted in-process plugin sandbox is implied by an application-store manifest. Runtime isolation, endpoint allowlists and package trust must be explicit.
- No change to editor packages, document formats or MCP grants is part of this design revision.
- No assistant package is installed or deployed by this documentation change.

## User scenarios and testing

### US1 · Keep Mastra predictable

The default assistant continues to handle ordinary chat through the existing host lifecycle. A cancellation, revocation or shutdown prevents late tools, writes, delivery and usage settlement from an invalid attempt. MCP remains independent.

### US2 · Install a team assistant safely (deferred to PR C)

An administrator reviews a manifest, endpoint, capabilities, model destination and readiness result, then installs or enables an assistant. A member sees the active assistant and externalization notice before sending. A denied tool, changed permission or revoked resource fails closed.

### US3 · Switch and recover (deferred to PR C)

An administrator changes the team default on two instances. New conversations use the committed selection, while existing sessions, empty sessions and queued jobs retain their original binding. A stale save conflicts. Disabling an assistant stops new calls and late delivery without transferring the conversation to another runtime.

### US4 · Keep personal agents on MCP

A member's external agent uses a manually granted MCP service. The application store does not expose a personal assistant replacement control, and an assistant plugin cannot inherit MCP grants.

### US5 · Verify a reference assistant in isolation (PR B)

An operator approves an isolated destination, sanitized corpus and bounded model budget. A test member asks for a cited answer through the external process. Only permitted tools, passages and model output cross that boundary. Revoking access after retrieval prevents the next disclosure and final delivery. A repeated event cannot cause another charge. The same site still sends ordinary member chat to Mastra.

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
- **AC-013**: The external path is reachable only from the isolated harness. Existing clients, queued work, Mastra checkpoints, public plugin exports, browser and MCP jobs retain their original behavior. Interruption cannot enqueue an external turn or replay it on another runtime.
- **AC-014**: An independently running, approved reference assistant completes a real host-metered model turn with a verified citation. The operator records a denied read, cancellation and the absence of late delivery or duplicate calls. A simulated endpoint alone cannot satisfy T017.

## Architecture and contracts

The current [AI runtime contract](../../docs/ai-runtime-contract.md) is the source for the implemented Mastra boundary and PR A exports. Future work adds a host-owned `ExternalAssistantRuntime` adapter and application-store trust contract. The adapter translates the standard external stream into host-owned events and never hands raw database, credentials, leases or authorization handles to the external assistant.

Doca owns identity, ACLs, tool policy, model admission, AI Hub credentials, usage facts, job leases, cancellation, citation validation, audit and final delivery. The third-party plugin owns its remote assistant implementation and receives only the protocol data admitted by the host. The application store owns package distribution metadata, while the host validates signatures, SDK range, endpoint policy and readiness before activation.

No editor package is involved. No new public SDK export is claimed in this revision. Any exported runtime or store interface must update the plugin and AI contracts in the same implementation PR.

## Compatibility decision

**PR B implemented locally** — B1–B5 are approved and implemented without DDL, production registration, a new token service or historical conversion. `assistantAttribution` is optional and appears only in newly admitted external provider-attempt snapshots. Public responses and integration events continue to omit it. T017 real-environment acceptance remains pending.

**PR C deferred** — T018 retains a separate decision for package archives, administrator selection, session and job bindings, checkpoint recovery, credential references and mixed workers. Neither PR A nor SDD 114 grants that approval.

## Review guide

Read [plan.md](plan.md), [tasks.md](tasks.md), [data-model.md](data-model.md), [research.md](research.md) and [validation.md](validation.md) together. PR A facts are retained as implemented baseline. PR B and PR C remain proposed and must not be treated as deployed behavior.

[Doca SDD workflow](../../docs/sdd.md) · [AI runtime contract](../../docs/ai-runtime-contract.md) · [Plugin SDK contract](../../docs/plugin-sdk-contract.md)
