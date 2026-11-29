import { afterEach, describe, expect, it, vi } from 'vitest'
import * as docaModule from '../src/index.js'
import { IDENTITIES_REF, webPasswordRef } from '../src/identities/identities.js'
import DocaQueriesService, { type DocaQueriesBackend } from '../src/queries/service.js'
import { HttpDocaWire } from '../src/wire/http-adapter.js'
import { ok } from '../src/wire/result.js'
import { hostContext, pluginEntry } from './fixtures/host-context.js'
import type { WireCall } from '../src/wire/types.js'

const PROD = 'https://prod.example'
const OTHER = 'https://other.example'
const TOKEN = 'DOCA_MCP_SITE_prod_1'
const OTHER_TOKEN = 'DOCA_MCP_SITE_other_1'
const signal = () => new AbortController().signal

type ConfigEntry = { options: { id: string; config: Record<string, unknown> } }

interface StartOptions {
  /** The config row as the profile stores it, before normalization. */
  row?: Record<string, unknown>
  userId?: string
}

/**
 * The plugin loaded the way DSH loads it — through a real Cordis context with every
 * host service provided by a sibling entry — plus a config editor over one entry
 * row whose commits can be refused, as a home patch would make them.
 */
async function start(options: StartOptions = {}) {
  const store = new Map<string, string>()
  const row: Record<string, unknown> = { serverUrl: PROD, tokenRef: TOKEN, ...(options.row ?? {}) }
  const commits: Array<Record<string, unknown>> = []
  const refusing = { now: false }
  const mounted: { entry?: ConfigEntry } = {}
  const configEditor = {
    async edit(target: ConfigEntry, change: (current: Record<string, unknown>) => Record<string, unknown>) {
      const next = change(structuredClone(target.options.config))
      // A home patch or an inactive entry makes the editor refuse every edit.
      if (refusing.now) throw new Error('configuration entry is overridden by a home patch')
      commits.push(next)
      Object.assign(row, next)
      Object.assign(target.options.config, next)
    },
    configuration() {
      return mounted.entry === undefined ? [] : [{ entry: mounted.entry, inherited: {}, override: structuredClone(row) }]
    },
  }
  const host = await hostContext({
    credentials: {
      resolve: async (ref: string) => {
        const value = store.get(ref)
        return value === undefined ? undefined : { value, source: 'test' }
      },
      set: async (ref: string, value: string) => { store.set(ref, value) },
      unset: async (ref: string) => { store.delete(ref) },
    },
    tools: { register: () => () => {} },
    skills: { register: () => () => {} },
    // Named by `inject`, so it must be provided; no transfer runs here.
    fs: {},
    mcpManager: { register: () => () => {}, list: () => [] },
    typert: { register: () => () => {} },
    configEditor,
  })
  const config = {
    serverUrl: String(row.serverUrl), tokenRef: String(row.tokenRef),
    ...(options.userId !== undefined ? { userId: options.userId } : {}),
  }
  // DSH's loader attaches the entry to the plugin's fiber before `apply` runs; plain
  // Cordis has no loader, so the test stands in for it at that moment.
  const pluginEntryRow: ConfigEntry = { options: { id: '@smartdoca/dsh-doca', config: { ...config } } }
  const entry = pluginEntry({
    name: docaModule.name,
    inject: docaModule.inject,
    Config: docaModule.Config,
    apply: (ctx: unknown, config: unknown) => {
      const active = (ctx as { fiber?: object }).fiber
      if (active !== undefined) Object.assign(active, { entry: pluginEntryRow })
      return (docaModule.apply as (ctx: unknown, config: unknown) => unknown)(ctx, config)
    },
  })
  const fiber = host.root.plugin(entry, config)
  await fiber
  mounted.entry = pluginEntryRow
  const owner = host.root.extend({ invocation: { peer: { principal: { kind: 'owner' } } } })
  const service = () => owner.get('doca') as DocaQueriesService
  return { ...host, fiber, store, row, commits, service, refuse: (value: boolean) => { refusing.now = value } }
}

const readState = (store: Map<string, string>) =>
  JSON.parse(store.get(IDENTITIES_REF) ?? '{}') as { identities: Array<{ id: string; serverUrl: string; tokenRef: string; passwordRef: string }>, activeId?: string }

/** Add a second saved identity by hand, the way an earlier session would have left it. */
function addOtherIdentity(store: Map<string, string>, withPassword = true) {
  const before = readState(store)
  store.set(IDENTITIES_REF, JSON.stringify({
    identities: [
      ...before.identities,
      { id: 'other-id', name: 'Other', serverUrl: OTHER, username: 'other', tokenRef: OTHER_TOKEN, passwordRef: webPasswordRef('other-id') },
    ],
    activeId: 'other-id',
  }))
  if (withPassword) store.set(webPasswordRef('other-id'), 'other-pw')
}

afterEach(() => { vi.restoreAllMocks() })

/** The connection probe answers locally; no network is touched. */
function localWire() {
  vi.spyOn(HttpDocaWire.prototype, 'initialize').mockImplementation(async () => ok({ serverVersion: '0.2.46' }))
  vi.spyOn(HttpDocaWire.prototype, 'listTools').mockImplementation(async () => ok(['doca_tools', 'doca_call']))
  vi.spyOn(HttpDocaWire.prototype, 'call').mockImplementation(async (_request: WireCall) => ok({}))
}

describe('the identities face of the plugin', () => {
  it('migrates a legacy row into one identity and records a sign-in on that identity', async () => {
    localWire()
    const h = await start({ row: { serverUrl: `${PROD}/`, tokenRef: TOKEN } })
    try {
      const listed = await h.service().identitiesList(signal())
      // The list names the site; token references stay inside the host.
      expect(listed).toEqual({ ok: true, value: { identities: [{ id: expect.any(String), name: 'Default site', serverUrl: PROD, username: '', active: true }], activeId: expect.any(String) } })
      // A row written with a trailing slash names the same site: the save updates the
      // migrated identity instead of adding a second one for it.
      const saved = await h.service().identitiesSave({ username: 'dev', password: 'pw' }, signal())
      expect(saved.ok).toBe(true)
      if (!saved.ok) return
      expect(saved.value.identities).toHaveLength(1)
      expect(saved.value.identities[0]).toMatchObject({ serverUrl: PROD, username: 'dev', active: true })
      const state = readState(h.store)
      expect(h.store.get(state.identities[0]!.passwordRef)).toBe('pw')
      expect(state.activeId).toBe(state.identities[0]!.id)
      // Reading the row for the save wrote nothing to the profile.
      expect(h.commits).toHaveLength(0)
    } finally {
      await h.fiber.dispose()
      await h.dispose()
    }
  })

  it('hands out credentials only for the connected site, or for the identity named explicitly', async () => {
    localWire()
    const h = await start()
    try {
      await h.service().identitiesSave({ username: 'dev', password: 'prod-pw' }, signal())
      // A second identity exists and is marked active, but the row still runs the first site.
      addOtherIdentity(h.store)
      const own = await h.service().websiteLoginInfo({}, signal())
      expect(own).toMatchObject({ ok: true, value: { username: 'dev', password: 'prod-pw', serverUrl: PROD } })
      const named = await h.service().websiteLoginInfo({ id: 'other-id' }, signal())
      expect(named).toMatchObject({ ok: true, value: { username: 'other', password: 'other-pw', serverUrl: OTHER } })
    } finally {
      await h.fiber.dispose()
      await h.dispose()
    }
    // A row that points at a site without an identity gets nothing: the active
    // marker of another site is not a fallback.
    localWire()
    const stranger = await start({ row: { serverUrl: 'https://third.example', tokenRef: 'DOCA_MCP_SITE_third_1' } })
    try {
      await stranger.service().identitiesSave({ username: 'dev', password: 'pw' }, signal())
      const state = readState(stranger.store)
      stranger.store.set(IDENTITIES_REF, JSON.stringify({
        identities: state.identities.map(item => ({ ...item, serverUrl: OTHER, tokenRef: OTHER_TOKEN })),
        activeId: state.activeId,
      }))
      expect(await stranger.service().websiteLoginInfo({}, signal())).toMatchObject({ ok: false, error: { code: 'doca/not-configured' } })
    } finally {
      await stranger.fiber.dispose()
      await stranger.dispose()
    }
  })

  it('records a sign-in under the site the committed row names, not under the pair this instance still runs', async () => {
    localWire()
    const h = await start()
    try {
      // A sign-in for another site has just been committed; this instance has not
      // been reloaded for it, so its own pair still names the previous site.
      Object.assign(h.row, { serverUrl: 'https://fresh.example', tokenRef: 'DOCA_MCP_SITE_fresh_1' })
      const saved = await h.service().identitiesSave({ username: 'dev', password: 'fresh-pw' }, signal())
      expect(saved.ok).toBe(true)
      if (!saved.ok) return
      expect(saved.value.identities.map(item => [item.serverUrl, item.active])).toEqual([['https://fresh.example', true]])
      expect(h.store.get(readState(h.store).identities[0]!.passwordRef)).toBe('fresh-pw')
      expect(h.commits).toHaveLength(0)
    } finally {
      await h.fiber.dispose()
      await h.dispose()
    }
  })

  it('reports a refused switch and leaves the row and the stored marker untouched', async () => {
    localWire()
    const h = await start()
    try {
      await h.service().identitiesSave({ username: 'dev', password: 'prod-pw' }, signal())
      addOtherIdentity(h.store)
      const before = readState(h.store)
      h.refuse(true)
      expect(await h.service().identitiesSelect({ id: 'other-id' }, signal())).toMatchObject({ ok: false, error: { code: 'doca/select-failed' } })
      expect(h.row.serverUrl).toBe(PROD)
      expect(readState(h.store).activeId).toBe(before.activeId)
      expect(await h.service().identitiesSelect({ id: 'missing' }, signal())).toMatchObject({ ok: false, error: { code: 'doca/identity-not-found' } })
    } finally {
      await h.fiber.dispose()
      await h.dispose()
    }
  })

  it('applies a switch to the config row in one commit', async () => {
    localWire()
    const h = await start()
    try {
      await h.service().identitiesSave({ username: 'dev', password: 'prod-pw' }, signal())
      addOtherIdentity(h.store)
      expect(await h.service().identitiesSelect({ id: 'other-id' }, signal())).toEqual({ ok: true, value: { connected: true } })
      expect(h.commits).toHaveLength(1)
      expect(h.commits[0]).toMatchObject({ serverUrl: OTHER, tokenRef: OTHER_TOKEN })
      expect(readState(h.store).activeId).toBe('other-id')
    } finally {
      await h.fiber.dispose()
      await h.dispose()
    }
  })

  it('keeps a company-service profile on its fixed connection and hands out no website password', async () => {
    localWire()
    // A password saved for this site by a sibling profile sits in the shared store.
    const h = await start({ userId: '11111111-1111-4111-8111-111111111111' })
    try {
      // The legacy row becomes an identity on the first read.
      await h.service().identitiesList(signal())
      const seeded = readState(h.store)
      h.store.set(IDENTITIES_REF, JSON.stringify({
        identities: seeded.identities.map(item => ({ ...item, username: 'dev', passwordRef: webPasswordRef(item.id) })),
        activeId: seeded.activeId,
      }))
      const passwordRef = readState(h.store).identities[0]!.passwordRef
      h.store.set(passwordRef, 'dev-pw')
      expect(await h.service().identitiesSave({ username: 'dev', password: 'pw' }, signal())).toMatchObject({ ok: false, error: { code: 'doca/company-connection' } })
      expect(await h.service().identitiesSelect({ id: 'any' }, signal())).toMatchObject({ ok: false, error: { code: 'doca/company-connection' } })
      // Neither for the connected site nor for the identity named explicitly.
      expect(await h.service().websiteLoginInfo({}, signal())).toMatchObject({ ok: false, error: { code: 'doca/company-connection' } })
      expect(await h.service().websiteLoginInfo({ id: seeded.identities[0]!.id }, signal())).toMatchObject({ ok: false, error: { code: 'doca/company-connection' } })
      expect(h.commits).toHaveLength(0)
    } finally {
      await h.fiber.dispose()
      await h.dispose()
    }
  })

  it('removes an identity with its password and keeps the token the connection runs on', async () => {
    localWire()
    const h = await start()
    try {
      h.store.set(TOKEN, 'token-in-use')
      h.store.set(OTHER_TOKEN, 'other-token')
      await h.service().identitiesSave({ username: 'dev', password: 'prod-pw' }, signal())
      addOtherIdentity(h.store)
      const current = readState(h.store).identities[0]!
      expect((await h.service().identitiesRemove({ id: 'other-id' }, signal())).ok).toBe(true)
      expect(h.store.has(webPasswordRef('other-id'))).toBe(false)
      expect(h.store.has(OTHER_TOKEN)).toBe(false)
      expect(h.store.get(current.passwordRef)).toBe('prod-pw')
      expect(h.store.get(TOKEN)).toBe('token-in-use')
    } finally {
      await h.fiber.dispose()
      await h.dispose()
    }
  })

  it('tells a caller that is not the Harness owner nothing', async () => {
    localWire()
    const h = await start()
    try {
      await h.service().identitiesSave({ username: 'dev', password: 'prod-pw' }, signal())
      const visitor = h.root.extend({ invocation: { peer: { principal: { kind: 'visitor' } } } }).get('doca') as DocaQueriesService
      const calls = [
        () => visitor.identitiesList(signal()),
        () => visitor.identitiesSave({ username: 'x', password: 'y' }, signal()),
        () => visitor.identitiesRemove({ id: 'other-id' }, signal()),
        () => visitor.identitiesSelect({ id: 'other-id' }, signal()),
        () => visitor.websiteLoginInfo({}, signal()),
      ]
      for (const call of calls) await expect(call()).resolves.toMatchObject({ ok: false, error: { code: 'doca/denied' } })
      // The refused save changed nothing.
      expect(readState(h.store).identities.map(item => item.username)).toEqual(['dev'])
    } finally {
      await h.fiber.dispose()
      await h.dispose()
    }
  })
})
