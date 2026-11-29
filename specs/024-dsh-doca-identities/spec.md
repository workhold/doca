# Doca identities: several Doca sites in the DSH plugin

**Level**: full
**Status**: implemented
**Created**: 2026-11-28
**Decision**: On 2026-11-28 the user asked to save and switch between several Doca sites, each with its service address, username and password, and chose storage "the way a standard DSH plugin stores it". Durable state therefore lives in the Harness credential store, the same seam the connection module already uses for MCP tokens, while the plugin config row stays the active connection. On 2026-11-29 the user directed the surface design: identity management is a full surface rather than popups, the site's own login page is never shown, and signing out inside the site returns to this surface. On 2026-11-29 the user also decided that data written by earlier development builds is not converted: the plugin keeps no compatibility behaviour and uses its current formats only.

## Scope

Extend `@smartdoca/dsh-doca` for Harness Desktop 0.2.2-rc.2.

- Each identity records a display name, the site URL, the website username, the MCP token reference, and a reference to the stored website password.
- One **identity surface** serves both site views (the main column and the right sidebar tab). It lists the saved sites as credential rows, switches, deletes, and adds a site through the connection form. On wide containers it shows the Doca landing look beside the list.
- Selecting an identity applies its `serverUrl`/`tokenRef` through the existing conflict-checked commit; no new MCP service is created when switching to a known identity.
- The website session: a fresh session (after an app restart) is signed in silently with the stored credentials of the site being shown. A logout performed inside the site is respected for the rest of the run.
- Nothing written by an earlier development build is converted: a site enters the list only through a sign-in (see the compatibility decision).

Out of scope: several accounts signed in at once, identity sync across machines, per-identity tool grants, editing an identity without signing in to its site again, and sign-in through an external provider.

## Acceptance

- **AC-001**: Nothing written by an earlier development build is converted. A profile whose plugin config row holds a connection but no saved site lists no identity and writes nothing on a read, while the plugin still connects with that row; the first sign-in through the form saves that site, under its normalized address, as the first identity of the list. Reading the list repeatedly returns the same identities and never duplicates one.
- **AC-002**: Secret values (MCP token, website password) live only in the Harness credential store behind per-identity references that match the store's reference grammar; the config row holds references and non-secret fields. Removing an identity removes its password, and removes its MCP token when the plugin minted it and nothing uses it any more.
- **AC-003**: Selecting an identity applies its address and MCP token reference in one conflict-checked commit. A refused commit leaves both the config row and the stored active marker untouched and is reported in the surface; a lost response (the commit reloads the plugin) is treated as success.
- **AC-004**: Each identity stores its own website credentials. A fresh session is signed in silently with the credentials of the identity that belongs to the site being shown, and only with those: credentials of another site are never sent to it, including while a switch is in progress. A logout performed inside the site is not undone automatically; the surface returns and offers 连接 (Connect) on the current row, which signs in again and enters the site on its document list. A site that refuses the stored password ends on the surface, and that password is not sent again in the run — not by a document link, an in-page navigation or another surface — until the user connects, signs in, selects an identity or restarts the app. When no password is stored for the site, the surface says so at once and offers no 连接.
- **AC-005**: The identity surface shows one credential row per site (the username over the site address) with password and MCP key pills that reveal on click, copy the full value on the second click and hide on the third (the MCP key is shown by its last eight characters; its pill appears only when the list card is at least 400 px wide, so the narrower right-sidebar surface offers the password pill alone). The row of the live connection is marked 当前, every other row has 选择 (Select), delete asks for a second click, ＋ toggles the connection form (first use opens it over 暂无已保存的身份, and it can be closed again), failures of list, select, delete and save are reported in the surface, and every control is reachable by keyboard. The surface also names why the site is not signed in (the stored login was refused; no password is saved) and, when the configured site cannot be connected at all, the connection's reason together with a control that opens the connection form. Both locales cover all copy.

## Plan

- **P001 Storage**: the identity document in the credential store and the reference-grammar guard; nothing is converted from an earlier build. [plan.md](./plan.md) has the shapes. (AC-001, AC-002)
- **P002 Queries face**: five owner-gated methods on the existing Typert face; the site of a saved identity is derived from the committed config row; `websiteLoginInfo` names the site its credentials belong to. (AC-002, AC-003, AC-004)
- **P003 Client surface and website session**: the identity surface shared by both site views, switching that carries the chosen identity until the host has followed, the silent sign-in of a fresh session, and the logout rule. (AC-003, AC-004, AC-005)
- **P004 Component harness**: the real sidebar site view mounted in jsdom with a fake webview, pinning the session rules above. (AC-004, AC-005)

## Compatibility decision

**Agreed with the user on 2026-11-29: no compatibility behaviour.** Asked whether two automatic conversions of data written by earlier development builds should stay, the user answered that compatibility behaviour is not kept and the plugin uses its current formats only. The conversions this spec implemented at first — a connection in the plugin's config row turned into one identity on its first read, and a website login kept in the renderer's local storage moved into the credential store — are therefore removed. Nothing is converted, in either direction.

What that means for data written by development builds before `0.1.0-dev.23`, none of which was released:

1. **A connection in the plugin's config row without a saved site.** The row (`serverUrl`, `tokenRef`) is the active connection in the current design as well, so the plugin still connects with it. The list of saved sites stays empty: nothing is synthesized, and reading the list never writes. The surface shows the connection form over 暂无已保存的身份 with the address filled in, and the site is not signed in until the site is saved through that form. A connection configured by hand in DSH Settings is in the same state.
2. **A website login in the renderer's local storage** (key `doca.dsh-web-login`: written by build `dev.19`, read by `dev.20` to `dev.60`). It is neither read nor removed.

Preservation: the change deletes, rewrites or converts no stored data. Validation: none is needed, because no earlier format is read. Rollback: an earlier build reads its own formats again; a site saved by this build is a document that build ignores.

## Tasks

- [x] T001 P001 storage, with unit tests (AC-001, AC-002)
- [x] T002 P002 queries face with owner gate and client mirror, with unit tests (AC-002, AC-003, AC-004)
- [x] T003 P003 client surface and website session, verified in the running app (AC-003, AC-004, AC-005)
- [x] T004 Desktop end-to-end verification on the isolated Harness Dev profile against two local sites (AC-001, AC-003, AC-004, AC-005)
- [x] T005 Second audit round: a refused password sent once per run, bounds on the legacy entry (removed again with it by T007), the reasons named on the surface, and the component harness (AC-004, AC-005)
- [x] T006 Third review: one sign-in request per site whoever asks, the legacy entry bound to the bare identity (removed again with it by T007), a sign-in re-arming only its own site, no website password for a company-service profile, the session asked about while the site is visible, and tests for the guards that had none (AC-002, AC-004, AC-005)
- [x] T007 Both conversions of earlier builds' data removed at the user's decision, with tests that nothing is read or written for them; the surface for a connection without a saved site, and no connection form by itself for a company-service profile, whose list is empty now (AC-001, AC-005)

## Related changes

This specification is the primary record of the pull request that adds the plugin. The others it carries:

- [021-dsh-doca-connection](../021-dsh-doca-connection/spec.md) (full): connecting a Doca site through a sign-in that mints a personal MCP service, and the plugin's configuration row.
- [023-dsh-doca-site-view](../023-dsh-doca-site-view/spec.md) (standard): the site embedded in the main column and the right sidebar of DSH, and the compact layout of the Doca web tab.
- [020-dsh-doca-sidebar](../020-dsh-doca-sidebar/spec.md) (standard, superseded): the first reading tab and sidebar entry.
- [022-dsh-doca-workbench](../022-dsh-doca-workbench/spec.md) (standard, superseded): the compact Documents and Libraries dashboards that 023 keeps.

## Validation

See [validation.md](./validation.md).
