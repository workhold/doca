# Feature Specification: Doca AI Assistant V2

**Level**: full
**Status**: implemented
**Created**: 2027-01-01
**Decision**: The approved scope combines the #345 and #284 fixes with a host-owned assistant experience refresh. Editor packages remain unchanged because the current public `doca.ai` bridge already owns selection capture and reveal. Cursor insertion remains out of scope until a public bridge API exists.

## Scope

The Doca host improves Mastra chat reliability and provides a compact V2 assistant shell. The work covers approval recovery, provider context limits, recent-session access, a session details drawer, enabled skill tags, protocol-aware reasoning controls, message-selection follow-up and a bounded document side panel. The reasoning follow-up adds one approved nullable model column. It does not change editor packages, SDD 111 T017 or PR C, external assistant team switching, or deployment paths.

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
- **AC-010**: The Web composer defaults to Automatic and resets to it on model change. Automatic omits `reasoning` from the request. Only explicit selections advertised for the active model send a level. A client rejection (HTTP 4xx) surfaces immediately and stops automatic delivery of that message. Manual retries remain available.
- **AC-011**: One Escape closes an open history popover and restores trigger focus, including in the global header portal. AC-017 supersedes the previous width-dependent composer tools.
- **AC-012**: Opening references replaces the attachment menu with one picker. Escape and outside dismissal discard unconfirmed picks. Confirming inserts the selected documents once in the current draft.
- **AC-013**: Expanded task steps, nested thinking and the final answer remain reachable by wheel and touch in the assistant message viewport. The composer stays in place. The copy control stays below the associated answer at its leading edge, copies only that answer and gives temporary inline feedback without a persistent tooltip.
- **AC-014**: Retrying a rejected or stopped approval keeps the user's request and successful operation receipts but does not reuse a previous task's pending tool result or consent. A fresh approval requires a current host request. A text-only claim cannot complete the retry or appear as a pending decision. Rejection remains final for the old job. The Web timeline shows a waiting prompt only while that job has a live approval card.

- **AC-015**: An administrator can opt a compatible Chat model into the efforts in its server profile. Only eligible models expose the compatible selector. Automatic omits explicit effort. Invalid or disabled requests cannot create a job. The Web picker and effort flyout each have a single visible card.
- **AC-016**: The current generation adds one nullable integer column through schema reconciliation. Existing rows stay unchanged with NULL interpreted as off. SQLite and PostgreSQL 17/18 cover preservation, repeat startup and missing-column rejection.
- **AC-017**: The workspace composer shows only Add and More on the left at every width. Add offers file upload and document references. More shows the web search switch and skill checkboxes together, explains unavailable search, and shares selection with the full-page skill shortcuts and removable tags. Escape returns focus to the initiating button. The next message carries the selected skill IDs and the effective search flag.
- **AC-018**: Only available skills remain selected after refresh. The composer respects the existing 20-skill send limit and keeps the search toggle and tag removal buttons accessible with long names or large lists.

- **AC-019**: Both histories have one visible surface. The host find panel stays inside the reading area while the side header remains clickable. The full-page welcome and sender share a center within 2 CSS pixels, with compact gaps and four shortcuts.
- **AC-020**: Effective web search is visible as a dismissible tag and skills have dedicated removal names in all eight locales. The two left tools remain Add and More.
- **AC-021**: A compact, permission-filtered document picker lists recent documents or keyword results with locations. It never navigates, excludes files, retains multiple checks across queries and supports Enter, Escape and confirmation. At 360 px it stays inside the sidebar and at most 336 px wide.
- **AC-022**: Line-start or whitespace-prefixed @ and / search documents and enabled skills respectively. Arrow keys navigate, Enter replaces the active token, Escape cancels. Preserve surrounding text and existing references, avoid composition, addresses and URLs, and never send on selection.
- **AC-023**: The host advertises model-specific compatible Chat effort levels. Eligible DeepSeek models use low, high and max. Other opted-in compatible models keep low, medium and high. Automatic sends no reasoning field.

## Architecture and contracts

Doca owns session state, authorization, skill IDs, provider metadata, overlay state and panel layout. The editor packages own their public selection and anchor APIs. The message selection helper reads only the assistant message wrapper. The existing `/api/v1/ai/options` and session message endpoint are extended with optional metadata and a model-specific `reasoning` field. Web and host upgrades follow the queue rules below. The unified AI Hub stores the model opt-in. Editor SDKs and deployment paths are unchanged.

## Compatibility decision

For AC-023 the user approved `compatible.max` for opted-in DeepSeek Chat. The host accepts `low`, `high` and `max` for new DeepSeek requests. An older DeepSeek `medium` already in a server job keeps its original upstream meaning. An unsent `medium` draft receives HTTP 400 and remains paused for manual action. Other compatible Chat models still reject `max`. No rows, schemas or queue versions are rewritten. Resolve pending messages before upgrading or rolling back Web and server together. Old clients may reject `max`.

The user approved extending the optional `reasoning` enum in the browser outbox and `ai_jobs.input` with `compatible` levels `low`, `medium` and `high`. Keep the queue version and existing rows. Automatic omits the field. If an administrator disables the setting, a stale explicit selection is rejected before enqueueing and follows the same 4xx pause rules. Drain or withdraw pending messages before changing versions and upgrade Web with the server. Earlier clients may reject the new enum. Existing provider limit aliases, skill and session APIs remain in place.

The approved rejection guard uses a separate browser-local pause marker per origin, account, connection and message ID. It records no message content or credentials. A 4xx response suspends automatic delivery across reloads and tabs. Explicit retry, withdrawal and successful delivery clear the marker. The original IndexedDB queue format and existing rows remain unchanged. With local storage unavailable the pause is limited to the current page. Rolling back to an older client leaves the original message intact and can resume its previous automatic retries.

The user approved adding `ai_hub_models.reasoning_enabled` through `schemaEvolution.newColumns`. No backfill or credential migration occurs. Missing flags and NULL mean off. New, re-added and imported models default to off. An omitted PATCH field keeps the stored setting. Capability arrays, existing grants, usage and embeddings are unchanged. Back up before upgrading Web and hosts together. Reconciliation failures roll back transactionally. Preserve later data separately before restoring the matching backup and version.

## Design

Small host components provide the history popover, session drawer, skill tags, reasoning choices and assistant-message selection bar. `ai-chat.tsx` wires them to existing session, skill, reference and deletion actions. `runner.ts` translates validated reasoning levels to the provider SDK options. Side-panel bounds are enforced in the existing host layout helper.

## Tasks

See [plan.md](plan.md), [tasks.md](tasks.md) and [validation.md](validation.md).

## References

[Doca SDD workflow](../../docs/sdd.md) · [AI runtime contract](../../docs/ai-runtime-contract.md) · [Editor integration skill](../../skills/doca-editor-integration/SKILL.md)
