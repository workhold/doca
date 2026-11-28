import { describe, expect, it, vi } from 'vitest'
import { apply } from '../src/index.js'
import { siteCredentialPrefix } from '../src/config.js'
import type { DocaQueriesBackend } from '../src/queries/service.js'
import { HttpDocaWire } from '../src/wire/http-adapter.js'
import { DOCA_SKILL } from '../src/skill/skill.js'
import { transferToolDefinitions } from '../src/transfer/tools.js'
import type { DshContext } from '../src/dsh-types.js'

function fakeContext(opts: {
  mcpThrows?: boolean
  withFs?: boolean
  token?: string
} = {}) {
  const mcp: unknown[] = []
  const tools: unknown[] = []
  const skills: unknown[] = []
  const ctx: DshContext = {
    on() {},
    plugin() {},
    mcpManager: {
      register(name, entry) {
        if (opts.mcpThrows === true) throw new Error('taken')
        mcp.push({ name, entry })
        return () => { mcp.length = 0 }
      },
      list: () => [],
    },
    skills: {
      register(skill) {
        skills.push(skill)
        return () => { skills.length = 0 }
      },
    },
    tools: {
      register(definition) {
        tools.push(definition)
        return () => {}
      },
    },
    credentials: opts.token === undefined
      ? undefined
      : { resolve: async () => ({ value: opts.token!, source: 'test' }), set: async () => {}, unset: async () => {} },
    fs: opts.withFs === true
      ? {
          resolve: async (path) => ({ key: path }),
          stat: async () => undefined,
          readBytes: async () => new Uint8Array(),
          writeText: async () => {},
        }
      : undefined,
  }
  return { ctx, mcp, tools, skills }
}

describe('apply wiring', () => {
  it('registers the MCP server with a credential-template header', async () => {
    const { ctx, mcp } = fakeContext()
    const dispose = apply(ctx, { serverUrl: 'https://doca.example.com', tokenRef: 'DOCA_MCP_TOKEN' })
    expect(mcp).toHaveLength(1)
    expect(mcp[0]).toMatchObject({
      name: 'doca',
      entry: {
        transport: 'streamable-http',
        url: 'https://doca.example.com/api/v1/mcp',
        headers: { Authorization: 'Bearer ${credential:DOCA_MCP_TOKEN}' },
      },
    })
    await dispose()
  })

  it('survives a taken MCP server name', async () => {
    const { ctx } = fakeContext({ mcpThrows: true })
    const dispose = apply(ctx, { serverUrl: 'https://doca.example.com' })
    await dispose()
  })

  it('registers the bundled skill', async () => {
    const { ctx, skills } = fakeContext()
    apply(ctx, {})
    expect(skills).toHaveLength(1)
    expect(skills[0]).toMatchObject({ name: 'doca', source: 'runtime' })
    expect(DOCA_SKILL.content).toContain('doca_put_files')
    expect(DOCA_SKILL.content).toContain('doca_get_file')
  })

  it('registers transfer tools only when fs, tools, and a token are present', async () => {
    const missing = fakeContext()
    apply(missing.ctx, { serverUrl: 'https://doca.example.com' })
    expect(missing.tools).toHaveLength(0)
  })

  it('skips MCP registration when the site is unconfigured', () => {
    const { ctx, mcp } = fakeContext()
    apply(ctx, { serverUrl: '' })
    expect(mcp).toHaveLength(0)
  })

  it('reopens a dev.5 address and credential reference without writing either', async () => {
    const { ctx } = fakeContext({ token: 'fixture-token' })
    const resolve = vi.spyOn(ctx.credentials!, 'resolve')
    const set = vi.spyOn(ctx.credentials!, 'set')
    const unset = vi.spyOn(ctx.credentials!, 'unset')
    const initialize = vi.spyOn(HttpDocaWire.prototype, 'initialize').mockResolvedValue({ ok: true, value: { serverVersion: 'fixture' } })
    const list = vi.spyOn(HttpDocaWire.prototype, 'listTools').mockResolvedValue({ ok: true, value: ['doca_tools', 'doca_call'] })
    const plugin = vi.spyOn(ctx, 'plugin')
    const dispose = apply(ctx, { serverUrl: 'https://old.example.test', tokenRef: 'DOCA_MCP_TOKEN' })
    try {
      const backend = plugin.mock.calls[0]![1] as DocaQueriesBackend
      await expect(backend.status()).resolves.toMatchObject({ state: 'ready', serverUrl: 'https://old.example.test' })
      expect(resolve).toHaveBeenCalledExactlyOnceWith('DOCA_MCP_TOKEN')
      expect(set).not.toHaveBeenCalled()
      expect(unset).not.toHaveBeenCalled()
    } finally {
      await dispose()
      initialize.mockRestore()
      list.mockRestore()
    }
  })

  it('never resolves or registers a managed credential for a different site', async () => {
    const { ctx, mcp } = fakeContext({ token: 'fixture-token' })
    const resolve = vi.spyOn(ctx.credentials!, 'resolve')
    const plugin = vi.spyOn(ctx, 'plugin')
    const tokenRef = `${siteCredentialPrefix('https://old.example.test')}${'a'.repeat(16)}`
    const dispose = apply(ctx, { serverUrl: 'https://new.example.test', tokenRef })
    try {
      const backend = plugin.mock.calls[0]![1] as DocaQueriesBackend
      await expect(backend.status()).resolves.toMatchObject({ state: 'failed', reason: 'doca/site-mismatch' })
      expect(resolve).not.toHaveBeenCalled()
      expect(mcp).toHaveLength(0)
    } finally {
      await dispose()
    }
  })

  it('ships transfer tools with a render projection', () => {
    const defs = transferToolDefinitions({
      wire: { initialize: async () => ({ ok: true, value: { serverVersion: '' } }), listTools: async () => ({ ok: true, value: [] }), call: async () => ({ ok: true, value: {} }), close() {} },
      pool: {} as never,
      fs: { resolve: async (path) => ({ path }), stat: async () => undefined, readBytes: async () => new Uint8Array(), writeText: async () => {} },
    })
    expect(defs.map((d) => d.name)).toEqual(['doca_put_files', 'doca_get_file'])
    for (const def of defs) {
      expect(typeof def.output.render).toBe('function')
      expect(def.output.render({}, { saved: [], failed: [] })[0]?.type).toBe('text')
    }
  })
})
