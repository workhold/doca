[Spec](spec.md)

**Level**: standard
**Status**: superseded
**Created**: 2026-11-27
**Decision**: On 2026-11-27 the user approved a left sidebar shortcut and requested a second shortcut alongside the existing actions next to an active conversation’s title. The far-right sidebar toggle is not part of this change.

## Scope

Add two Doca shortcuts to the `@smartdoca/dsh-doca` development package for Harness 0.2.2-rc.2. The left entry opens sign-in, search, and reading in a main panel without starting a conversation. The title action opens Doca in the right sidebar without leaving the conversation. No Harness source, Doca server, credentials, or model tool changes.

## Acceptance

- **AC-001**: With the plugin enabled, the native left navigation places Doca after Scheduled Tasks and before More in the stock layout. Activating it displays the Doca sign-in or search UI even without an active conversation.
- **AC-002**: Selecting a search result opens the existing reader in the Doca panel. Back to search preserves the query, and Back to conversation restores the previous conversation without creating a session.
- **AC-003**: The host's native unpin action moves Doca into More. Re-pinning returns it to the navigation. The existing right-side Start entry and the stock top-right controls remain unchanged.
- **AC-004**: In a conversation with a visible title, an independent Doca button in the title actions opens the Doca tab in the right sidebar without navigating away from the conversation. It does not rely on any other plugin or appear in the blank-conversation header.

## Design

Register a `sidebar.panellist` row, a matching keyed `main` panel, and a `conversation.session.header.actions` button through Harness Slots. Reuse the plugin's existing Doca query client, home view, and document reader. Harness owns the navigation, unpin state, and conversation selection. The [integration README](../../integrations/dsh-doca/README.md) describes both shortcuts.

## Compatibility decision

None. The shortcut adds a UI path on the existing target build; it does not change saved data, credentials, configuration formats, APIs, SDK interfaces, or the supported version range.

## Tasks

- [x] T001 Register both shortcuts and reuse the Doca views (AC-001, AC-002, AC-004).
- [ ] T002 Complete the Harness verification for both shortcuts (AC-001, AC-002, AC-003, AC-004).

## Superseded in part

Later changes on this branch replaced what the two entries show. [023-dsh-doca-site-view](../023-dsh-doca-site-view/spec.md) opens the real Doca site in the main column and in the right sidebar, and [024-dsh-doca-identities](../024-dsh-doca-identities/spec.md) puts the identity surface in front of it. AC-001 and AC-002 (the sign-in and search view, the reader with Back to search) no longer describe the product. AC-003 and AC-004 (the sidebar shortcut and the title action) still do, with the title action now switching the site between the two surfaces. The text above and the validation below are kept as the record of what was accepted and verified at the time.

## Validation

**Result**: partial

- **AC-001, AC-002**: The `0.1.0-dev.5` client in isolated Harness Web `0.2.2-rc.2` opened the left panel without a conversation, displayed the sign-in form, and handled a synthetic search result and document. Back to search kept the query, and Back to conversation restored the seeded conversation.
- **AC-003**: The same browser run unpinned the shortcut into More, opened it there, and re-pinned it. The unit test checks that the right-side Start entry is still registered and the corner slot is untouched.
- **AC-004**: The unit test checks that the title button invokes the native `openTab('doca-home')` action. The browser run reached the title button but did not complete the right-tab assertion; click-through, narrow layout, and dark theme remain unverified.

`pnpm run check` in `integrations/dsh-doca` passed (127 tests; 5 live HTTP tests skipped). `pnpm sdd:check` and `pnpm docs:check` passed. No real Doca account or existing Harness profile was used for the browser checks. Local evidence is under `artifacts/verification/dsh-doca-shortcuts/`.
