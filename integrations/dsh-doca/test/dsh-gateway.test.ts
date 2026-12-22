import type { Context } from '@deepseek-ai/cordis'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import Registry from '@deepseek-ai/dsh-typert-registry'
import { expect, it, vi } from 'vitest'
import * as doca from '../src/index.js'
import type { DshContext } from '../src/dsh-types.js'
import { hostContext, pluginEntry } from './fixtures/host-context.js'

// #283: the parent plugin and its tools can load while the nested doca service
// fails. Dispatch through the same registry and gateway as the DSH client.
it('routes the owner’s status, identity list and sign-in to the active Doca service', async () => {
  const entry = { options: { id: doca.name, config: {} } }
  const register = () => () => {}
  const host = await hostContext({
    remoteAccess: { decide: () => ({ kind: 'deny' }) },
    credentials: { resolve: async () => undefined },
    configEditor: { configuration: () => [{ entry, inherited: {}, override: {} }] },
    tools: { register }, skills: { register }, fs: {}, mcpManager: { register },
  })
  const { root } = host
  const registry = await root.plugin(Registry)
  const gateway = await root.plugin(Gateway, {})
  const plugin = root.plugin(pluginEntry({
    ...doca,
    apply: (ctx: Context, config: Parameters<typeof doca.apply>[1]) => {
      // The DSH loader supplies the profile entry before applying the plugin.
      Object.assign(ctx.fiber, { entry })
      return doca.apply(ctx as unknown as DshContext, config)
    },
  }), {})
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 401 }))
  try {
    await plugin
    const peer: PeerScope = {
      id: 'test-owner' as PeerScope['id'], ctx: root, principal: { kind: 'owner' },
      signal: new AbortController().signal, interactions: 'answer', async dispose() {},
    }
    const service = root.get('typertGateway') as Gateway
    const invoke = (method: string, args = {}) => service.invoke({ namespace: 'doca', method, args, peer })
    await expect(invoke('status')).resolves.toMatchObject({ ok: true, value: { state: 'unconfigured' } })
    await expect(invoke('identitiesList')).resolves.toEqual({ ok: true, value: { identities: [] } })
    const args = { serverUrl: 'https://doca.example.test', login: 'test', password: 'invalid' }
    await expect(invoke('signIn', { args })).resolves.toMatchObject({ ok: false, error: { code: 'doca/unauthorized' } })
    expect(fetch).toHaveBeenCalledExactlyOnceWith(`${args.serverUrl}/api/v1/auth/login`, expect.objectContaining({ method: 'POST' }))
  } finally {
    fetch.mockRestore()
    await plugin.dispose()
    await gateway.dispose()
    await registry.dispose()
    await host.dispose()
  }
})
