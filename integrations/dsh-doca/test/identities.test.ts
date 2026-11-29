import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  CREDENTIAL_REF_PATTERN,
  IDENTITIES_REF,
  deleteIdentity,
  guardedCredentials,
  loadIdentities,
  sameSite,
  saveIdentityFromSignIn,
  selectIdentity,
  upsertIdentity,
  webPasswordRef,
  type IdentityCredentials,
  type IdentityState,
} from '../src/identities/identities.js'

function fakeCredentials() {
  const store = new Map<string, string>()
  const failing = new Set<string>()
  const credentials = {
    store,
    failing,
    resolve: async (ref: string) => {
      const value = store.get(ref)
      return value === undefined ? undefined : { value, source: 'test' }
    },
    set: async (ref: string, value: string) => {
      if (failing.has(ref)) throw new Error(`store refused ${ref}`)
      store.set(ref, value)
    },
    unset: async (ref: string) => { store.delete(ref) },
  }
  return credentials satisfies IdentityCredentials & { store: Map<string, string>, failing: Set<string> }
}

type Applied = { serverUrl?: string; tokenRef?: string }
type Change = (current: Record<string, unknown>) => Record<string, unknown>

/** A config editor whose current row is `current`; `refuse` makes the commit reject. */
function fakeEditor(current: Applied = { serverUrl: 'https://old.example', tokenRef: 'DOCA_MCP_TOKEN' }, refuse = false) {
  const applied: Applied = {}
  const edit = async (_entry: { readonly options: { readonly id: string } }, change: Change) => {
    const next = change({ ...current })
    if (refuse) throw new Error('configuration entry is overridden by a home patch')
    applied.serverUrl = String(next.serverUrl)
    applied.tokenRef = String(next.tokenRef)
  }
  return { applied, edit }
}

const PROD = { name: 'Prod', serverUrl: 'https://prod.example', username: '', tokenRef: 'DOCA_MCP_SITE_prod_abcdef' }
const LOCAL = { name: 'Local', serverUrl: 'http://127.0.0.1:39130', username: 'dev', tokenRef: 'DOCA_MCP_SITE_local_1' }
const readState = async (credentials: ReturnType<typeof fakeCredentials>): Promise<IdentityState> =>
  JSON.parse(credentials.store.get(IDENTITIES_REF) ?? '{}') as IdentityState

/** A store that already holds one saved site, the way every site is saved: through the store's own write path. */
async function savedCredentials() {
  const credentials = fakeCredentials()
  const state = await upsertIdentity(credentials, { identities: [] }, PROD)
  return { credentials, state }
}

describe('Doca identities', () => {
  it('lists nothing when nothing is stored, and a read never writes', async () => {
    const credentials = fakeCredentials()
    // No conversion of an earlier connection: a site enters the list only through a
    // sign-in or an explicit save, never through a read.
    expect(await loadIdentities(credentials)).toEqual({ identities: [] })
    expect(credentials.store.size).toBe(0)
    expect(await loadIdentities(credentials)).toEqual({ identities: [] })
  })

  it('returns what is stored, unchanged', async () => {
    const { credentials, state } = await savedCredentials()
    expect(await loadIdentities(credentials)).toEqual(state)
    expect(state.identities).toHaveLength(1)
    expect(state.activeId).toBe(state.identities[0]?.id)
  })

  it('records a sign-in as the first identity of an empty list, under its site', async () => {
    const credentials = fakeCredentials()
    // The row as committed may carry a trailing slash.
    const next = await saveIdentityFromSignIn(credentials, 'DOCA_MCP_TOKEN', { serverUrl: 'https://prod.example/', username: 'dev', password: 'pw' })
    expect(next.identities).toHaveLength(1)
    expect(next.identities[0]).toMatchObject({ name: 'prod.example', serverUrl: 'https://prod.example', tokenRef: 'DOCA_MCP_TOKEN', username: 'dev' })
    expect(next.activeId).toBe(next.identities[0]?.id)
    expect(credentials.store.get(next.identities[0]?.passwordRef ?? '')).toBe('pw')
  })

  it('upserts identities with stable ids and stores the website password separately', async () => {
    const { credentials, state } = await savedCredentials()
    const next = await upsertIdentity(credentials, state, { ...LOCAL, password: 'dev-passphrase' })
    expect(next.identities).toHaveLength(2)
    const added = next.identities.find(item => item.serverUrl === LOCAL.serverUrl)
    expect(added?.username).toBe('dev')
    expect(credentials.store.get(added?.passwordRef ?? '')).toBe('dev-passphrase')
    // Editing keeps the id and the password reference, and keeps the stored password
    // when no new one is given.
    const edited = await upsertIdentity(credentials, next, { ...LOCAL, id: added?.id, name: 'Renamed' })
    const kept = edited.identities.find(item => item.id === added?.id)
    expect(kept?.name).toBe('Renamed')
    expect(kept?.passwordRef).toBe(added?.passwordRef)
    expect(credentials.store.get(kept?.passwordRef ?? '')).toBe('dev-passphrase')
  })

  it('fails the save when the password cannot be stored, leaving the list unchanged', async () => {
    const { credentials, state } = await savedCredentials()
    // The password reference of a new identity is derived from a random id, so make
    // every write of a password-shaped reference fail.
    const original = credentials.set.bind(credentials)
    credentials.set = async (ref: string, value: string) => {
      if (ref.startsWith('DOCA_WEB_')) throw new Error('store refused the password')
      await original(ref, value)
    }
    await expect(upsertIdentity(credentials, state, { ...LOCAL, password: 'dev-passphrase' })).rejects.toThrow('store refused')
    expect((await readState(credentials)).identities).toHaveLength(1)
  })

  it('deletes an identity but keeps the token the active connection runs on', async () => {
    const { credentials, state } = await savedCredentials()
    credentials.store.set(PROD.tokenRef, 'token-in-use')
    const removed = await deleteIdentity(credentials, state, state.activeId!, PROD.tokenRef)
    expect(removed.identities).toHaveLength(0)
    expect(removed.activeId).toBeUndefined()
    // The connection still runs on that token, so it stays in the store.
    expect(credentials.store.get(PROD.tokenRef)).toBe('token-in-use')
  })

  it('deletes the minted token of an identity nothing uses any more, and never a user-managed one', async () => {
    const { credentials, state } = await savedCredentials()
    credentials.store.set(LOCAL.tokenRef, 'local-token')
    credentials.store.set('DOCA_MCP_TOKEN', 'user-managed')
    const withLocal = await upsertIdentity(credentials, state, LOCAL)
    const local = withLocal.identities.find(item => item.serverUrl === LOCAL.serverUrl)!
    const removed = await deleteIdentity(credentials, withLocal, local.id, PROD.tokenRef)
    expect(removed.identities).toHaveLength(1)
    expect(credentials.store.has(LOCAL.tokenRef)).toBe(false)
    // An identity that carries the user's own reference leaves it untouched when it
    // is deleted while not in use.
    const managed = await upsertIdentity(credentials, removed, { ...LOCAL, id: 'keep', tokenRef: 'DOCA_MCP_TOKEN', serverUrl: 'https://second.example' })
    const second = managed.identities.find(item => item.id === 'keep')!
    const last = await deleteIdentity(credentials, managed, second.id, 'some-other-ref')
    expect(last.identities).toHaveLength(1)
    expect(credentials.store.get('DOCA_MCP_TOKEN')).toBe('user-managed')
  })

  it('keeps a token another identity still refers to', async () => {
    const { credentials, state } = await savedCredentials()
    credentials.store.set(PROD.tokenRef, 'shared')
    const shared = await upsertIdentity(credentials, state, { ...LOCAL, id: 'shared', tokenRef: PROD.tokenRef, serverUrl: 'https://mirror.example' })
    const removed = await deleteIdentity(credentials, shared, 'shared', undefined)
    expect(removed.identities).toHaveLength(1)
    expect(credentials.store.get(PROD.tokenRef)).toBe('shared')
  })

  it('select applies the identity and marks it active; an unknown id changes nothing', async () => {
    const { credentials, state } = await savedCredentials()
    const next = await upsertIdentity(credentials, state, LOCAL)
    const local = next.identities.find(item => item.serverUrl === LOCAL.serverUrl)!
    const editor = fakeEditor({ serverUrl: PROD.serverUrl, tokenRef: PROD.tokenRef })
    expect(await selectIdentity(credentials, editor, { options: { id: 'entry' } }, next, local.id)).toBe(true)
    expect(editor.applied).toEqual({ serverUrl: local.serverUrl, tokenRef: local.tokenRef })
    expect((await loadIdentities(credentials)).activeId).toBe(local.id)
    const refusing = fakeEditor({}, true)
    expect(await selectIdentity(credentials, refusing, { options: { id: 'entry' } }, next, 'missing-id')).toBe(false)
  })

  it('puts the active marker back when the config commit is refused', async () => {
    const { credentials, state } = await savedCredentials()
    const next = await upsertIdentity(credentials, state, LOCAL)
    const before = await readState(credentials)
    const local = next.identities.find(item => item.serverUrl === LOCAL.serverUrl)!
    await expect(selectIdentity(credentials, fakeEditor({}, true), { options: { id: 'entry' } }, next, local.id)).rejects.toThrow('home patch')
    // Row and stored marker both still describe the previous connection.
    expect((await readState(credentials)).activeId).toBe(before.activeId)
  })

  it('records the committed token of a sign-in under the normalized site address', async () => {
    const { credentials, state } = await savedCredentials()
    // The row as committed may carry a trailing slash; it names the same site as the
    // saved identity, so it must update that one instead of adding a duplicate.
    const next = await saveIdentityFromSignIn(credentials, 'DOCA_MCP_TOKEN', {
      serverUrl: 'https://prod.example/', username: 'dev', password: 'pw',
    })
    expect(next.identities).toHaveLength(1)
    expect(next.identities[0]).toMatchObject({ id: state.identities[0]?.id, serverUrl: 'https://prod.example', tokenRef: 'DOCA_MCP_TOKEN', username: 'dev' })
  })

  it('moves the active marker to the identity the sign-in just committed', async () => {
    const { credentials, state: before } = await savedCredentials()
    // The config row is the active connection: stored credentials for the silent
    // sign-in are looked up by it, so the marker has to follow.
    const next = await saveIdentityFromSignIn(credentials, 'DOCA_MCP_TOKEN_B', {
      serverUrl: 'https://other.example', username: 'dev2', password: 'pw2',
    })
    const saved = next.identities.find(item => item.serverUrl === 'https://other.example')
    expect(next.activeId).toBe(saved?.id)
    expect(before.activeId).not.toBe(next.activeId)
  })

  it('drops the token a replaced identity was minted once nothing uses it, never a user-managed one', async () => {
    const { credentials } = await savedCredentials()
    credentials.store.set(PROD.tokenRef, 'old-minted-token')
    const signIn = { serverUrl: PROD.serverUrl, username: 'dev', password: 'pw' }
    // The row already runs on the newly committed token, so the previous minted one
    // has no user left.
    const next = await saveIdentityFromSignIn(credentials, 'DOCA_MCP_SITE_prod_new', signIn, 'DOCA_MCP_SITE_prod_new')
    expect(next.identities).toHaveLength(1)
    expect(credentials.store.has(PROD.tokenRef)).toBe(false)
    // A reference the user manages themselves is never removed by the plugin.
    credentials.store.set('DOCA_MCP_TOKEN', 'user-managed')
    await saveIdentityFromSignIn(credentials, 'DOCA_MCP_TOKEN', signIn, 'DOCA_MCP_TOKEN')
    await saveIdentityFromSignIn(credentials, 'DOCA_MCP_SITE_prod_newest', signIn, 'DOCA_MCP_SITE_prod_newest')
    expect(credentials.store.get('DOCA_MCP_TOKEN')).toBe('user-managed')
  })

  it('writes only references that match the Harness credential-store grammar', async () => {
    expect(CREDENTIAL_REF_PATTERN.test(IDENTITIES_REF)).toBe(true)
    expect(CREDENTIAL_REF_PATTERN.test(webPasswordRef(randomUUID()))).toBe(true)
    const credentials = fakeCredentials()
    const guarded = guardedCredentials(credentials)
    await expect(guarded.set('doca-identities', 'x')).rejects.toThrow('Invalid credential reference')
    await expect(guarded.unset('9abc')).rejects.toThrow('Invalid credential reference')
    expect(credentials.store.size).toBe(0)
    await guarded.set('DOCA_OK_1', 'x')
    expect(credentials.store.get('DOCA_OK_1')).toBe('x')
    const guardedUnset = vi.spyOn(credentials, 'unset')
    await guarded.unset('DOCA_OK_1')
    expect(guardedUnset).toHaveBeenCalledExactlyOnceWith('DOCA_OK_1')
  })

  it('tells the same site apart from another deployment under one origin', () => {
    expect(sameSite('https://host/doca', 'https://host/doca/')).toBe(true)
    expect(sameSite('https://host/doca', 'https://host/doca-b')).toBe(false)
    expect(sameSite('https://host', 'https://other.host')).toBe(false)
    expect(sameSite('not a url', 'https://host')).toBe(false)
  })
})
