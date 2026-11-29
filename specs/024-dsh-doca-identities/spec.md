# Doca identities: several Doca sites in the DSH plugin

**Level**: full
**Status**: implemented
**Created**: 2026-11-28
**Decision**: On 2026-11-28 the user asked to save and switch between several Doca sites, each with its service address, username and password, and chose storage "the way a standard DSH plugin stores it". Durable state therefore lives in the Harness credential store, the same seam the connection module already uses for MCP tokens, while the plugin config row stays the active connection. On 2026-11-29 the user directed the surface design: identity management is a full surface rather than popups, the site's own login page is never shown, and signing out inside the site returns to this surface.

## Scope

Extend `@smartdoca/dsh-doca` for Harness Desktop 0.2.2-rc.2.

- Each identity records a display name, the site URL, the website username, the MCP token reference, and a reference to the stored website password.
- One **identity surface** serves both site views (the main column and the right sidebar tab). It lists the saved sites as credential rows, switches, deletes, and adds a site through the connection form. On wide containers it shows the Doca landing look beside the list.
- Selecting an identity applies its `serverUrl`/`tokenRef` through the existing conflict-checked commit; no new MCP service is created when switching to a known identity.
- The website session: a fresh session (after an app restart) is signed in silently with the stored credentials of the site being shown. A logout performed inside the site is respected for the rest of the run.
- A profile with a single legacy connection gains one identity for it on first read.

Out of scope: several accounts signed in at once, identity sync across machines, per-identity tool grants, editing an identity without signing in to its site again, and sign-in through an external provider.

## Acceptance

- **AC-001**: A profile with the legacy single-connection config gains exactly one identity carrying the current `serverUrl`/`tokenRef`, set active; the connection keeps working across the migration; repeated reads do not duplicate identities.
- **AC-002**: Secret values (MCP token, website password) live only in the Harness credential store behind per-identity references that match the store's reference grammar; the config row holds references and non-secret fields. Removing an identity removes its password, and removes its MCP token when the plugin minted it and nothing uses it any more.
- **AC-003**: Selecting an identity applies its address and MCP token reference in one conflict-checked commit. A refused commit leaves both the config row and the stored active marker untouched and is reported in the surface; a lost response (the commit reloads the plugin) is treated as success.
- **AC-004**: Each identity stores its own website credentials. A fresh session is signed in silently with the credentials of the identity that belongs to the site being shown, and only with those: credentials of another site are never sent to it, including while a switch is in progress. A logout performed inside the site is not undone automatically; the surface returns and offers 连接 (Connect) on the current row, which signs in again and enters the site on its document list. A site that refuses the stored password ends on the surface, and that password is not sent again in the run — not by a document link, an in-page navigation or another surface — until the user connects, signs in, selects an identity or restarts the app. When no password is stored for the site, the surface says so at once and offers no 连接.
- **AC-005**: The identity surface shows one credential row per site (the username over the site address) with password and MCP key pills that reveal on click, copy the full value on the second click and hide on the third (the MCP key is shown by its last eight characters; its pill appears only when the list card is at least 400 px wide, so the narrower right-sidebar surface offers the password pill alone). The row of the live connection is marked 当前, every other row has 选择 (Select), delete asks for a second click, ＋ toggles the connection form (first use opens it over 暂无已保存的身份, and it can be closed again), failures of list, select, delete and save are reported in the surface, and every control is reachable by keyboard. The surface also names why the site is not signed in (the stored login was refused; no password is saved) and, when the configured site cannot be connected at all, the connection's reason together with a control that opens the connection form. Both locales cover all copy.

## Plan

- **P001 Storage and migration**: the identity document in the credential store, the reference-grammar guard, the lazy migration of a legacy connection. [plan.md](./plan.md) has the shapes. (AC-001, AC-002)
- **P002 Queries face**: five owner-gated methods on the existing Typert face; the site of a saved identity is derived from the committed config row; `websiteLoginInfo` names the site its credentials belong to. (AC-002, AC-003, AC-004)
- **P003 Client surface and website session**: the identity surface shared by both site views, switching that carries the chosen identity until the host has followed, the silent sign-in of a fresh session, and the logout rule. (AC-003, AC-004, AC-005)
- **P004 Component harness**: the real sidebar site view mounted in jsdom with a fake webview, pinning the session rules above. (AC-004, AC-005)

## Compatibility decision

**Awaiting the user's agreement.** AGENTS.md requires that agreement separately from this spec's status; the behaviour below is implemented and is what the code does today.

Two automatic conversions of data written by earlier development builds exist:

1. **Legacy config row to one identity.** Affected: profiles of `0.1.0-dev.5` to `dev.20` with `serverUrl` and `tokenRef` set and no identity document yet. Behaviour: on first read the plugin synthesizes one identity named `Default site` that carries that pair, without a username or a password, and marks it active. The config row itself is not rewritten. Preservation: nothing is removed; the token and the row stay as they are. Rollback: a previous build ignores the stored list and keeps using the row. A row without both values yields an empty list.
2. **Website credentials kept in the renderer's localStorage by `0.1.0-dev.13` to `dev.20`** (key `doca.dsh-web-login`). Behaviour: the entry is tried only on the identity such a legacy connection becomes on its first read — one without username and without password, which is where it can belong — and there once per run; a site that refuses it does not see it again in that run, and an identity that once had a login is never tried with it. After the identity store has confirmed the save the entry is removed. The entry cannot record which site it belonged to, so it is tried on whichever site the embedded page is showing at that moment, without consulting the host's config row for it. Rollback: an entry that was not saved is left in place.

No config field was renamed, removed or given a new meaning, and no other stored data is converted.

## Tasks

- [x] T001 P001 storage and migration, with unit tests (AC-001, AC-002)
- [x] T002 P002 queries face with owner gate and client mirror, with unit tests (AC-002, AC-003, AC-004)
- [x] T003 P003 client surface and website session, verified in the running app (AC-003, AC-004, AC-005)
- [x] T004 Desktop end-to-end verification on the isolated Harness Dev profile against two local sites (AC-001, AC-003, AC-004, AC-005)
- [x] T005 Second audit round: a refused password sent once per run, bounds on the legacy entry, the reasons named on the surface, and the component harness (AC-004, AC-005)
- [x] T006 Third review: one sign-in request per site whoever asks, the legacy entry bound to the bare identity, a sign-in re-arming only its own site, no website password for a company-service profile, the session asked about while the site is visible, and tests for the guards that had none (AC-004, AC-005)

## Validation

See [validation.md](./validation.md).
