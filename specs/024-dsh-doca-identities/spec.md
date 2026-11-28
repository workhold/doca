# Doca identities: multi-site credentials in the DSH plugin

**Level**: full
**Status**: implemented
**Created**: 2026-11-28
**Decision**: The user asked to save and switch between multiple Doca site identities (service address + username + password). Storage follows the standard DSH plugin pattern the connection module already uses: durable state in the plugin's own config row (edited atomically through the host `ConfigEditor`), secret values in the Harness credential store referenced from config.

## Scope

Extend `@smartdoca/dsh-doca` dev.21 for Harness Desktop 0.2.2-rc.2. The plugin gains a persistent identity list and identity switching:

- Each identity records: a display name, the site URL, the website username, the MCP token reference, and a reference to the stored website password.
- The user can add, edit, delete, and switch identities from the settings surfaces (main site view, right sidebar site view).
- Switching applies the chosen identity's `serverUrl`/`tokenRef` through the existing verified atomic commit; no new MCP service is created when switching to a known identity.
- The active website session auto-relogs with the active identity's stored credentials when the hosted page is found unauthenticated (existing flow, now sourced from the identity instead of client localStorage).
- Existing single-connection profiles migrate: the current `serverUrl`/`tokenRef` becomes one identity named 默认站点, set active; behavior before first edit is unchanged.

Out of scope: real-time multi-account concurrency (one active identity per profile, as today), identity sync across machines, per-identity tool grants.

## Acceptance

- **AC-001**: A profile with the legacy single-connection config gains exactly one synthesized identity carrying the current `serverUrl`/`tokenRef`, set active; the connection keeps working across the migration; repeated activation does not duplicate identities.
- **AC-002**: Secret values (MCP token, website password) live only in the Harness credential store behind per-identity references; the config row holds references and non-secret fields; removing an identity removes its references and (for the MCP token) only when that identity is not active.
- **AC-003**: Selecting an identity atomically applies its address and MCP token reference with conflict detection; a failed commit leaves the previous connection untouched; the site view reloads on the new site.
- **AC-004**: Each identity stores its own website credentials. A fresh session (app restart, cookie loss) auto-signs the hosted website in silently with the active site's credentials — no login UI. A logout performed inside the website during a session is respected: the surface returns to the identity view (the website's own login page is never shown) and stays until the user picks or adds an identity; a wrong stored password behaves the same way.
- **AC-005**: The identity management is a full surface (not a popup) shared by both site views: on wide containers it borrows the Docca landing look (brand hero left, credentials right), shows the table 服务地址/用户名/密码/MCP 密钥 with click-to-reveal secrets (the MCP key revealed as its last 8 characters), marks the row matching the actual connection as 当前, switches via an explicit per-row 选择 control (row click also works), deletes per row, caps the table height with a sticky header so many identities never push the connection form away, and opens the connection form inline (＋, or automatically when no identity exists — first use shows the form over 暂无已保存的身份); cancel leaves the list.

## Plan

- **P001 Host storage and migration**: extend the config schema (`identities`, `activeId`); a guarded migration pass synthesizes the legacy identity; `ConfigEditor.edit` is the only write path (conflict detection preserved). (AC-001, AC-002)
- **P002 Host queries face**: manifest + service additions — `identities/list`, `identities/save` (upsert + credential writes), `identities/delete` (credential cleanup, active-guarded), `identities/select` (atomic apply), `websiteLoginInfo` (username + website password for the active or named identity). Client `remote-info` mirrors. (AC-002, AC-003, AC-004)
- **P003 Client settings UI**: identity list in the settings form (main panel overlay and sidebar tab), add/edit/delete/select, form prefill from the selected identity, existing one-login chaining per identity. (AC-004, AC-005)
- **P004 Migration of client-stored credentials**: on first successful use, the client pushes its localStorage website credentials into the active identity and clears them. (AC-001, AC-004)

## Tasks

- [x] T001 P001 host storage + migration + unit tests (AC-001, AC-002)
- [x] T002 P002 queries face (manifest, service, client mirror) + unit tests (AC-002, AC-003)
- [x] T003 P003 client settings UI + P004 credential migration + tests (AC-004, AC-005)
- [ ] T004 Desktop install and end-to-end verification (migration, switch, restart relogin) (AC-001, AC-003, AC-004)

## Validation

**Result**: pending

To be recorded after T001–T004; must cover migration of a real profile (the local dev profile), an identity switch between the local and remote sites, restart relogin, and delete semantics.
