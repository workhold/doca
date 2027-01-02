# Feature Specification: Doca AI Assistant V2

**Level**: full
**Status**: implemented
**Created**: 2027-01-01
**Decision**: The approved scope combines the #345 and #284 fixes with a host-owned assistant experience refresh. Editor packages remain unchanged because the current public `doca.ai` bridge already owns selection capture and reveal. Cursor insertion remains out of scope until a public bridge API exists.

## Scope

The Doca host improves Mastra chat reliability and provides a compact V2 assistant shell. The work covers approval recovery, provider context limits, recent-session access, a session details drawer, enabled skill tags, protocol-aware reasoning controls, message-selection follow-up and a bounded document side panel. It does not change the database schema, editor packages, SDD 111 T017 or PR C, external assistant team switching, or deployment paths.

## User Scenarios & Testing

### Approval and context safety

1. Given a job awaiting approval, when an administrator clicks an action, the action submits once, remains disabled while the request and refresh run, and leaves the existing recovery stream intact.
2. Given a provider listing with `context_window`, when a short new session is created, the model limit is preserved and the context guard does not report a false overflow. A genuinely oversized prompt still fails the existing budget gate.

### Assistant interaction

1. A user can search recent sessions, switch sessions, open a details drawer, delete the current session through the existing confirmation flow and close overlays with Escape.
2. An enabled Doca Skill is attached as a removable tag. Selecting it never sends its preset text automatically. The selected IDs continue through the existing message contract.
3. The selected model advertises only its protocol-supported reasoning levels. Switching models resets the level, and unsupported levels are rejected by the server.
4. Selecting text in an assistant response offers quote and copy actions. The host uses the public AI context and does not inspect editor-private DOM or cursor state.

## Acceptance

- **AC-001**: Approval controls remain actionable while a job is awaiting approval, prevent duplicate submission and retain existing recovery behavior.
- **AC-002**: Current and legacy provider limit fields, including `context_window`, are accepted without weakening the context-budget gate.
- **AC-003**: Recent sessions, details, deletion confirmation and Escape dismissal are available through the existing session APIs.
- **AC-004**: Enabled skills can be attached and removed as input metadata, and skill selection does not submit prompt text.
- **AC-005**: Options expose protocol and reasoning metadata, the UI renders only supported levels, and the server rejects an incompatible level.
- **AC-006**: Message quote and copy actions use a host-owned selection helper. No editor-private state or DOM is read.
- **AC-007**: The document assistant panel clamps to a 360px minimum and 640px maximum subject to available width, with container-safe narrow styling.
- **AC-008**: Focused regressions, typecheck, build and SDD checks pass. Browser and real-provider checks are recorded separately when unavailable.
- **AC-009**: The composer uses the compact model and reasoning picker, the three-tab session drawer and three-toggle preference dialog match the V2 interaction contract, and legacy reasoning controls are removed without changing the server model contract.
- **AC-010**: The Web composer defaults to Automatic and resets to it on model change. Automatic omits `reasoning` from the request. Only explicit low, medium and high selections send a supported level. A client rejection (HTTP 4xx) surfaces immediately and stops automatic delivery of that message. Manual retries remain available.
- **AC-011**: One Escape closes an open history popover and restores trigger focus, including in the global header portal. The composer shows inline tools from 455 CSS pixels and the overflow trigger below that width, never both.
- **AC-012**: Opening document references from the attachment menu, inline Knowledge button or narrow tools menu mounts one search panel at the initiating control. The parent menu gives way to the search results. Escape, dismissal and selection close the panel. Selecting a document inserts one reference in the current draft.
- **AC-013**: Expanded task steps, nested thinking and the final answer remain reachable by wheel and touch in the assistant message viewport. The composer stays in place. The copy control stays below the associated answer at its leading edge, copies only that answer and gives temporary inline feedback without a persistent tooltip.
- **AC-014**: Retrying a rejected or stopped approval keeps the user's request and successful operation receipts but does not reuse a previous task's pending tool result or consent. A fresh approval requires a current host request. A text-only claim cannot complete the retry or appear as a pending decision. Rejection remains final for the old job. The Web timeline shows a waiting prompt only while that job has a live approval card.

## Architecture and contracts

Doca owns session state, authorization, skill IDs, provider metadata, overlay state and panel layout. The editor packages own their public selection and anchor APIs. The message selection helper reads only the assistant message wrapper. The existing `/api/v1/ai/options` and session message endpoint are extended with optional metadata and `reasoning` fields, preserving old clients. No database, editor SDK or deployment contract changes are introduced.

## Compatibility decision

The existing queue format and database structure do not change. Existing pending-send records accept an optional `reasoning` object and reject malformed values. Existing provider limit aliases are retained. Existing skill and session APIs remain the source of truth. Unsupported reasoning protocol or level values are rejected at the HTTP boundary. No old data is rewritten.

The approved rejection guard uses a separate browser-local pause marker per origin, account, connection and message ID. It records no message content or credentials. A 4xx response suspends automatic delivery across reloads and tabs. Explicit retry, withdrawal and successful delivery clear the marker. The original IndexedDB queue format and existing rows remain unchanged. With local storage unavailable the pause is limited to the current page. Rolling back to an older client leaves the original message intact and can resume its previous automatic retries.

## Design

Small host components provide the history popover, session drawer, skill tags, reasoning choices and assistant-message selection bar. `ai-chat.tsx` wires them to existing session, skill, reference and deletion actions. `runner.ts` translates validated reasoning levels to the provider SDK options. Side-panel bounds are enforced in the existing host layout helper.

## Tasks

See [plan.md](plan.md), [tasks.md](tasks.md) and [validation.md](validation.md).

## References

[Doca SDD workflow](../../docs/sdd.md) · [AI runtime contract](../../docs/ai-runtime-contract.md) · [Editor integration skill](../../skills/doca-editor-integration/SKILL.md)
