# Document link settings and signed-in entry

**Level**: standard

**Status**: verified

**Created**: 2026-12-18

**Decision**: Resolve the link settings and entry behavior reported in [Doca #255](https://github.com/workhold/doca/issues/255) through the existing resource sharing endpoints.

## Scope

Doca 0.3.25 Web and the shared desktop workspace use one panel for document and library links. The panel presents the newest enabled, unexpired link the manager can manage as the current link. Managers can still create independent links and manage each link's admission and members from history.

Standard scope covers panel state and navigation through the existing authorized operations.

## Acceptance

- **AC-001**: Maintain the current link's URL and membership when saving the member limit, including presets, a custom positive integer and unlimited. Closing and reopening the panel or reloading the document shows the saved limit. Role, descendant scope where supported, and expiration also use the current link's version.
- **AC-002**: Copy the current link without a write. If sharing is enabled and there is no usable link, saving a setting or copying creates a link. The advanced settings retain an explicit action to create and copy another independent link. After a conflicting or failed write the panel restores the server state and displays the error.
- **AC-003**: A signed-in visitor opens the document immediately when the link preview says their existing access covers the invitation. This consumes no seat and creates no membership. An invitation still requires acceptance when the service returns a pending invitation.

## Architecture and contracts

The sharing panel uses the current versioned resource link endpoint and reloads its history and settings from the service. The signed-in entry point navigates using the resource identifier returned by the existing preview. Update the [document experience contract](../../docs/document-experience.md) in English and Simplified Chinese. Backend admission, authorization, and existing grants continue to be resolved by the current service.

## Compatibility decision

No compatibility decision is needed. The change uses the current link IDs, revisions, tokens, and HTTP request and response fields. Existing independent link records remain available through the history panel.

## Design

Persist presets, role, and scope on selection. The expiration field has a confirmation action so that editing its date and time segments sends one complete value. Mutations use the displayed link's server revision. The next render derives controls from the refreshed server state. Copying an existing link uses the token already returned by the service.

## Tasks

- [x] T001 Save link settings in place and preserve the existing copy and history flows (AC-001, AC-002).
- [x] T002 Use the authorized preview result to navigate directly when possible (AC-003).
- [x] T003 Verify settings, membership, and navigation with isolated browser and API checks (AC-001 through AC-003).

## Validation

**Result**: passed

On 2026-12-18, [browser QA](../../scripts/qa-document-link-and-code-editing.mts) passed in Chrome 159.0.8154.60 using compiled Doca 0.3.25 and isolated in-memory SQLite.

| Acceptance | Observed result |
| --- | --- |
| AC-001 | The 5-person preset created the first link. The custom limit of 7 survived reopening after reload. The same link ID, token and accepted member survived the role, scope, expiry and unlimited updates. |
| AC-002 | Clipboard copied the existing address with zero PUT requests. A stale revision returned 409 and the panel loaded the server's 11-person limit. The explicit new-link action created a second independent link. |
| AC-003 | The signed-in owner entered directly with zero browser dialogs and unchanged seat count. A guest covered by invitation policy explicitly accepted and acquired a seat. |

The focused Doca permission, experience, i18n, selection and editor package suites passed 134 tests. The full Doca run reported 3,819 passed and 11 skipped. Eight PDF cases reported an unavailable source renderer. After configuring the pinned WeasyPrint 70.0 environment and its macOS library path, a standalone Vitest run of the PDF suite passed all 10 tests. The two runs are recorded separately.

Browser QA passed again on the clean local candidate built from `fbb77c2b`. It exercised the shared Web workspace. Publication was deferred.
