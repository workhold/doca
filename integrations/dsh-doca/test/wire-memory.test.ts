import { describe, expect, it } from 'vitest'
import { MemoryDocaWire, MOCK_META_TOOLS } from '../src/wire/memory-adapter.ts'
import { mapHttpStatus, type DocaWireError } from '../src/wire/types.ts'
import { ok, err } from '../src/wire/result.ts'

describe('MemoryDocaWire', () => {
  it('defaults to the six meta tools and a mock version', async () => {
    const wire = new MemoryDocaWire()
    const init = await wire.initialize()
    expect(init).toEqual({ ok: true, value: { serverVersion: '0.2.45-mock' } })
    const tools = await wire.listTools()
    expect(tools).toEqual({ ok: true, value: MOCK_META_TOOLS })
    expect(MOCK_META_TOOLS).toHaveLength(6)
  })

  it('records calls with generated request ids', async () => {
    const wire = new MemoryDocaWire({ onCall: () => ok({ done: true }) })
    await wire.call({ tool: 'document_read', input: { resourceId: 'd1' }, contextId: 'ctx1' })
    await wire.call({ tool: 'knowledge_search', input: { query: 'q' } })
    expect(wire.calls).toHaveLength(2)
    expect(wire.calls[0]!.contextId).toBe('ctx1')
    expect(wire.calls[0]!.requestId).toBeDefined()
    expect(wire.calls[1]!.requestId).not.toBe(wire.calls[0]!.requestId)
    expect(wire.closed).toBe(false)
    wire.close()
    expect(wire.closed).toBe(true)
  })

  it('replays scripted errors for initialize and listTools', async () => {
    const wire = new MemoryDocaWire({
      initializeError: { kind: 'unauthorized', message: 'bad token' },
      listToolsError: { kind: 'busy', message: 'slow down' },
    })
    expect(await wire.initialize()).toEqual({ ok: false, error: { kind: 'unauthorized', message: 'bad token' } })
    expect(await wire.listTools()).toEqual({ ok: false, error: { kind: 'busy', message: 'slow down' } })
  })

  it('routes calls through the scripted handler', async () => {
    const wire = new MemoryDocaWire({
      onCall: (call) => (call.tool === 'document_read' ? ok({ resource: { id: 'd1' } }) : err({ kind: 'not-found', message: 'nope' })),
    })
    expect(await wire.call({ tool: 'document_read', input: {} })).toEqual({ ok: true, value: { resource: { id: 'd1' } } })
    expect(await wire.call({ tool: 'file_read', input: {} })).toEqual({ ok: false, error: { kind: 'not-found', message: 'nope' } })
  })
})

describe('mapHttpStatus', () => {
  const cases: Array<[number, DocaWireError['kind']]> = [
    [401, 'unauthorized'],
    [403, 'forbidden'],
    [404, 'not-found'],
    [409, 'conflict'],
    [413, 'too-large'],
    [429, 'busy'],
    [400, 'rejected'],
    [422, 'rejected'],
    [500, 'server'],
    [503, 'server'],
  ]
  for (const [status, kind] of cases) {
    it(`${status} → ${kind}`, () => {
      expect(mapHttpStatus(status).kind).toBe(kind)
    })
  }
})
