import { randomUUID } from 'node:crypto'
import type { DocaWire, DocaWireError, WireResult } from '../wire/types.js'

/** Doca: "Contexts expire after 15 idle minutes" (docs/mcp.md). */
const IDLE_LIFETIME_MS = 15 * 60 * 1000
/** Reopen proactively this long before the idle expiry. */
const EXPIRY_MARGIN_MS = 2 * 60 * 1000
/** Doca allows 16 per service; the plugin keeps well below that. */
export const MAX_LIVE_CONTEXTS = 8
/**
 * Purpose Doca records for each context this plugin opens, for the reading
 * pane and for file transfers alike. Doca shows it verbatim as the title of
 * the execution in the site's MCP history, whatever the viewer's language.
 */
const CONTEXT_PURPOSE = 'DeepSeek Harness plugin: reading and file transfer'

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
  /** One-line diagnostics for context lifecycle events (never carries secrets). */
  log?: (message: string) => void
}

interface ScopeState {
  contextId?: string
  lastUsedAt: number
  expiresAt: number
  chain: Promise<unknown>
  /** Operations enqueued but not yet settled; a scope with none and no context is idle. */
  pending: number
}

/** Doca's stable rejection for expired/unknown/foreign contexts (mcp-runtime.ts `get()`). */
export function isContextUnavailable(error: DocaWireError): boolean {
  return error.kind === 'not-found' && error.message.startsWith('MCP context is unavailable')
}

/**
 * One execution context per scope (a DSH session), reused until near expiry,
 * reopened exactly once when Doca reports it unavailable, closed on release.
 * All operations for one scope run sequentially — Doca requires it. Scopes
 * that hold neither a context nor running work are forgotten; disposal is
 * terminal: queued work fails fast and `dispose` waits for running work.
 */
export class ContextPool {
  private readonly scopes = new Map<string, ScopeState>()
  private readonly maxLive: number
  private readonly now: () => number
  private readonly log: (message: string) => void
  private disposed = false
  private snapshot: PoolState = { kind: 'unconfigured' }

  constructor(
    private readonly wire: DocaWire,
    opts: ContextPoolOptions = {},
  ) {
    this.maxLive = opts.maxLive ?? MAX_LIVE_CONTEXTS
    this.now = opts.now ?? Date.now
    this.log = opts.log ?? (() => {})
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
   * because a mid-stream retry would corrupt the offset contract. An aborted
   * signal rejects before and after queueing, so a cancelled request never
   * reaches the wire.
   */
  run<T>(
    scope: string,
    op: (contextId: string) => Promise<WireResult<T>>,
    signal?: AbortSignal,
    opts: { retryOnUnavailable?: boolean } = {},
  ): Promise<WireResult<T>> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    const retry = opts.retryOnUnavailable ?? true
    return this.enqueue(scope, async () => {
      signal?.throwIfAborted()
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

  /**
   * Terminal: running operations finish on their own terms (their contexts
   * stay open until they do), queued operations fail without touching the
   * wire, and every remaining context is closed afterwards.
   */
  async dispose(signal?: AbortSignal): Promise<void> {
    this.disposed = true
    await Promise.allSettled([...this.scopes.values()].map(state => state.chain))
    await Promise.all([...this.scopes.keys()].map(scope => this.release(scope, signal)))
    this.scopes.clear()
  }

  liveCount(): number {
    let count = 0
    for (const state of this.scopes.values()) {
      if (state.contextId !== undefined) count++
    }
    return count
  }

  private enqueue<T>(scope: string, fn: () => Promise<T>): Promise<T> {
    const state = this.scopes.get(scope) ?? { lastUsedAt: 0, expiresAt: 0, chain: Promise.resolve(), pending: 0 }
    state.pending++
    const run = async (): Promise<T> => {
      try {
        return await fn()
      } finally {
        state.pending--
        // An idle scope (no context, no running work) needs no bookkeeping.
        if (state.pending === 0 && state.contextId === undefined && this.scopes.get(scope) === state) {
          this.scopes.delete(scope)
        }
      }
    }
    const next = state.chain.then(run, run)
    state.chain = next.catch(() => {})
    this.scopes.set(scope, state)
    return next
  }

  private async doAcquire(scope: string, signal?: AbortSignal): Promise<ContextHandle> {
    if (this.disposed) {
      throw new ContextOpenError({ kind: 'aborted' })
    }
    const state = this.scopes.get(scope) ?? { lastUsedAt: 0, expiresAt: 0, chain: Promise.resolve(), pending: 0 }
    this.scopes.set(scope, state)
    const now = this.now()
    if (
      state.contextId !== undefined &&
      state.expiresAt - now > EXPIRY_MARGIN_MS
    ) {
      state.lastUsedAt = now
      return { contextId: state.contextId, expiresAt: state.expiresAt }
    }
    const previous = state.contextId
    if (previous !== undefined) {
      // Past the expiry margin: release the slot and close the old context
      // so a reopen never leaves two live contexts for one scope.
      state.contextId = undefined
      await this.closeContext(previous, 'the expired execution context')
    }
    if (this.liveCount() >= this.maxLive) {
      await this.evictOne(scope)
    }
    const opened = await this.wire.call(
      { tool: 'doca_tools', input: { purpose: CONTEXT_PURPOSE } },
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
    this.log(`doca: ${previous !== undefined ? 'reopened' : 'opened'} an execution context for scope ${scope}`)
    return { contextId, expiresAt: state.expiresAt }
  }

  /** Best-effort `doca_context_close`; Doca may already have expired it. */
  private async closeContext(contextId: string, what: string): Promise<void> {
    this.log(`doca: closing ${what} (${contextId})`)
    try {
      await this.wire.call({ tool: 'doca_context_close', input: { contextId } })
    } catch {
      // Nothing to recover.
    }
  }

  /**
   * Close the least-recently-used live context that is not `keepScope`. A
   * scope with running work keeps its context: closing it under the work
   * would fail the operation. When every other context is busy the new one is
   * opened anyway (Doca allows 16 per service; the cap is a soft budget).
   */
  private async evictOne(keepScope: string): Promise<void> {
    let victim: { scope: string; lastUsedAt: number; contextId: string } | undefined
    for (const [scope, state] of this.scopes) {
      if (scope === keepScope || state.contextId === undefined || state.pending > 0) continue
      if (victim === undefined || state.lastUsedAt < victim.lastUsedAt) {
        victim = { scope, lastUsedAt: state.lastUsedAt, contextId: state.contextId }
      }
    }
    if (victim === undefined) return
    this.scopes.get(victim.scope)!.contextId = undefined
    await this.closeContext(victim.contextId, `the least recently used execution context (scope ${victim.scope})`)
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
