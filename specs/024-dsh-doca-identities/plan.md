# Plan: Doca identities

Implementation order and the concrete shapes. Read [spec.md](./spec.md) first.

## Storage shapes

The identity list is one JSON document in the Harness credential store, under the reference `DOCA_IDENTITIES`:

```ts
export interface DocaIdentity {
  id: string          // uuid, stable
  name: string        // display name (the current surface shows the username instead)
  serverUrl: string   // normalized site URL
  username: string    // website login username (form prefill and silent sign-in)
  tokenRef: string    // credential reference: this identity's MCP token
  passwordRef: string // credential reference: this identity's website password ('' = none)
}

export interface IdentityState {
  identities: readonly DocaIdentity[]
  activeId?: string   // the identity the config row was last applied from
}
```

- The plugin config row is unchanged. Its `serverUrl` and `tokenRef` are the active connection and the only authority on which site is connected; the surface marks the current row from the live connection status, not from `activeId`.
- Every reference must match the credential store's grammar `/^[A-Za-z_][A-Za-z0-9_]*$/`. A reference outside it is rejected when the store is validated at the next start, and that rejection takes the whole app down, so `src/identities/identities.ts` checks the grammar in front of every write. A password reference is `DOCA_WEB_` plus the identity id without hyphens.
- Secrets never enter the config row or the identity document; only references do.
- The list is not kept in the config row: the row is plain profile configuration shown in settings, and the list belongs next to the secrets it refers to, which leaves one place to inspect.

## Migration (P001)

Where: `loadIdentities()` in `src/identities/identities.ts`, called by every identity method.

1. Read `DOCA_IDENTITIES`. A parseable document is returned as it is (re-entrant, no write).
2. With no document and a config row that has both `serverUrl` and `tokenRef`, synthesize `{ id: uuid, name: 'Default site', serverUrl, username: '', tokenRef, passwordRef: '' }` and mark it active.
3. Otherwise the list is empty.

The synthesized state is written to the store; a failed write is retried on the next read. The compatibility decision in the spec covers this step.

## Queries face (P002)

All five methods are owner-gated and answer with a `UiOutcome`. Failure codes carry the `doca/` prefix so the client can show them.

- `identitiesList()` answers `{ identities: [{ id, name, serverUrl, username, active }], activeId? }`.
- `identitiesSave({ name?, username, password? })` upserts the identity of the site the config row points at. The site address is read from the committed row and normalized, never taken from the client: the row is the address and token pair that was just verified. The saved identity becomes the active one. A password that cannot be stored fails the whole call, so an identity never ends up with a missing password.
- `identitiesRemove({ id })` removes the identity and its password. Its MCP token is removed only when the plugin minted it (reference prefix `DOCA_MCP_SITE_`), no remaining identity refers to it, and it is not the one the active connection runs on. A reference the user manages is never removed.
- `identitiesSelect({ id })` stores the active marker, then applies `{ serverUrl, tokenRef }` through one conflict-checked `ConfigEditor.edit`. A refused commit restores the marker and answers `doca/select-failed`. Refused for profiles with a configured user ID, like the sign-in is.
- `websiteLoginInfo({ id? })` answers `{ username, password, mcpToken, serverUrl }`. An explicit `id` wins. Otherwise only an identity of the connected site qualifies; there is no fallback to another site's identity. An identity without a password is answered with an empty one, and a site without any identity with `doca/not-configured`, so the surface can tell "nothing is stored" from "no answer yet". A company-service profile (a configured user ID) is refused with `doca/company-connection`, as the sign-in is: its website is not signed in from the plugin, so no password is handed out.

`client/remote-info.ts` mirrors the manifest codecs with the same constraints.

## Client (P003)

- `IdentityList` (`client/tabs.tsx`) renders the rows. It reads secrets from the host only when a pill is first revealed and drops them when the pill is hidden again. Select waits for the host answer: a refusal is shown and the site is not changed, a transport failure is treated as committed because the commit reloads the plugin.
- A switch hands the chosen site and identity to the surface. Until the host connection has followed the committed row, the embedded site is pointed straight at the chosen site and asks for that identity's credentials, so nothing of the previous site crosses over.
- `SiteGuest` owns the website session of the shared browser partition. A page outside the configured site is turned back when the navigation commits, and credentials are sent only to a page of the site the identity belongs to. The sessions seen in this renderer run are remembered per site (`seenSessions`): a probe that finds a site signed out after it was signed in earlier records the user's logout, and the automatic sign-in stays off for that site until the user selects it, signs in, connects again, or restarts the app. A 4xx answer to the stored password is remembered the same way (`refused`), so no path sends it again in the run until the user connects, selects an identity, signs in to that site or restarts. One sign-in request is in flight per site at a time, shared by every guest of the site and by the check that precedes a dock Browser tab.
- The website login that builds `0.1.0-dev.13` to `dev.20` kept in the renderer's local storage (`doca.dsh-web-login`) is moved into the identity store the first time the bare identity such a connection becomes is shown: the entry is tried once per run, only there, and removed only after the store confirmed the save. It cannot say which site it belonged to, which is why it is never tried on an identity that once had a login.
- The page stays under an opaque cover until a probe of the site's own page has settled the session (or, when the site has loaded but its API does not answer, for a few seconds), so the site's login page is never visible. The cover is keyed to the guest's attempt, so it is up in the commit that rebuilds the guest. A committed page is probed 300 ms after it commits, and the session is asked about every 5 s while the site is visible and when the user returns to it, for a sign-out that changes no address.
- Why the site is not signed in travels with that answer to the surface (`signed-out`, `refused`, `no-credentials`, `company`), which names the last three under the rows and offers 连接 when the website session is what is gone and a login is stored for the site: after a logout, and after the site refused the login (连接 then tries that password once more). When the host cannot connect the configured site at all, the surface names the connection's reason and offers the connection form.
- A reading tab's link to a document opens a dock Browser tab only when a mounted guest confirms the website session; otherwise it shows the site view, mounting it first when none is mounted and asking within one budget of 5 s.
- The surface is shared by the main-column view and the sidebar tab through `useSiteSurface`.

## Test seams

Host tests use in-memory credential and editor fakes: `test/identities.test.ts` covers the storage rules, and `test/identities-backend.test.ts` loads the plugin through `apply()` with a real Cordis context and a config editor whose commits can be refused, covering the handlers behind the five methods (the legacy migration, credentials handed out only for the right site, a refused and an accepted switch, a company-service profile, removal, and a caller that is not the owner). The owner gate of all five methods is covered in `test/queries.test.ts`.

The client's session rules are covered by a component harness, `test/site-guest.test.ts`: the real sidebar site view mounted in jsdom with a fake `<webview>` under fake timers, with a plain-DOM stand-in for the host's UI primitives (`test/fixtures/dsh-primitives-stub.tsx`, aliased in `vitest.config.ts`). It pins when the loading cover lifts, to which page credentials are read or posted, what an open request from the site does, what a refused password and the legacy entry may send, and what the surface names. `test/client.test.ts` checks the entry wiring with the components mocked, and `test/site-address.test.ts` covers the address helpers. The surface's appearance is verified in the running app; [validation.md](./validation.md) records what was exercised.
