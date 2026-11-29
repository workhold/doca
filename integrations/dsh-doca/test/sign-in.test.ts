import { describe, expect, it, vi } from 'vitest'
import { createSignIn } from '../src/account/connection.js'
import { abortedFailure, withPersonalMcpToken, type SignInFetch } from '../src/account/sign-in.js'
import { matchesCredentialSite } from '../src/config.js'
import { MemoryDocaWire } from '../src/wire/memory-adapter.js'
import type { ConfigEditor } from '../src/dsh-types.js'

const OLD_SITE = 'https://old.example.test'
const SITE = 'https://new.example.test/doca'
const TOKEN = `doca_mcp_v1_${'a'.repeat(64)}`
const SESSION = 'b'.repeat(64)
const OLD_TOKEN = `doca_mcp_v1_${'c'.repeat(64)}`
const SERVICE = { id: '90000000-0000-4000-8000-000000000001', revision: 1 }
const PREVIOUS = { serverUrl: OLD_SITE, tokenRef: 'DOCA_MCP_TOKEN' }
const FORM = { serverUrl: `${SITE}/#/home`, login: 'tester', password: 'test-only-password' }
const ok = <T>(value: T) => ({ ok: true as const, value })

function fakeDoca(status = 200) {
  return vi.fn<SignInFetch>(async (url, init) => {
    expect(url.startsWith(`${SITE}/api/v1/`)).toBe(true)
    expect(init.redirect).toBe('error')
    if (url.endsWith('/auth/login')) return Response.json({ sessionToken: SESSION }, { status })
    const headers = new Headers(init.headers)
    expect(headers.get('authorization')).toBe(`Bearer ${SESSION}`)
    expect(init.body).not.toContain(FORM.password)
    if (url.endsWith('/me/mcp-services')) return Response.json({ service: SERVICE, token: TOKEN }, { status: 201 })
    return Response.json({ ok: true })
  })
}

function fixture({ unsupported = false, firstRun = false, cancel, conflict = false }: {
  unsupported?: boolean; firstRun?: boolean; cancel?: AbortController; conflict?: boolean
} = {}) {
  const fetch = fakeDoca()
  const credentials = new Map([[PREVIOUS.tokenRef, OLD_TOKEN]])
  let profile: Record<string, unknown> = firstRun ? {} : { ...PREVIOUS, confirmation: 'write' }
  const wire = new MemoryDocaWire({ ...(unsupported ? { tools: ['another_tool'] } : {}) })
  const createWire = vi.fn(() => wire)
  const editor = {
    async edit(_entry: unknown, change: (current: Record<string, unknown>) => Record<string, unknown>) {
      if (conflict) profile = { ...profile, serverUrl: 'https://other.example.test' }
      profile = change(profile)
    },
  }
  // Only the config editor is mounted; the sign-in looks up no other optional service.
  function get(name: 'configEditor'): ConfigEditor | undefined
  function get(name: 'sandboxPolicy'): undefined
  function get(name: 'workingDirectory'): undefined
  function get(name: string): ConfigEditor | undefined {
    return name === 'configEditor' ? editor : undefined
  }
  const connect = createSignIn({
    credentials: {
      resolve: async ref => credentials.has(ref) ? { value: credentials.get(ref)!, source: 'test' } : undefined,
      set: async (ref, value) => { credentials.set(ref, value); cancel?.abort() },
      unset: async ref => { credentials.delete(ref) },
    },
    get,
    fiber: { entry: { options: { id: '@smartdoca/dsh-doca' } } },
  }, firstRun ? { serverUrl: '', tokenRef: PREVIOUS.tokenRef } : PREVIOUS, new AbortController().signal, {
    mint: (site, login, password, signal, accept) => withPersonalMcpToken(site, login, password, signal, accept, fetch),
    createWire,
  })
  return { connect, fetch, createWire, wire, credentials, profile: () => profile }
}

function paths(fetch: ReturnType<typeof fakeDoca>) {
  return fetch.mock.calls.map(([url]) => new URL(url).pathname)
}

describe('self-hosted Doca login', () => {
  it('creates a separate service, sends passwords only to sign-in, and logs out the temporary session', async () => {
    const fetch = fakeDoca()
    const accept = vi.fn(async () => ok({ connected: true }))
    const result = await withPersonalMcpToken(SITE, FORM.login, FORM.password, new AbortController().signal, accept, fetch)
    expect(result).toEqual(ok({ connected: true }))
    expect(accept).toHaveBeenCalledWith(TOKEN, expect.any(Function))
    expect(paths(fetch)).toEqual(['/doca/api/v1/auth/login', '/doca/api/v1/me/mcp-services', '/doca/api/v1/auth/logout'])
    const [, login] = fetch.mock.calls[0]!
    expect(new Headers(login.headers).get('origin')).toBe('https://new.example.test')
    expect(new Headers(login.headers).get('x-doca-client')).toBe('mobile')
    expect(JSON.parse(String(login.body))).toEqual({ login: FORM.login, password: FORM.password })
    expect(JSON.stringify(result)).not.toContain(TOKEN)
  })

  it('does not mint a token for a rejected login', async () => {
    const fetch = fakeDoca(401)
    const accept = vi.fn(async () => ok(true))
    await expect(withPersonalMcpToken(SITE, FORM.login, FORM.password, new AbortController().signal, accept, fetch)).resolves.toMatchObject({
      ok: false, error: { code: 'doca/unauthorized' },
    })
    expect(paths(fetch)).toEqual(['/doca/api/v1/auth/login'])
    expect(accept).not.toHaveBeenCalled()
  })

  it.each([true, false])('commits only a verified site and its own token reference (fresh: %s)', async firstRun => {
    const f = fixture({ firstRun })
    await expect(f.connect(FORM, new AbortController().signal)).resolves.toEqual(ok({ connected: true }))
    expect(f.createWire).toHaveBeenCalledWith({ serverUrl: SITE, token: TOKEN })
    const { serverUrl, tokenRef } = f.profile() as { serverUrl: string; tokenRef: string }
    expect(serverUrl).toBe(SITE)
    expect(matchesCredentialSite({ serverUrl: SITE, tokenRef })).toBe(true)
    expect(matchesCredentialSite({ serverUrl: OLD_SITE, tokenRef })).toBe(false)
    expect(f.credentials.get(tokenRef)).toBe(TOKEN)
    expect(f.credentials.get(PREVIOUS.tokenRef)).toBe(OLD_TOKEN)
    expect(JSON.stringify(f.profile())).not.toContain(TOKEN)
    if (!firstRun) expect(f.profile()['confirmation']).toBe('write')
  })

  it('leaves the old profile and token untouched when MCP validation fails', async () => {
    const f = fixture({ unsupported: true })
    await expect(f.connect(FORM, new AbortController().signal)).resolves.toMatchObject({ ok: false, error: { code: 'doca/unsupported' } })
    expect(f.profile()).toMatchObject(PREVIOUS)
    expect([...f.credentials.values()]).toEqual([OLD_TOKEN])
    expect(paths(f.fetch)).toContain(`/doca/api/v1/me/mcp-services/${SERVICE.id}/revoke`)
  })

  it('clears only the staged credential when cancelled before committing', async () => {
    const cancel = new AbortController()
    const f = fixture({ cancel })
    await expect(f.connect(FORM, cancel.signal)).resolves.toMatchObject({ ok: false, error: { code: 'doca/cancelled' } })
    expect(f.profile()).toMatchObject(PREVIOUS)
    expect([...f.credentials.values()]).toEqual([OLD_TOKEN])
    expect(paths(f.fetch)).toContain(`/doca/api/v1/me/mcp-services/${SERVICE.id}/revoke`)
  })

  it('does not overwrite a conflicting profile edit', async () => {
    const f = fixture({ conflict: true })
    await expect(f.connect(FORM, new AbortController().signal)).resolves.toMatchObject({ ok: false, error: { code: 'doca/conflict' } })
    expect(f.profile()).toMatchObject({ serverUrl: 'https://other.example.test', tokenRef: PREVIOUS.tokenRef })
    expect([...f.credentials.values()]).toEqual([OLD_TOKEN])
  })

  it.each(['', 'http://new.example.test', 'https://a:b@new.example.test', `${SITE}?token=example`, 'https://new.example.test\\foo'])('rejects an invalid site before any network request: %s', async serverUrl => {
    const f = fixture()
    await expect(f.connect({ ...FORM, serverUrl }, new AbortController().signal)).resolves.toMatchObject({ ok: false })
    expect(f.fetch).not.toHaveBeenCalled()
    expect(f.profile()).toMatchObject(PREVIOUS)
  })
})

describe('a sign-in that ends because its deadline ran out', () => {
  it('is reported as a site that did not answer, not as a cancellation by the user', async () => {
    const expired = AbortSignal.timeout(5)
    await new Promise(done => setTimeout(done, 20))
    expect(abortedFailure(expired)).toMatchObject({ ok: false, error: { code: 'doca/unreachable' } })
    expect(abortedFailure(AbortSignal.abort())).toMatchObject({ ok: false, error: { code: 'doca/cancelled' } })
  })
})
