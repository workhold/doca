import { afterEach, describe, expect, it, vi } from 'vitest'
import * as docaModule from '../src/index.js'
import { apply, parseDocaCall } from '../src/index.js'
import { siteCredentialPrefix } from '../src/config.js'
import type { DocaQueriesBackend } from '../src/queries/service.js'
import { HttpDocaWire } from '../src/wire/http-adapter.js'
import { DOCA_SKILL } from '../src/skill/skill.js'
import { CHUNK_BYTES, TRANSFER_ERROR_CODES } from '../src/transfer/transfer.js'
import { ok } from '../src/wire/result.js'
import type { DocaPluginConfig } from '../src/config.js'
import type { transferToolDefinitions } from '../src/transfer/tools.js'
import type { ConfigEditor, DshContext, DshLogger, PreToolDecision, SandboxPolicy, ToolExecution, ToolExecutionResult, ToolRunContext } from '../src/dsh-types.js'
import type { WireCall } from '../src/wire/types.js'
import { fakeDshFs, FAKE_HOME } from './fixtures/fake-dsh-fs.js'
import { hostContext, pluginEntry } from './fixtures/host-context.js'

const SITE = 'https://doca.example.com'

interface FakeOptions {
  mcpThrows?: boolean
  /** The mcp-manager's refusal text; the default names a taken server. */
  mcpError?: string
  token?: string
  withFs?: boolean
  withoutWorkspace?: boolean
  toolCallTimeoutMs?: number
  downloadDir?: string
  sandboxMode?: 'read-only' | 'workspace-write' | 'danger-full-access'
}

type Listeners = { 'tools/pre-execute': Array<(exec: ToolExecution, next: () => Promise<PreToolDecision>) => Promise<PreToolDecision>>; 'tools/result': Array<(exec: ToolExecution, result: ToolExecutionResult) => void>; 'credentials/reference-updated': Array<(ref: string) => void> }

/** A DSH-like context: the filesystem fake resolves anything (containment is the plugin's job). */
function fakeContext(opts: FakeOptions = {}) {
  const mcp: unknown[] = []
  const tools: Array<{ name: string; timeoutMs?: number; execute(args: unknown, exec: unknown): Promise<unknown> }> = []
  const skills: unknown[] = []
  const lines: Array<{ level: string; message: string }> = []
  const listeners: Listeners = { 'tools/pre-execute': [], 'tools/result': [], 'credentials/reference-updated': [] }
  let token: string | undefined = opts.token
  const resolved: string[] = []
  const { fs: fakeFs, disk } = fakeDshFs({ files: { ['/sessions/s1/notes.md']: 'local bytes' } })
  const logger: DshLogger = {
    info: (message: string, ...params: unknown[]) => { lines.push({ level: 'info', message: params.length === 0 ? message : String(params[0]) }) },
    warn: (message: string, ...params: unknown[]) => { lines.push({ level: 'warn', message: params.length === 0 ? message : String(params[0]) }) },
    error: (message: string, ...params: unknown[]) => { lines.push({ level: 'error', message: params.length === 0 ? message : String(params[0]) }) },
    debug: () => {},
  }
  let backends: DocaQueriesBackend[] = []
  // Optional services are read through ctx.get in the host; none is injected.
  function get(name: 'configEditor'): ConfigEditor | undefined
  function get(name: 'sandboxPolicy'): { resolve(request?: { session?: unknown }): SandboxPolicy } | undefined
  function get(name: 'workingDirectory'): { ensure(agent: unknown, signal?: AbortSignal): Promise<string> } | undefined
  function get(name: string): unknown {
    if (name === 'sandboxPolicy') return { resolve: () => ({ mode: opts.sandboxMode ?? 'workspace-write', workspaceRoot: '/sessions/s1' }) }
    if (name === 'workingDirectory') {
      return opts.withoutWorkspace === true ? undefined : {
        // Like the host: the directory lookup observes the call's signal.
        ensure: async (_agent: unknown, signal?: AbortSignal): Promise<string> => {
          signal?.throwIfAborted()
          return '/sessions/s1'
        },
      }
    }
    return undefined
  }
  const ctx: DshContext = {
    on(event: 'tools/pre-execute' | 'tools/result' | 'credentials/reference-updated', listener: never) {
      listeners[event].push(listener as never)
    },
    plugin(_plugin: unknown, options?: unknown) {
      backends.push(options as DocaQueriesBackend)
      return undefined
    },
    mcpManager: {
      register(name, entry) {
        if (opts.mcpThrows === true) throw new Error(opts.mcpError ?? `mcp-manager: server "${name}" is already configured or registered`)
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
        tools.push(definition as typeof tools[number])
        return () => {}
      },
    },
    credentials: {
      resolve: async (ref: string) => {
        resolved.push(ref)
        return token === undefined ? undefined : { value: token, source: 'test' }
      },
      set: async () => {},
      unset: async () => {},
    },
    logger,
    get,
    fs: opts.withFs === false
      ? undefined
      : {
          ...fakeFs,
          async resolve(path, options) {
            return await fakeFs.resolve(path, options)
          },
        },
  }
  return {
    ctx, mcp, tools, skills, lines, listeners, resolved, disk, backends,
    setToken: (value: string | undefined) => { token = value },
    backend: () => backends[0]!,
  }
}

/** Mock the real wire's network face; each wire built by apply() is captured. */
function mockWire(script: { initialize?: () => ReturnType<HttpDocaWire['initialize']>; listTools?: () => ReturnType<HttpDocaWire['listTools']> } = {}) {
  const wires: HttpDocaWire[] = []
  let nextContext = 0
  vi.spyOn(HttpDocaWire.prototype, 'initialize').mockImplementation(function (this: HttpDocaWire) {
    if (!wires.includes(this)) wires.push(this)
    return (script.initialize ?? (async () => ok({ serverVersion: '0.2.46' })))()
  })
  vi.spyOn(HttpDocaWire.prototype, 'listTools').mockImplementation(() => (script.listTools ?? (async () => ok(['doca_tools', 'doca_call'])))())
  vi.spyOn(HttpDocaWire.prototype, 'call').mockImplementation(async (request: WireCall) => {
    if (request.tool === 'doca_tools') return ok({ contextId: `ctx-${++nextContext}` })
    if (request.tool === 'doca_context_close') return ok({})
    if (request.tool === 'file_upload_begin') return ok({ uploadId: 'up-1', offset: 0, maxChunkBytes: CHUNK_BYTES })
    if (request.tool === 'file_upload_chunk') {
      const received = request.input['offset'] as number
      const bytes = Buffer.from(String(request.input['base64']), 'base64').byteLength
      return ok({ uploadId: request.input['uploadId'], offset: received + bytes })
    }
    if (request.tool === 'file_upload_complete') return ok({ id: 'file-1', name: request.input['name'] })
    if (request.tool === 'file_content') {
      const bytes = new TextEncoder().encode('from doca')
      const offset = (request.input['offset'] as number) ?? 0
      return ok({
        fileId: request.input['fileId'], name: 'notes.md', mime: 'text/markdown', size: bytes.byteLength, version: 1,
        sha256: (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex'),
        offset, base64: Buffer.from(bytes).toString('base64'),
        chunkSha256: (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex'),
        nextOffset: null,
      })
    }
    return ok({})
  })
  return wires
}

const exec = (signal = new AbortController().signal, agent: unknown = { id: 's1', session: { id: 's1' } }) => ({ signal, agent, callId: 'c1' })

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('apply wiring', () => {
  it('registers the MCP server with a credential-template header', async () => {
    const { ctx, mcp } = fakeContext()
    const dispose = apply(ctx, { serverUrl: SITE, tokenRef: 'DOCA_MCP_TOKEN' })
    expect(mcp).toHaveLength(1)
    expect(mcp[0]).toMatchObject({
      name: 'doca',
      entry: {
        transport: 'streamable-http',
        url: `${SITE}/api/v1/mcp`,
        headers: { Authorization: 'Bearer ${credential:DOCA_MCP_TOKEN}' },
      },
    })
    await dispose()
  })

  it('records a taken MCP server name on the state and logs it instead of swallowing it', async () => {
    mockWire()
    const { ctx, lines, backend } = fakeContext({ mcpThrows: true, token: 'fixture-token' })
    const dispose = apply(ctx, { serverUrl: SITE })
    try {
      await expect(backend().status()).resolves.toMatchObject({ state: 'ready', reason: 'doca/mcp-name-taken' })
      expect(lines.some(line => line.level === 'warn' && line.message.includes('doca/mcp-name-taken'))).toBe(true)
    } finally {
      await dispose()
    }
  })

  it('records any other registration refusal under the generic reason, logged and still connected', async () => {
    mockWire()
    const { ctx, lines, backend } = fakeContext({ mcpThrows: true, mcpError: 'mcp-manager: transport unavailable', token: 'fixture-token' })
    const dispose = apply(ctx, { serverUrl: SITE })
    try {
      await expect(backend().status()).resolves.toMatchObject({ state: 'ready', reason: 'doca/mcp-register-failed' })
      expect(lines.some(line => line.level === 'warn' && line.message.includes('doca/mcp-register-failed') && line.message.includes('transport unavailable'))).toBe(true)
    } finally {
      await dispose()
    }
  })

  it('registers the bundled skill', () => {
    const { ctx, skills } = fakeContext()
    apply(ctx, {})
    expect(skills).toHaveLength(1)
    expect(skills[0]).toMatchObject({ name: 'doca', source: 'runtime' })
    expect(DOCA_SKILL.content).toContain('doca_put_files')
    expect(DOCA_SKILL.content).toContain('doca_get_file')
  })

  it('registers the transfer tools before any connection, without a token, and fails them as not configured', async () => {
    mockWire()
    const { ctx, tools, backend } = fakeContext()
    const dispose = apply(ctx, { serverUrl: SITE })
    try {
      expect(tools.map(tool => tool.name)).toEqual(['doca_put_files', 'doca_get_file'])
      await expect(backend().status()).resolves.toMatchObject({ state: 'unconfigured' })
      await expect(tools[1]!.execute({ fileId: 'f-1' }, exec())).rejects.toMatchObject({ code: TRANSFER_ERROR_CODES.notConfigured })
    } finally {
      await dispose()
    }
  })

  it('registers no transfer tools without a filesystem service', () => {
    mockWire()
    const { ctx, tools } = fakeContext({ withFs: false })
    apply(ctx, { serverUrl: SITE })
    expect(tools).toHaveLength(0)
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
    mockWire()
    const plugin = vi.spyOn(ctx, 'plugin')
    const dispose = apply(ctx, { serverUrl: 'https://old.example.test', tokenRef: 'DOCA_MCP_TOKEN' })
    try {
      const backend = plugin.mock.calls[0]![1] as DocaQueriesBackend
      await expect(backend.status()).resolves.toMatchObject({ state: 'ready', serverUrl: 'https://old.example.test' })
      expect(resolve).toHaveBeenCalledTimes(1)
      expect(resolve).toHaveBeenCalledWith('DOCA_MCP_TOKEN')
      expect(set).not.toHaveBeenCalled()
      expect(unset).not.toHaveBeenCalled()
    } finally {
      await dispose()
    }
  })

  it('never resolves or registers a managed credential for a different site', async () => {
    mockWire()
    const { ctx, mcp, resolved, backend } = fakeContext({ token: 'fixture-token' })
    const tokenRef = `${siteCredentialPrefix('https://old.example.test')}${'a'.repeat(16)}`
    const dispose = apply(ctx, { serverUrl: 'https://new.example.test', tokenRef })
    try {
      await expect(backend().status()).resolves.toMatchObject({ state: 'failed', reason: 'doca/site-mismatch' })
      expect(resolved).toEqual([])
      expect(mcp).toHaveLength(0)
    } finally {
      await dispose()
    }
  })
})

describe('connection recovery', () => {
  it('status() re-probes after a failed startup and recovers once Doca accepts the token', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    let attempts = 0
    const wires = mockWire({ initialize: async () => (attempts++ === 0 ? { ok: false, error: { kind: 'unauthorized', message: 'Invalid MCP token' } } : ok({ serverVersion: '0.2.46' })) })
    const { ctx, resolved, backend } = fakeContext({ token: 'fixture-token' })
    const dispose = apply(ctx, { serverUrl: SITE })
    try {
      const backendRef = backend()
      await expect(backendRef.status()).resolves.toMatchObject({ state: 'failed', reason: 'doca/mcp-denied' })
      expect(resolved).toHaveLength(1)
      // Inside the throttle window the memoized state is returned without a probe.
      await expect(backendRef.status()).resolves.toMatchObject({ state: 'failed' })
      expect(resolved).toHaveLength(1)
      vi.setSystemTime(Date.now() + 2_500)
      await expect(backendRef.status()).resolves.toMatchObject({ state: 'ready', serverVersion: '0.2.46' })
      expect(resolved).toHaveLength(2)
      expect(wires).toHaveLength(1) // same token: the generation is reused
    } finally {
      await dispose()
    }
  })

  it('never runs two probes at once', async () => {
    mockWire()
    const { ctx, backend } = fakeContext({ token: 'fixture-token' })
    const initialize = vi.mocked(HttpDocaWire.prototype.initialize)
    const dispose = apply(ctx, { serverUrl: SITE })
    try {
      const backendRef = backend()
      await Promise.all([backendRef.status(), backendRef.status(), backendRef.refresh()])
      expect(initialize).toHaveBeenCalledTimes(1)
    } finally {
      await dispose()
    }
  })

  it('rebuilds the connection with the rotated credential after a credential update and retires the old wire', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const wires = mockWire()
    const { ctx, setToken, listeners, backend, lines } = fakeContext({ token: 'first-token' })
    const dispose = apply(ctx, { serverUrl: SITE })
    try {
      const backendRef = backend()
      await expect(backendRef.status()).resolves.toMatchObject({ state: 'ready' })
      expect((wires[0] as unknown as { options: { token: string } }).options.token).toBe('first-token')
      const readingBefore = backendRef.reading()
      expect(readingBefore).toBeDefined()

      setToken('rotated-token')
      for (const listener of listeners['credentials/reference-updated']) listener('DOCA_MCP_TOKEN')
      vi.setSystemTime(Date.now() + 2_500)
      await backendRef.refresh()

      expect(wires).toHaveLength(2)
      expect((wires[1] as unknown as { options: { token: string } }).options.token).toBe('rotated-token')
      expect((wires[0] as unknown as { lifetime: AbortController }).lifetime.signal.aborted).toBe(true)
      expect(backendRef.reading()).not.toBe(readingBefore)
      expect(lines.some(line => line.message.includes('credential changed'))).toBe(true)
      // A reference that is not ours does not trigger a probe.
      const initialize = vi.mocked(HttpDocaWire.prototype.initialize)
      const before = initialize.mock.calls.length
      vi.setSystemTime(Date.now() + 2_500)
      for (const listener of listeners['credentials/reference-updated']) listener('SOMETHING_ELSE')
      await new Promise(resolve => setTimeout(resolve, 10))
      expect(initialize.mock.calls.length).toBe(before)
    } finally {
      await dispose()
    }
  })

  it('rebuilds the connection when Doca rejects the credential mid-session', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const wires = mockWire()
    const { ctx, backend, lines } = fakeContext({ token: 'fixture-token' })
    const dispose = apply(ctx, { serverUrl: SITE })
    try {
      const backendRef = backend()
      await expect(backendRef.status()).resolves.toMatchObject({ state: 'ready' })
      ;(wires[0] as unknown as { options: { onUnauthorized?: () => void } }).options.onUnauthorized?.()
      vi.setSystemTime(Date.now() + 2_500)
      await backendRef.refresh()
      expect(wires).toHaveLength(2)
      expect(lines.some(line => line.message.includes('rejected the credential'))).toBe(true)
    } finally {
      await dispose()
    }
  })

  it('logs probe outcomes without secrets and marks an unreachable site', async () => {
    mockWire({ initialize: async () => ({ ok: false, error: { kind: 'network', cause: new Error('fetch failed') } }) })
    const { ctx, lines, backend } = fakeContext({ token: 'fixture-token' })
    const dispose = apply(ctx, { serverUrl: SITE })
    try {
      await expect(backend().status()).resolves.toMatchObject({ state: 'failed', reason: 'doca/unreachable' })
      const warned = lines.filter(line => line.level === 'warn').map(line => line.message).join('\n')
      expect(warned).toContain('connection probe')
      expect(warned).not.toContain('fixture-token')
      expect(lines.every(line => !line.message.includes('fixture-token'))).toBe(true)
    } finally {
      await dispose()
    }
  })
})

describe('transfer tool wiring', () => {
  it('honours the configured toolCallTimeoutMs with a floor that still allows a 20 MiB transfer', () => {
    mockWire()
    const low = fakeContext({ toolCallTimeoutMs: 5_000 })
    apply(low.ctx, { serverUrl: SITE, toolCallTimeoutMs: 5_000 })
    expect(low.tools.map(tool => tool.timeoutMs)).toEqual([300_000, 300_000])
    const high = fakeContext()
    apply(high.ctx, { serverUrl: SITE, toolCallTimeoutMs: 1_800_000 })
    expect(high.tools.map(tool => tool.timeoutMs)).toEqual([1_800_000, 1_800_000])
  })

  it('uploads only workspace files: the credential store, /etc/hosts and parent escapes are rejected without a read', async () => {
    mockWire()
    const { ctx, tools, backend, disk } = fakeContext({ token: 'fixture-token' })
    const dispose = apply(ctx, { serverUrl: SITE })
    try {
      await expect(backend().status()).resolves.toMatchObject({ state: 'ready' })
      disk.files.set(`${FAKE_HOME}/.dsh/.credentials.yaml`, new TextEncoder().encode('secret'))
      disk.files.set('/etc/hosts', new TextEncoder().encode('127.0.0.1'))
      disk.files.set('/sessions/outside.txt', new TextEncoder().encode('x'))
      const result = await tools[0]!.execute({ paths: ['~/.dsh/.credentials.yaml', '/etc/hosts', '../outside.txt', 'notes.md'] }, exec()) as { saved: unknown[]; failed: Array<{ path: string; code?: string }> }
      expect(result.saved).toEqual([{ fileId: 'file-1', name: 'notes.md', size: 11 }])
      expect(result.failed.map(failure => failure.code)).toEqual([
        TRANSFER_ERROR_CODES.pathOutsideWorkspace,
        TRANSFER_ERROR_CODES.pathOutsideWorkspace,
        TRANSFER_ERROR_CODES.pathOutsideWorkspace,
      ])
      expect(disk.reads).toEqual(['/sessions/s1/notes.md'])
    } finally {
      await dispose()
    }
  })

  it('downloads create-only into the download directory under the session sandbox policy', async () => {
    mockWire()
    const { ctx, tools, backend, disk } = fakeContext({ token: 'fixture-token', downloadDir: './doca-downloads' })
    const dispose = apply(ctx, { serverUrl: SITE, downloadDir: './doca-downloads' })
    try {
      await expect(backend().status()).resolves.toMatchObject({ state: 'ready' })
      const result = await tools[1]!.execute({ fileId: 'f-1' }, exec()) as { kind: string; path: string }
      expect(result).toEqual({ kind: 'text', path: 'doca-downloads/notes.md', name: 'notes.md', size: 9, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) })
      expect(disk.writes).toHaveLength(1)
      expect(disk.writes[0]?.expected).toEqual({ kind: 'createIfAbsent' })
      expect(disk.writes[0]?.policy).toEqual({ mode: 'workspace-write', workspaceRoot: '/sessions/s1' })
      expect(disk.writes[0]?.signal).toBeInstanceOf(AbortSignal)
      // A second download of the same file never overwrites it.
      await expect(tools[1]!.execute({ fileId: 'f-1' }, exec())).rejects.toMatchObject({ code: TRANSFER_ERROR_CODES.fileExists })
      expect(disk.writes).toHaveLength(2)
      expect(new TextDecoder().decode(disk.files.get('/sessions/s1/doca-downloads/notes.md'))).toBe('from doca')
    } finally {
      await dispose()
    }
  })

  it('fails a transfer without a session workspace as unavailable, not as an outside path', async () => {
    mockWire()
    const { ctx, tools, backend } = fakeContext({ token: 'fixture-token' })
    const dispose = apply(ctx, { serverUrl: SITE })
    try {
      await expect(backend().status()).resolves.toMatchObject({ state: 'ready' })
      await expect(tools[0]!.execute({ paths: ['notes.md'] }, { signal: new AbortController().signal, callId: 'c1' })).rejects.toMatchObject({ code: TRANSFER_ERROR_CODES.workspaceUnavailable })
    } finally {
      await dispose()
    }
  })

  it('fails a transfer the same way when the profile mounts no working-directory service at all', async () => {
    mockWire()
    const { ctx, tools, backend, disk } = fakeContext({ token: 'fixture-token', withoutWorkspace: true })
    const dispose = apply(ctx, { serverUrl: SITE })
    try {
      await expect(backend().status()).resolves.toMatchObject({ state: 'ready' })
      for (const tool of tools) {
        const attempt = tool.execute(tool.name === 'doca_put_files' ? { paths: ['notes.md'] } : { fileId: 'f-1' }, exec())
        await expect(attempt, tool.name).rejects.toMatchObject({ code: TRANSFER_ERROR_CODES.workspaceUnavailable })
      }
      expect(disk.reads).toEqual([])
      expect(disk.writes).toEqual([])
    } finally {
      await dispose()
    }
  })

  it('reports an aborted workspace lookup by its reason: the caller’s cancel is cancelled, the tool’s deadline is a timeout', async () => {
    mockWire()
    const { ctx, tools, backend, disk } = fakeContext({ token: 'fixture-token' })
    const dispose = apply(ctx, { serverUrl: SITE })
    try {
      await expect(backend().status()).resolves.toMatchObject({ state: 'ready' })
      const run = (signal: AbortSignal, agent: unknown = { id: 's1', session: { id: 's1' } }) => ({ signal, agent, callId: 'c1' })
      await expect(tools[0]!.execute({ paths: ['notes.md'] }, run(AbortSignal.abort(new DOMException('aborted', 'AbortError'))))).rejects.toMatchObject({ code: TRANSFER_ERROR_CODES.cancelled, name: 'AbortError' })
      await expect(tools[0]!.execute({ paths: ['notes.md'] }, run(AbortSignal.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))))).rejects.toMatchObject({ code: TRANSFER_ERROR_CODES.timedOut, name: 'DocaToolError' })
      expect(disk.reads).toEqual([])
    } finally {
      await dispose()
    }
  })

  it('ships transfer tools with a render projection', () => {
    mockWire()
    const { ctx, tools } = fakeContext()
    apply(ctx, {})
    expect(tools.map(tool => tool.name)).toEqual(['doca_put_files', 'doca_get_file'])
    for (const tool of tools) {
      const output = (tool as ReturnType<typeof transferToolDefinitions>[number]).output
      expect(output.render({}, { saved: [], failed: [] })[0]?.type).toBe('text')
    }
  })
})

describe('pipeline riders', () => {
  it('asks before a reply and records only its document, without the discussion text', async () => {
    const { ctx, listeners, backend } = fakeContext()
    const dispose = apply(ctx, {})
    try {
      const input = { resourceId: 'doc', rootId: 'root', text: 'private reply', threadStamp: 'private stamp' }
      const execution = { name: 'mcp__doca__doca_call', arguments: { tool: 'comment_reply', input }, callId: 'c1', agent: { id: 's1' } }
      const decision = await listeners['tools/pre-execute'][0]!(execution, async () => ({ kind: 'allow' }))
      expect(decision).toMatchObject({ kind: 'ask', displayReason: { zh: expect.stringContaining('回复') } })
      listeners['tools/result'][0]!(execution, { isError: false, value: { structuredContent: { result: { resourceId: 'doc', commentId: 'reply' } } } })
      const entries = backend().ledger.entries('s1')
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ tool: 'comment_reply', status: 'succeeded', target: 'document', class: 'create', resourceId: 'doc' })
      expect(JSON.stringify(entries)).not.toContain('private')
    } finally {
      await dispose()
    }
  })

  it('parses both transfer tools and the MCP meta-tool call', () => {
    expect(parseDocaCall({ callId: 'c1', name: 'doca_get_file', arguments: { fileId: 'f1', path: 'a.md' } }, 'doca')).toEqual({ tool: 'doca_get_file', input: { fileId: 'f1', path: 'a.md' } })
    expect(parseDocaCall({ callId: 'c1', name: 'doca_put_files', arguments: { paths: ['a'] } }, 'doca')).toEqual({ tool: 'doca_put_files', input: { paths: ['a'] } })
    expect(parseDocaCall({ callId: 'c1', name: 'mcp__doca__doca_call', arguments: { tool: 'document_read', input: { resourceId: 'd' }, userId: 'u' } }, 'doca')).toEqual({ tool: 'document_read', input: { resourceId: 'd' }, userId: 'u' })
    expect(parseDocaCall({ callId: 'c1', name: 'write', arguments: {} }, 'doca')).toBeUndefined()
  })

  it('asks before a download in the default mode and records it in the ledger', async () => {
    mockWire()
    const { ctx, listeners, backend } = fakeContext({ token: 'fixture-token' })
    const dispose = apply(ctx, { serverUrl: SITE })
    try {
      const decision = await listeners['tools/pre-execute'][0]!({ name: 'doca_get_file', arguments: { fileId: 'f1', path: 'notes.md' }, callId: 'c1', agent: { id: 's1' } }, async () => ({ kind: 'allow' }))
      expect(decision).toMatchObject({ kind: 'ask', displayReason: { en: 'Doca wants to save a file from Doca into the workspace: notes.md' } })
      listeners['tools/result'][0]!({ name: 'doca_get_file', arguments: { fileId: 'f1' }, callId: 'c1', agent: { id: 's1' } }, { isError: false, value: { kind: 'text', path: 'notes.md', name: 'notes.md' } })
      const entries = backend().ledger.entries('s1')
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ tool: 'doca_get_file', status: 'succeeded', target: 'file', class: 'create', title: 'notes.md' })
    } finally {
      await dispose()
    }
  })
})

describe('apply through a real Cordis Context (the DSH loader path)', () => {
  /** The plugin module namespace as the loader hands it to `registry.plugin`. */
  const entry = pluginEntry({ name: docaModule.name, inject: docaModule.inject, Config: docaModule.Config, apply: docaModule.apply })
  const config: Partial<DocaPluginConfig> = { serverUrl: SITE, tokenRef: 'DOCA_MCP_TOKEN', downloadDir: './doca-downloads' }
  const agent = { id: 's1', session: { id: 's1' } }
  const runContext = (): ToolRunContext => ({ signal: new AbortController().signal, agent, callId: 'c1' })

  /** Host services, each provided by a sibling entry exactly as the base bundle mounts them. */
  async function host(opts: { workingDirectory?: boolean } = {}) {
    const { fs, disk } = fakeDshFs({ files: { ['/sessions/s1/notes.md']: 'local bytes' } })
    const ensure = vi.fn(async (_agent: unknown, _signal?: AbortSignal): Promise<string> => '/sessions/s1')
    const tools: Array<{ name: string; execute(args: unknown, exec: ToolRunContext): Promise<unknown> }> = []
    const host = await hostContext({
      credentials: {
        resolve: async () => ({ value: 'fixture-token', source: 'test' }),
        set: async () => {},
        unset: async () => {},
      },
      tools: {
        register(definition: (typeof tools)[number]) {
          tools.push(definition)
          return () => { tools.splice(tools.indexOf(definition), 1) }
        },
      },
      skills: { register: () => () => {} },
      fs,
      mcpManager: { register: () => () => {}, list: () => [] },
      typert: { register: () => () => {} },
      sandboxPolicy: { resolve: () => ({ mode: 'workspace-write', workspaceRoot: '/sessions/s1' }) },
      ...(opts.workingDirectory === false ? {} : { workingDirectory: { ensure } }),
    })
    const fiber = host.root.plugin(entry, config)
    await fiber
    return { ...host, disk, ensure, tools, fiber }
  }

  it('transfers through sibling-provided services: the workspace service is read with ctx.get, so the inject rule never throws', async () => {
    const wires = mockWire()
    const { root, disk, ensure, tools, fiber, dispose } = await host()
    try {
      expect(tools.map(tool => tool.name)).toEqual(['doca_put_files', 'doca_get_file'])
      const exec = runContext()
      const uploaded = await tools[0]!.execute({ paths: ['~/.dsh/.credentials.yaml', 'notes.md'] }, exec) as { saved: unknown[]; failed: Array<{ path: string; code?: string }> }
      expect(uploaded.saved).toEqual([{ fileId: 'file-1', name: 'notes.md', size: 11 }])
      expect(uploaded.failed.map(failure => failure.code)).toEqual([TRANSFER_ERROR_CODES.pathOutsideWorkspace])
      // The workspace is bound to the executing agent under the call's own signal.
      expect(ensure).toHaveBeenCalledTimes(1)
      expect(ensure.mock.calls[0]?.[0]).toBe(agent)
      expect(ensure.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal)
      expect(disk.reads).toEqual(['/sessions/s1/notes.md'])
      const download = await tools[1]!.execute({ fileId: 'f-1' }, runContext()) as { kind: string; path: string }
      expect(download).toMatchObject({ kind: 'text', path: 'doca-downloads/notes.md' })
      expect(disk.writes[0]?.expected).toEqual({ kind: 'createIfAbsent' })
      expect(disk.writes[0]?.policy).toEqual({ mode: 'workspace-write', workspaceRoot: '/sessions/s1' })
    } finally {
      await fiber.dispose()
      await dispose()
    }
    // Unloading ran the entry's own disposer: nothing it registered survives
    // it, the Doca execution context was closed and the client shut.
    expect(tools).toHaveLength(0)
    expect(vi.mocked(HttpDocaWire.prototype.call).mock.calls.some(([request]) => request.tool === 'doca_context_close')).toBe(true)
    expect((wires[0] as unknown as { lifetime: AbortController }).lifetime.signal.aborted).toBe(true)
    // The host logger saw no error from the whole load → transfer → unload path.
    const logged = root.logger.buffer.map((message: { type: string; args: unknown[] }) => `${message.type}: ${message.args.map(String).join(' ')}`)
    expect(logged.filter(line => line.startsWith('error'))).toEqual([])
    expect(logged.some(line => line.includes('doca: connected to doca.example.com'))).toBe(true)
  })

  it('reports an absent workspace service as an unavailable workspace instead of failing on the inject rule', async () => {
    mockWire()
    const { tools, fiber, dispose } = await host({ workingDirectory: false })
    try {
      await expect(tools[0]!.execute({ paths: ['notes.md'] }, runContext())).rejects.toMatchObject({ code: TRANSFER_ERROR_CODES.workspaceUnavailable })
    } finally {
      await fiber.dispose()
      await dispose()
    }
  })
})
