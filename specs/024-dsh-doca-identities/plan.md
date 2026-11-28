# Plan: Doca identities

Implementation order and the concrete shapes. Read `spec.md` first.

## Storage shapes

Config row additions (everything else in `DocaPluginConfig` stays):

```ts
export interface DocaIdentity {
  id: string          // uuid, stable
  name: string        // user-facing (e.g. 线上站点, 本地开发)
  serverUrl: string   // normalized site URL
  username: string    // website login username (prefill + auto-relogin)
  tokenRef: string    // credential ref: this identity's MCP token
  passwordRef: string // credential ref: this identity's website password ('' = none)
}

// DocaPluginConfig additions:
identities?: DocaIdentity[] // undefined = legacy profile, migrate lazily
activeId?: string           // matches identities[].id; absent until migration
```

Secrets never enter the config row. The MCP token keeps its existing
`credentials.set(tokenRef, …)`; the website password gains
`credentials.set('doca-web-' + identity.id, password)`.

## Migration (P001)

Where: host `apply()` — after the remote mount, before queries serve reads.
Atomic write via `get('configEditor').edit(entry, change)`:

1. Read the entry config.
2. If `identities` is an array → done (re-entrant, no write).
3. If `serverUrl` is non-empty → synthesize
   `{id: uuid, name: '默认站点', serverUrl, username: '', tokenRef, passwordRef: ''}`,
   `activeId = id`.
4. If `serverUrl` is empty → `identities = []`, no activeId (unconfigured).
5. Write; the edit's conflict check guards concurrent profile writes.

Repeated apply/migration must be a no-op (step 2 guards).

## Queries face (P002)

Manifest additions (host invocations, client calls):

- `identitiesList()` → `{ identities: DocaIdentity[]; activeId?: string }`
  — reads the entry (no write).
- `identitiesSave({ identity: {id?, name, serverUrl, username}, password?: string })`
  → upsert; when `password` is a non-empty string:
  `credentials.set('doca-web-' + id, password)` and set `passwordRef`; new ids
  are minted server-side; the response carries the stored identity.
- `identitiesDelete({ id })` → remove from the list; `credentials.unset(passwordRef)`;
  the MCP tokenRef is unset ONLY when the id is not active; selecting another
  identity first is the documented flow.
- `identitiesSelect({ id })` → atomic `edit` applying
  `{serverUrl, tokenRef, activeId}` from the stored identity (conflict-checked),
  then `{ serverUrl: identity.serverUrl, tokenRef: identity.tokenRef }`-shaped
  reconnection by the caller (existing post-commit flow).
- `websiteLoginInfo({ id? })` → `{ username: identity.username, password }` where
  `password = credentials.resolve(identity.passwordRef)`; defaults to the active
  identity. Feeds the client's auto-relogin fetch. Password to the client is
  within the app boundary (the client fetches the site login itself).

## Client (P003)

- Settings form gains an identity header: rows (name + site, active marked),
  新增 opens a blank form, row click selects for editing, 删除 after confirm,
  使用/切换 calls `identitiesSelect` then reloads the site view.
- `onSignedIn` chaining: after a successful MCP sign-in the client calls
  `identitiesSave` with the entered username + password and the returned
  connection, then selects it — replacing the localStorage stash.
- Auto-relogin: probe unauthenticated → `websiteLoginInfo` → guest fetch login →
  reload (existing mechanism, new source). localStorage credentials migrate on
  the first successful auto-login or save, then are removed.

## Test seams

Host tests use the same in-memory config editor + credentials fakes as
`connection.test.ts`; client tests stub the remote as today.
