import { describe, expect, it } from 'vitest'
import { ContextPool, ContextOpenError, isContextUnavailable, MAX_LIVE_CONTEXTS } from '../src/contexts/contexts.js'
import { MemoryDocaWire } from '../src/wire/memory-adapter.js'
import { ok } from '../src/wire/result.js'
import type { WireCall, WireResult } from '../src/wire/types.js'

const CONTEXT_UNAVAILABLE = { kind: 'not-found', message: 'MCP context is unavailable; open a new context on this server' } as const

function contextWire(opts: { openError?: WireResult<never>; failContextIds?: Set<string> } = {}) {
  const closeCalls: string[] = []
  let next = 0
  const wire = new MemoryDocaWire({
    onCall: (call: WireCall) => {
      if (call.tool === 'doca_tools') {
        if (opts.openError !== undefined) return opts.openError
        return ok({ contextId: `ctx-${++next}`, taskId: 't' })
      }
      if (call.tool === 'doca_context_close') {
        closeCalls.push(String(call.input['contextId']))
        return ok({})
      }
      if (call.tool === 'document_read' && opts.failContextIds?.has(String(call.contextId))) {
        return { ok: false, error: { ...CONTEXT_UNAVAILABLE } }
      }
      return ok({ value: call.tool })
    },
  })
  return { wire, closeCalls, idFor: (n: number) => `ctx-${n}` }
}

describe('ContextPool', () => {
  it('opens a context through doca_tools with an English purpose', async () => {
    const { wire } = contextWire()
    const pool = new ContextPool(wire)
    const handle = await pool.run('s1', async () => ok(1))
    expect(handle.ok).toBe(true)
    const open = wire.calls.find((call) => call.tool === 'doca_tools')
    expect(open?.input['purpose']).toBe('DeepSeek Harness plugin: reading and file transfer')
  })

  it('reuses the context across runs', async () => {
    const { wire } = contextWire()
    const pool = new ContextPool(wire)
    await pool.run('s1', async (contextId) => ok(contextId))
    await pool.run('s1', async (contextId) => ok(contextId))
    const opens = wire.calls.filter((call) => call.tool === 'doca_tools')
    expect(opens).toHaveLength(1)
    const first = wire.calls.find((call) => call.tool === 'document_read')
    const second = wire.calls.filter((call) => call.tool === 'document_read')[1]
    expect(first?.contextId).toBe(second?.contextId)
  })

  it('reopens when past the expiry margin', async () => {
    let now = 1_000_000
    const { wire } = contextWire()
    const pool = new ContextPool(wire, { now: () => now })
    await pool.run('s1', async () => ok(1))
    now += 14 * 60 * 1000 // inside the 2-minute margin: still reused
    await pool.run('s1', async () => ok(1))
    now += 3 * 60 * 1000 // past expiry: reopen
    await pool.run('s1', async () => ok(1))
    expect(wire.calls.filter((call) => call.tool === 'doca_tools')).toHaveLength(2)
  })

  it('serializes operations per scope', async () => {
    const { wire } = contextWire()
    const pool = new ContextPool(wire)
    const order: string[] = []
    const slow = async (contextId: string): Promise<WireResult<string>> => {
      await new Promise((resolve) => setTimeout(resolve, 10))
      order.push(contextId)
      return ok(contextId)
    }
    await Promise.all([pool.run('s1', slow), pool.run('s1', slow)])
    expect(order).toHaveLength(2)
    expect(order[0]).toBe(order[1]) // same serialized context
  })

  it('retries once on Doca context-unavailable, with a fresh context', async () => {
    const badContexts = new Set(['ctx-1'])
    const { wire, closeCalls } = contextWire({ failContextIds: badContexts })
    const pool = new ContextPool(wire)
    const result = await pool.run('s1', async (contextId) => {
      if (badContexts.has(contextId)) return { ok: false, error: { ...CONTEXT_UNAVAILABLE } }
      return ok(`worked on ${contextId}`)
    })
    expect(result).toEqual({ ok: true, value: 'worked on ctx-2' })
    expect(closeCalls).toEqual([]) // the lost context is dropped, not closed
    expect(wire.calls.filter((call) => call.tool === 'doca_tools')).toHaveLength(2)
  })

  it('propagates a second consecutive context failure', async () => {
    const { wire } = contextWire()
    const pool = new ContextPool(wire)
    let attempts = 0
    const result = await pool.run('s1', async () => {
      attempts++
      return { ok: false, error: { ...CONTEXT_UNAVAILABLE } }
    })
    expect(result.ok).toBe(false)
    expect(attempts).toBe(2)
  })

  it('propagates unauthorized opens as ContextOpenError', async () => {
    const { wire } = contextWire({ openError: { ok: false, error: { kind: 'unauthorized', message: 'bad token' } } })
    const pool = new ContextPool(wire)
    await expect(pool.run('s1', async () => ok(1))).rejects.toBeInstanceOf(ContextOpenError)
    // next run may try again (token may have been rotated)
    await expect(pool.run('s1', async () => ok(1))).rejects.toBeInstanceOf(ContextOpenError)
  })

  it('evicts the least recently used context beyond the live cap', async () => {
    const { wire, closeCalls } = contextWire()
    let now = 1_000_000
    const pool = new ContextPool(wire, { now: () => now })
    for (let i = 0; i < MAX_LIVE_CONTEXTS; i++) {
      await pool.run(`scope-${i}`, async () => ok(i))
    }
    expect(pool.liveCount()).toBe(MAX_LIVE_CONTEXTS)
    now += 60_000
    await pool.run('scope-0', async () => ok('x')) // refresh scope-0 (now the most recent)
    now += 60_000
    await pool.run('scope-new', async () => ok('y')) // pushes count over: scope-1 (oldest) evicted
    expect(closeCalls).toHaveLength(1)
    expect(closeCalls[0]).toBe('ctx-2') // scope-1 was opened second
    expect(pool.liveCount()).toBe(MAX_LIVE_CONTEXTS)
  })

  it('release closes the context; dispose closes everything', async () => {
    const { wire, closeCalls } = contextWire()
    const pool = new ContextPool(wire)
    await pool.run('s1', async () => ok(1))
    await pool.run('s2', async () => ok(2))
    await pool.release('s1')
    expect(closeCalls).toEqual(['ctx-1'])
    await pool.dispose()
    expect(closeCalls).toEqual(['ctx-1', 'ctx-2'])
  })

  it('closes an expired context before reopening it', async () => {
    let now = 1_000_000
    const { wire, closeCalls } = contextWire()
    const pool = new ContextPool(wire, { now: () => now })
    await pool.run('s1', async () => ok(1))
    now += 15 * 60 * 1000
    await pool.run('s1', async () => ok(1))
    expect(closeCalls).toEqual(['ctx-1'])
    expect(wire.calls.filter((call) => call.tool === 'doca_tools')).toHaveLength(2)
  })

  it('a request cancelled while queued never reaches the wire', async () => {
    const { wire } = contextWire()
    const pool = new ContextPool(wire)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const first = pool.run('s1', async () => { await gate; return ok(1) })
    const controller = new AbortController()
    const queued = pool.run('s1', async (contextId) => ok(contextId), controller.signal)
    controller.abort()
    release()
    expect(await first).toEqual({ ok: true, value: 1 })
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' })
    expect(wire.calls.filter((call) => call.tool === 'document_read')).toHaveLength(0)
  })

  it('dispose is terminal: later runs fail without touching the wire', async () => {
    const { wire, closeCalls } = contextWire()
    const pool = new ContextPool(wire)
    await pool.run('s1', async () => ok(1))
    await pool.dispose()
    await expect(pool.run('s1', async () => ok(1))).rejects.toMatchObject({ name: 'ContextOpenError', cause2: { kind: 'aborted' } })
    expect(wire.calls.filter((call) => call.tool === 'doca_tools')).toHaveLength(1)
    expect(closeCalls).toEqual(['ctx-1'])
  })

  it('dispose lets running work finish before closing its context', async () => {
    const { wire, closeCalls } = contextWire()
    const pool = new ContextPool(wire)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let began!: () => void
    const started = new Promise<void>(resolve => { began = resolve })
    const running = pool.run('s1', async () => { began(); await gate; return ok('done') })
    await started
    const disposed = pool.dispose()
    release()
    expect(await running).toEqual({ ok: true, value: 'done' })
    await disposed
    expect(closeCalls).toEqual(['ctx-1'])
  })

  it('logs context lifecycle events without touching the wire', async () => {
    const lines: string[] = []
    let now = 1_000_000
    const { wire } = contextWire()
    const pool = new ContextPool(wire, { now: () => now, log: line => lines.push(line) })
    await pool.run('s1', async () => ok(1))
    now += 15 * 60 * 1000
    await pool.run('s1', async () => ok(1))
    expect(lines).toEqual([
      'doca: opened an execution context for scope s1',
      'doca: closing the expired execution context (ctx-1)',
      'doca: reopened an execution context for scope s1',
    ])
  })

  it('classifies Doca context unavailability precisely', () => {
    expect(isContextUnavailable({ ...CONTEXT_UNAVAILABLE })).toBe(true)
    expect(isContextUnavailable({ kind: 'not-found', message: 'document not found' })).toBe(false)
    expect(isContextUnavailable({ kind: 'conflict', message: 'MCP context is unavailable' })).toBe(false)
  })
})
