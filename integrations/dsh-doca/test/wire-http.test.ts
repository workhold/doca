import { createServer, type Server } from 'node:http'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SdkError, SdkErrorCode, SdkHttpError } from '@modelcontextprotocol/client'
import { classifyTransportError, HttpDocaWire } from '../src/wire/http-adapter.js'
import { ContextPool } from '../src/contexts/contexts.js'
import { putFiles } from '../src/transfer/transfer.js'
import pkg from '../package.json' with { type: 'json' }

/** Doca's HTTP error body: `{message, requestId}` (apps/server/src/app/create-app.ts). */
const DOCA_401_BODY = JSON.stringify({ message: 'Invalid MCP token', requestId: 'req-12' })
/** Doca's HTTP-level rate limit body: an encoded system error with no status text in it. */
const DOCA_429_BODY = JSON.stringify({ type: 'system_error', code: 'mcp_limit' })

/** The transport's own error for a non-OK response (streamable-http `_send`). */
function httpError(status: number, text: string): SdkHttpError {
  return new SdkHttpError(SdkErrorCode.ClientHttpNotImplemented, `Error POSTing to endpoint: ${text}`, { status, statusText: 'Error', text })
}

describe('classifyTransportError', () => {
  it('an aborted caller signal is aborted, whatever the SDK wrapped it as', () => {
    const controller = new AbortController()
    controller.abort()
    // Mid-request cancellation rejects as SdkError(REQUEST_TIMEOUT, String(reason)).
    const wrapped = new SdkError(SdkErrorCode.RequestTimeout, 'AbortError: This operation was aborted')
    expect(classifyTransportError(wrapped, controller.signal)).toEqual({ kind: 'aborted' })
    expect(classifyTransportError(new DOMException('This operation was aborted', 'AbortError'), controller.signal)).toEqual({ kind: 'aborted' })
  })

  it('a request timeout without a cancelled caller is a network failure, not protocol', () => {
    const timeout = new SdkError(SdkErrorCode.RequestTimeout, 'Request timed out', { timeout: 60_000 })
    expect(classifyTransportError(timeout).kind).toBe('network')
    expect(classifyTransportError(timeout).kind).not.toBe('protocol')
  })

  it('connection failures are network failures', () => {
    for (const code of [SdkErrorCode.NotConnected, SdkErrorCode.ConnectionClosed, SdkErrorCode.SendFailed, SdkErrorCode.EraNegotiationFailed]) {
      expect(classifyTransportError(new SdkError(code, 'fetch failed')).kind, code).toBe('network')
    }
  })

  it('maps an SDK HTTP error through its status and carries the response body message', () => {
    expect(classifyTransportError(httpError(401, DOCA_401_BODY))).toEqual({ kind: 'unauthorized', message: 'Invalid MCP token' })
    expect(classifyTransportError(httpError(429, DOCA_429_BODY))).toEqual({ kind: 'busy', message: 'mcp_limit' })
    expect(classifyTransportError(httpError(500, 'boom'))).toEqual({ kind: 'server', message: 'boom' })
    expect(classifyTransportError(httpError(503, '<html>unavailable</html>'))).toEqual({ kind: 'server', message: '<html>unavailable</html>' })
    expect(classifyTransportError(httpError(403, '{"message":"denied"}'))).toEqual({ kind: 'forbidden', message: 'denied' })
    expect(classifyTransportError(httpError(409, '{"message":"context gone"}'))).toEqual({ kind: 'conflict', message: 'context gone' })
  })

  it('a 401 after token rotation on a Doca body is unauthorized, not protocol', () => {
    const error = httpError(401, DOCA_401_BODY)
    expect(classifyTransportError(error)).toEqual({ kind: 'unauthorized', message: 'Invalid MCP token' })
  })

  it('long response bodies are excerpted', () => {
    const error = httpError(500, 'x'.repeat(2_000))
    const classified = classifyTransportError(error)
    expect(classified.kind === 'server' && classified.message.length).toBeLessThan(400)
  })

  it('other SDK codes are protocol failures with the SDK message', () => {
    expect(classifyTransportError(new SdkError(SdkErrorCode.InvalidResult, 'Invalid result for tools/call'))).toEqual({
      kind: 'protocol',
      message: 'Invalid result for tools/call',
    })
  })

  it('keeps the message patterns only as a last resort and no longer misreads a requestId', () => {
    expect(classifyTransportError(new Error('Version negotiation failed: the server requires authorization (HTTP 401)'))).toEqual({
      kind: 'unauthorized',
      message: 'Version negotiation failed: the server requires authorization (HTTP 401)',
    })
    expect(classifyTransportError(new Error('Error POSTing to endpoint: {"requestId":"req-401"}')).kind).toBe('network')
    expect(classifyTransportError(new TypeError('fetch failed'))).toEqual({ kind: 'network', cause: expect.any(TypeError) })
  })
})

describe('HttpDocaWire cancellation', () => {
  it('reports a caller cancel as aborted and a refused connection as network', async () => {
    // Port 1 on loopback refuses at once: a deterministic "Doca is unreachable".
    const wire = new HttpDocaWire({ serverUrl: 'http://127.0.0.1:1', token: 'doca_mcp_v1_' + 'a'.repeat(64) })
    const controller = new AbortController()
    controller.abort()
    expect(await wire.initialize(controller.signal)).toEqual({ ok: false, error: { kind: 'aborted' } })
    const refused = await wire.initialize()
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.kind).toBe('network')
    wire.close()
  })

  it('notifies the connection owner when Doca rejects the credential', async () => {
    const onUnauthorized = vi.fn()
    const wire = new HttpDocaWire({ serverUrl: 'https://doca.example.test', token: 't', onUnauthorized })
    // A connected client answering with Doca's tool-level `{error, status}` envelope.
    const client = {
      callTool: async () => ({ isError: true, content: [{ type: 'text', text: JSON.stringify({ error: 'MCP token was rotated', status: 401 }) }] }),
    }
    vi.spyOn(wire as unknown as { ensureClient: () => Promise<unknown> }, 'ensureClient').mockResolvedValue(client)
    const result = await wire.call({ tool: 'document_read', input: {}, contextId: 'ctx' })
    expect(result).toEqual({ ok: false, error: { kind: 'unauthorized', message: 'MCP token was rotated' } })
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
  })

  it('a cancelled queued pool request never reaches the wire', async () => {
    const wire = new HttpDocaWire({ serverUrl: 'https://doca.example.test', token: 't' })
    const call = vi.spyOn(wire, 'call')
    const pool = new ContextPool(wire)
    const controller = new AbortController()
    controller.abort()
    await expect(pool.run('ui', async () => ({ ok: true, value: 1 }), controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(call).not.toHaveBeenCalled()
    wire.close()
  })

  it('a wire failure surfaces as a transfer code, not as a generic rejection', async () => {
    const wire = new HttpDocaWire({ serverUrl: 'https://doca.example.test', token: 't' })
    vi.spyOn(wire, 'call').mockResolvedValue({ ok: false, error: { kind: 'network', cause: new TypeError('fetch failed') } })
    const pool = new ContextPool(wire)
    const result = await putFiles({
      wire,
      pool,
      fs: { resolve: async (path) => ({ path }), stat: async () => ({ size: 1 }), readBytes: async () => new Uint8Array(1), writeText: async () => {} },
      scope: 'transfer:shared',
    }, { paths: ['a.txt'] })
    expect(result.failed[0]).toMatchObject({ code: 'DOCA_UNREACHABLE' })
    wire.close()
  })
})

describe('HttpDocaWire against a local HTTP server (real SDK transport)', () => {
  let server: Server
  let base = ''
  let status = 401
  let body = DOCA_401_BODY
  let clientInfo: unknown
  beforeAll(async () => {
    server = createServer((request, response) => {
      let data = ''
      request.on('data', chunk => { data += chunk })
      request.on('end', () => {
        if (data) {
          const rpc = JSON.parse(data)
          if (rpc.method === 'initialize') clientInfo = rpc.params.clientInfo
        }
        response.setHeader('content-type', 'application/json')
        response.statusCode = status
        response.end(body)
      })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no address')
    base = `http://127.0.0.1:${address.port}`
  })
  afterAll(async () => { await new Promise(resolve => server.close(resolve)) })

  it('identifies the installed plugin release in the MCP handshake', async () => {
    // A server that rejects discovery makes the SDK send initialize.
    status = 400
    body = '{}'
    const wire = new HttpDocaWire({ serverUrl: base, token: 'fixture' })
    try {
      await wire.initialize()
      expect(clientInfo).toMatchObject({ name: pkg.name, version: pkg.version })
    } finally {
      wire.close()
    }
  })

  it('a 401 with a Doca body is unauthorized carrying the body message', async () => {
    status = 401
    body = DOCA_401_BODY
    const onUnauthorized = vi.fn()
    const wire = new HttpDocaWire({ serverUrl: base, token: 'doca_mcp_v1_' + '0'.repeat(64), onUnauthorized })
    expect(await wire.initialize()).toEqual({ ok: false, error: { kind: 'unauthorized', message: 'Invalid MCP token' } })
    expect(await wire.call({ tool: 'doca_tools', input: {} })).toEqual({ ok: false, error: { kind: 'unauthorized', message: 'Invalid MCP token' } })
    expect(onUnauthorized).toHaveBeenCalled()
    wire.close()
  })

  it('a 429 whose body carries no status text is busy', async () => {
    status = 429
    body = DOCA_429_BODY
    const wire = new HttpDocaWire({ serverUrl: base, token: 't' })
    expect(await wire.call({ tool: 'doca_call', input: { tool: 'document_read' }, contextId: 'ctx', requestId: 'r' })).toEqual({ ok: false, error: { kind: 'busy', message: 'mcp_limit' } })
    wire.close()
  })

  it('a 503 is a server failure with the body', async () => {
    status = 503
    body = 'upstream unavailable'
    const wire = new HttpDocaWire({ serverUrl: base, token: 't' })
    expect(await wire.listTools()).toEqual({ ok: false, error: { kind: 'server', message: 'upstream unavailable' } })
    wire.close()
  })
})
