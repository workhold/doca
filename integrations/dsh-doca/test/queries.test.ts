import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { buildManifest } from '../src/queries/manifest.js'
import DocaQueriesService, { type DocaQueriesBackend } from '../src/queries/service.js'
import { SessionLedger } from '../src/ledger/ledger.js'

describe('hand-written typert manifest', () => {
  const manifest = buildManifest()

  it('owns the package identity and the host face', () => {
    expect(manifest.package).toBe('@smartdoca/dsh-doca')
    expect(manifest.face).toBe('host')
  })

  it('declares the workbench endpoints under the doca namespace', () => {
    expect(manifest.invocations.map((invocation) => invocation.method)).toEqual([
      'status', 'refresh', 'search', 'document', 'canvasImage', 'ledger', 'signIn',
      'identitiesList', 'identitiesSave', 'identitiesRemove', 'identitiesSelect', 'websiteLoginInfo',
    ])
    for (const invocation of manifest.invocations) {
      expect(invocation.id, invocation.id).toBe(`@smartdoca/dsh-doca#doca/${invocation.method}`)
      expect(invocation.service).toBe('doca')
      expect(invocation.namespace).toBe('doca')
      expect(invocation.invocation).toEqual({ kind: 'direct' })
    }
  })

  it('marks cancellation on every method and uses strict codecs', () => {
    for (const invocation of manifest.invocations) {
      expect(invocation.cancellation).toEqual({ parameter: 'signal' })
      expect(invocation.result.mode).toBe('strict')
      expect(typeof (invocation.result as { typeSymbol: string }).typeSymbol).toBe('string')
      expect(typeof (invocation.result as { create: unknown }).create).toBe('function')
    }
    for (const invocation of manifest.invocations) {
      for (const parameter of invocation.parameters) {
        expect(parameter.source).toBe('json')
        expect(parameter.codec.mode).toBe('strict')
      }
    }
  })

  it('validates its zod factories by building them', () => {
    for (const invocation of manifest.invocations) {
      const result = invocation.result as { create: () => { safeParse(value: unknown): { success: boolean } } }
      const schema = result.create()
      expect(schema.safeParse({ ok: true, value: {} }).success).toBe(true)
      expect(schema.safeParse({ ok: false, error: { code: 'x', message: 'y' } }).success).toBe(true)
      expect(schema.safeParse({ nonsense: true }).success).toBe(false)
    }
    for (const invocation of manifest.invocations) {
      for (const parameter of invocation.parameters) {
        const codec = parameter.codec as { create: () => { safeParse(value: unknown): { success: boolean } } }
        expect(codec.create()).toBeDefined()
      }
    }
  })

  it('requires a service address and rejects extra credential fields on login', () => {
    const signIn = manifest.schemas.find(row => row.name === 'SignIn')!.create()
    const login = { login: 'fixture-user', password: 'fixture-password' }
    expect(signIn.safeParse(login).success).toBe(false)
    expect(signIn.safeParse({ ...login, serverUrl: 'https://docs.example.test' }).success).toBe(true)
    expect(signIn.safeParse({ ...login, serverUrl: 'https://docs.example.test', token: 'fixture-token' }).success).toBe(false)
  })

  it('reflects one service model entry for the doca key', () => {
    expect(manifest.model.services).toHaveLength(1)
    expect(manifest.model.services[0]?.key).toBe('doca')
    expect(manifest.model.services[0]?.members).toHaveLength(12)
  })
})

it('limits connection changes and session activity to the Harness owner', async () => {
  const root = new Context()
  const state = { state: 'unconfigured', serverUrl: '', openInBrowserTab: true } as const
  const ledger = new SessionLedger()
  const signIn = vi.fn<DocaQueriesBackend['signIn']>().mockResolvedValue({ ok: true, value: { connected: true } })
  const refresh = vi.fn<DocaQueriesBackend['refresh']>().mockResolvedValue(state)
  const backend: DocaQueriesBackend = { status: async () => state, refresh, ledger, signIn, reading: () => undefined }
  const fiber = root.plugin(DocaQueriesService, backend)
  try {
    await fiber
    const args = { serverUrl: 'https://docs.example.test', login: 'fixture-user', password: 'fixture-password' }
    const signal = new AbortController().signal
    const service = (ctx: Context) => ctx.get('doca') as DocaQueriesService
    const visitor = root.extend({ invocation: { peer: { principal: { kind: 'visitor' } } } })
    const owner = root.extend({ invocation: { peer: { principal: { kind: 'owner' } } } })
    for (const ctx of [root, visitor]) {
      await expect(service(ctx).signIn(args, signal)).resolves.toMatchObject({ ok: false, error: { code: 'doca/denied' } })
      await expect(service(ctx).refresh(signal)).resolves.toMatchObject({ ok: false, error: { code: 'doca/denied' } })
      expect(service(ctx).ledger({ sessionId: 'session-a' }, signal)).toMatchObject({ ok: false, error: { code: 'doca/denied' } })
    }
    expect(signIn).not.toHaveBeenCalled()
    expect(refresh).not.toHaveBeenCalled()
    await expect(service(owner).signIn(args, signal)).resolves.toEqual({ ok: true, value: { connected: true } })
    expect(signIn).toHaveBeenCalledExactlyOnceWith(args, signal)

    ledger.recordIntent('session-a', { tool: 'document_read', input: { resourceId: 'doc-a' } }, 'call-a')
    ledger.recordOutcome('session-a', 'call-a', { status: 'failed', detail: 'fixture upstream error body' })
    ledger.recordIntent('session-b', { tool: 'document_read', input: { resourceId: 'doc-b' } }, 'call-b')
    const activity = service(owner).ledger({ sessionId: 'session-a' }, signal)
    expect(activity).toMatchObject({ ok: true, value: [{ callId: 'call-a', resourceId: 'doc-a', status: 'failed' }] })
    expect(JSON.stringify(activity)).not.toContain('fixture upstream error body')
  } finally {
    await fiber.dispose()
  }
})
