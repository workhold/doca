import { randomUUID } from 'node:crypto'
import type { DocaWire, DocaWireError, WireResult } from '../wire/types.js'

/** Doca: "Contexts expire after 15 idle minutes" (docs/mcp.md). */
const IDLE_LIFETIME_MS = 15 * 60 * 1000
/** Reopen proactively this long before the idle expiry. */
const EXPIRY_MARGIN_MS = 2 * 60 * 1000
/** Doca allows 16 per service; the plugin keeps well below that. */
export const MAX_LIVE_CONTEXTS = 8

export interface ContextHandle {
  contextId: string
  /** Idle-based estimate (Doca may not return an explicit expiry). */
  expiresAt: number
}

/** External connection snapshot for UI status; set by the plugin assembly. */
export type PoolState =
  | { kind: 'unconfigured' }
  | { kind: 'ready'; serverVersion?: string }
  | { kind: 'failed'; reason: string }

export interface ContextPoolOptions {
  maxLive?: number
  now?: () => number
}

interface ScopeState {
  contextId?: string
  lastUsedAt: number
  expiresAt: number
  chain: Promise<unknown>
}

/** Doca's stable rejection for expired/unknown/foreign contexts (mcp-runtime.ts `get()`). */
export function isContextUnavailable(error: DocaWireError): boolean {
  return error.kind === 'not-found' && error.message.startsWith('MCP context is unavailable')
}

/**
 * One execution context per scope (a DSH session), reused until near expiry,
 * reopened exactly once when Doca reports it unavailable, closed on release.
 * All operations for one scope run sequentially — Doca requires it.
 */
export class ContextPool {
  private readonly scopes = new Map<string, ScopeState>()
  private readonly maxLive: number
  private readonly now: () => number
  private snapshot: PoolState = { kind: 'unconfigured' }

  constructor(
    private readonly wire: DocaWire,
    opts: ContextPoolOptions = {},
  ) {
    this.maxLive = opts.maxLive ?? MAX_LIVE_CONTEXTS
    this.now = opts.now ?? Date.now
  }

  /** Last known connection snapshot (no probing). */
  state(): PoolState {
    return this.snapshot
  }

  setSnapshot(state: PoolState): void {
    this.snapshot = state
  }

  /**
   * Serialized entry point for anything that needs a context.
   * `retryOnUnavailable` (default true) reopens once and retries when Doca
   * reports the context gone; multi-step operations like uploads pass false
   * because a mid-stream retry would corrupt the offset contract.
   */
  run<T>(
    scope: string,
    op: (contextId: string) => Promise<WireResult<T>>,
    signal?: AbortSignal,
    opts: { retryOnUnavailable?: boolean } = {},
  ): Promise<WireResult<T>> {
    const retry = opts.retryOnUnavailable ?? true
    return this.enqueue(scope, async () => {
      const first = await this.doAcquire(scope, signal)
      const result = await op(first.contextId)
      if (!retry || result.ok || !isContextUnavailable(result.error)) return result
      // One reopen-and-retry; op must mint a fresh requestId per invocation.
      this.invalidate(scope)
      const second = await this.doAcquire(scope, signal)
      return await op(second.contextId)
    })
  }

  /** Drop a scope's context without closing it (Doca already considers it gone). */
  invalidate(scope: string): void {
    const state = this.scopes.get(scope)
    if (state !== undefined) state.contextId = undefined
  }

  /** Best-effort close; errors are swallowed so release never blocks unload. */
  async release(scope: string, signal?: AbortSignal): Promise<void> {
    const state = this.scopes.get(scope)
    const contextId = state?.contextId
    if (state !== undefined) state.contextId = undefined
    if (contextId === undefined) return
    try {
      await this.wire.call({ tool: 'doca_context_close', input: { contextId } }, signal)
    } catch {
      // Doca may already have expired it; nothing to recover.
    }
  }

  async dispose(signal?: AbortSignal): Promise<void> {
    await Promise.all([...this.scopes.keys()].map(scope => this.release(scope, signal)))
  }

  liveCount(): number {
    let count = 0
    for (const state of this.scopes.values()) {
      if (state.contextId !== undefined) count++
    }
    return count
  }

  private enqueue<T>(scope: string, fn: () => Promise<T>): Promise<T> {
    const state = this.scopes.get(scope) ?? { lastUsedAt: 0, expiresAt: 0, chain: Promise.resolve() }
    const next = state.chain.then(fn, fn)
    state.chain = next.catch(() => {})
    this.scopes.set(scope, state)
    return next
  }

  private async doAcquire(scope: string, signal?: AbortSignal): Promise<ContextHandle> {
    const state = this.scopes.get(scope) ?? { lastUsedAt: 0, expiresAt: 0, chain: Promise.resolve() }
    this.scopes.set(scope, state)
    const now = this.now()
    if (
      state.contextId !== undefined &&
      state.expiresAt - now > EXPIRY_MARGIN_MS
    ) {
      state.lastUsedAt = now
      return { contextId: state.contextId, expiresAt: state.expiresAt }
    }
    if (state.contextId === undefined && this.liveCount() >= this.maxLive) {
      await this.evictOne(scope)
    }
    const opened = await this.wire.call(
      { tool: 'doca_tools', input: { purpose: 'DSH 界面阅读' } },
      signal,
    )
    if (!opened.ok) {
      // A rejected token clears the reuse slot; the caller sees the error.
      if (opened.error.kind === 'unauthorized') state.contextId = undefined
      throw new ContextOpenError(opened.error)
    }
    const value = opened.value as Record<string, unknown>
    const contextId = typeof value['contextId'] === 'string' ? value['contextId'] : undefined
    if (contextId === undefined) {
      throw new ContextOpenError({ kind: 'protocol', message: 'doca_tools returned no contextId' })
    }
    state.contextId = contextId
    state.lastUsedAt = now
    state.expiresAt = expiresAtFrom(value) ?? now + IDLE_LIFETIME_MS
    return { contextId, expiresAt: state.expiresAt }
  }

  /** Close the least-recently-used live context that is not `keepScope`. */
  private async evictOne(keepScope: string): Promise<void> {
    let victim: { scope: string; lastUsedAt: number; contextId: string } | undefined
    for (const [scope, state] of this.scopes) {
      if (scope === keepScope || state.contextId === undefined) continue
      if (victim === undefined || state.lastUsedAt < victim.lastUsedAt) {
        victim = { scope, lastUsedAt: state.lastUsedAt, contextId: state.contextId }
      }
    }
    if (victim === undefined) return
    this.scopes.get(victim.scope)!.contextId = undefined
    try {
      await this.wire.call({ tool: 'doca_context_close', input: { contextId: victim.contextId } })
    } catch {
      // Eviction is best effort.
    }
  }
}

export class ContextOpenError extends Error {
  constructor(readonly cause2: import('../wire/types.js').DocaWireError) {
    super(`opening the Doca execution context failed: ${cause2.kind}`)
    this.name = 'ContextOpenError'
  }
}

/** UUID request id, required by doca_call (at-most-once within a context). */
export function newRequestId(): string {
  return randomUUID()
}

/** Doca may return the idle expiry as epoch millis or an ISO timestamp. */
function expiresAtFrom(value: Record<string, unknown>): number | undefined {
  const raw = value['expiresAt']
  if (typeof raw === 'number') return raw
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw)
    if (!Number.isNaN(parsed)) return parsed
  }
  return undefined
}
