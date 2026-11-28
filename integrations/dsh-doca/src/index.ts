import type { DocaPluginConfig } from './config.js'
import { validateConfig, ConfigSchema, matchesCredentialSite } from './config.js'
import type { DshContext, PreToolDecision, ToolExecution, ToolExecutionResult } from './dsh-types.js'
import { SessionLedger, classifyOutcome } from './ledger/ledger.js'
import { evaluate, describe, type ConfirmationMode } from './gate/gate.js'
import { classifyCall } from './traits/classification.js'
import type { DocaCall } from './wire/types.js'
import { HttpDocaWire } from './wire/http-adapter.js'
import { ContextPool } from './contexts/contexts.js'
import { Reading } from './reading/reading.js'
import DocaQueriesService, { type DocaQueriesBackend, type IdentitiesBackend, type UiIdentityState } from './queries/service.js'
import { deleteIdentity, loadIdentities, saveIdentityFromSignIn, saveIdentities, selectIdentity, upsertIdentity } from './identities/identities.js'
import { normalizeServerUrl } from './config.js'
import { buildManifest } from './queries/manifest.js'
import { transferToolDefinitions } from './transfer/tools.js'
import { dshFsPort } from './transfer/fs-adapter.js'
import { DOCA_SKILL } from './skill/skill.js'
import { createSignIn, probeDoca } from './account/connection.js'
import { connectionFailure } from './account/sign-in.js'

export const name = '@smartdoca/dsh-doca'
/** Cordis service keys this plugin reads. Missing inject throws on access. */
export const inject = ['credentials', 'tools', 'skills', 'fs', 'mcpManager', 'typert']

function wrapIdentities(identityState: { identities: readonly { id: string; name: string; serverUrl: string; username: string }[]; activeId?: string }): UiIdentityState {
  return {
    identities: identityState.identities.map(item => ({
      id: item.id, name: item.name, serverUrl: item.serverUrl, username: item.username,
      ...(identityState.activeId === item.id ? { active: true } : {}),
    })),
    ...(identityState.activeId !== undefined ? { activeId: identityState.activeId } : {}),
  }
}

function failure(code: string, message: string): { ok: false; error: { code: string; message: string } } {
  return { ok: false, error: { code, message } }
}
export const Config = ConfigSchema

/** Recognize the two call shapes this plugin gates and records. */
export function parseDocaCall(exec: ToolExecution, serverName: string): DocaCall | undefined {
  if (exec.name === 'doca_put_files') {
    return { tool: 'doca_put_files', input: asRecord(exec.arguments) }
  }
  const prefix = `mcp__${serverName}__`
  if (!exec.name.startsWith(prefix)) return undefined
  const local = exec.name.slice(prefix.length)
  if (local !== 'doca_call') return undefined
  const args = asRecord(exec.arguments)
  const tool = args['tool']
  if (typeof tool !== 'string' || tool === '') return undefined
  const userId = args['userId']
  return {
    tool,
    input: asRecord(args['input']),
    ...(typeof userId === 'string' && userId !== '' ? { userId } : {}),
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function scopeOf(exec: ToolExecution): string {
  const agent = exec.agent
  if (typeof agent === 'object' && agent !== null) {
    const record = agent as Record<string, unknown>
    for (const key of ['id', 'sessionId', 'name']) {
      const value = record[key]
      if (typeof value === 'string' && value !== '') return value
    }
  }
  return 'default'
}

/**
 * Host-half entry point. Assembled here: the tool pipeline riders (gate on
 * tools/pre-execute, ledger on tools/result), the Doca connection with a
 * probed snapshot, the Typert face, MCP-manager registration, transfer
 * tools, and the bundled skill (design/LLD 3.2–3.11).
 */
export function apply(ctx: DshContext, config: Partial<DocaPluginConfig>): () => Promise<void> {
  const validated = validateConfig(config)
  if (!validated.ok) {
    throw new Error(`@smartdoca/dsh-doca: invalid config — ${validated.reason}`)
  }
  const { serverName, confirmation, serverUrl, tokenRef, toolCallTimeoutMs, openInBrowserTab, userId } = validated.config
  const pair = { serverUrl, tokenRef }
  const usablePair = serverUrl !== '' && matchesCredentialSite(pair)
  const mode: ConfirmationMode = confirmation
  const ledger = new SessionLedger()
  const disposers: Array<() => void | Promise<void>> = []

  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const call = parseDocaCall(exec, serverName)
    const downstream = await next()
    if (!call) return downstream
    ledger.recordIntent(scopeOf(exec), call, exec.callId)
    if (downstream.kind !== 'allow') return downstream
    const requirement = evaluate(classifyCall(call.tool, call.input), mode)
    if (requirement === undefined) return downstream
    return { kind: 'ask', ...describe(requirement, call) }
  })

  ctx.on('tools/result', (exec: ToolExecution, result: ToolExecutionResult): void => {
    const call = parseDocaCall(exec, serverName)
    if (!call) return
    ledger.recordOutcome(scopeOf(exec), exec.callId, classifyOutcome(result), result)
  })

  // Model-visible Doca tools: DSH's MCP manager owns the connection. A
  // taken name is not fatal — the plugin still serves reading and transfer.
  if (usablePair && ctx.mcpManager !== undefined) {
    try {
      const dispose = ctx.mcpManager.register(serverName, {
        transport: 'streamable-http',
        url: `${serverUrl}/api/v1/mcp`,
        headers: { Authorization: `Bearer \${credential:${tokenRef}}` },
        toolCallTimeoutMs,
      })
      disposers.push(dispose)
    } catch {
      // Duplicate server name: leave the existing registration alone.
    }
  }

  if (ctx.skills !== undefined) {
    try {
      disposers.push(ctx.skills.register({
        name: DOCA_SKILL.name,
        description: DOCA_SKILL.description,
        content: DOCA_SKILL.content,
        source: DOCA_SKILL.source,
      }))
    } catch {
      // Duplicate skill name in this layer.
    }
  }

  const lifetime = new AbortController()
  const site = { serverUrl, openInBrowserTab }
  let state: Awaited<ReturnType<DocaQueriesBackend['status']>> = { ...site, state: 'unconfigured' }
  let active: { wire: HttpDocaWire; pool: ContextPool; reading: Reading } | undefined
  let pendingProbe: Promise<void> | undefined

  function checkConnection(): Promise<void> {
    return pendingProbe ??= (async () => {
      if (!usablePair) {
        if (serverUrl !== '') state = { ...site, state: 'failed', reason: 'doca/site-mismatch' }
        return
      }
      const credential = await ctx.credentials?.resolve(tokenRef)
      if (lifetime.signal.aborted) return
      if (credential === undefined) {
        state = { ...site, state: 'unconfigured' }
        return
      }
      if (active === undefined) {
        const wire = new HttpDocaWire({ serverUrl, token: credential.value, ...(userId ? { userId } : {}) })
        const pool = new ContextPool(wire)
        active = { wire, pool, reading: new Reading(wire, pool) }
        if (ctx.tools !== undefined && ctx.fs !== undefined) {
          for (const definition of transferToolDefinitions({ wire, pool, fs: dshFsPort(ctx.fs) })) {
            try { disposers.push(ctx.tools.register(definition)) } catch { /* Leave a conflicting tool alone. */ }
          }
        }
      }
      const probe = await probeDoca(active.wire, AbortSignal.any([lifetime.signal, AbortSignal.timeout(20_000)]))
      state = probe.ok
        ? { ...site, state: 'ready', serverVersion: probe.value.serverVersion }
        : { ...site, state: 'failed', reason: probe.error.code }
    })().catch(() => {
      state = { ...site, state: 'failed', reason: 'doca/unreachable' }
    }).finally(() => { pendingProbe = undefined })
  }

  const entry = ctx.fiber?.entry
  const editor = ctx.get?.('configEditor')
  const identitiesBackend: IdentitiesBackend | undefined = entry === undefined || editor === undefined || ctx.credentials === undefined
    ? undefined
    : {
        list: async () => {
          try {
            const identityState = await loadIdentities(ctx.credentials!, { serverUrl, tokenRef })
            return { ok: true, value: wrapIdentities(identityState) }
          } catch (error) {
            return failure('list-failed', 'Could not load the Doca identities.')
          }
        },
        save: async (args, signal) => {
          try {
            signal.throwIfAborted()
            // Derive the site from the committed config row, not from the client:
            // the row is the authoritative address/token pair just verified.
            let rowServerUrl = serverUrl
            let rowTokenRef = tokenRef
            await editor.edit(entry, current => {
              const url = current['serverUrl']
              const ref = current['tokenRef']
              if (typeof url === 'string' && url !== '') rowServerUrl = url
              if (typeof ref === 'string' && ref !== '') rowTokenRef = ref
              return current
            })
            const identityState = await loadIdentities(ctx.credentials!, { serverUrl: rowServerUrl, tokenRef: rowTokenRef })
            const next = await saveIdentityFromSignIn(ctx.credentials!, rowTokenRef, {
              name: args.name,
              serverUrl: rowServerUrl,
              username: args.username,
              ...(args.password !== undefined && args.password !== '' ? { password: args.password } : {}),
            })
            return { ok: true, value: wrapIdentities(next) }
          } catch (error) {
            // No rejection may escape: it would take the service process down.
            return failure('save-failed', 'Could not store the Doca identity in this Harness profile.')
          }
        },
        remove: async (args, signal) => {
          try {
            signal.throwIfAborted()
            const identityState = await loadIdentities(ctx.credentials!, { serverUrl, tokenRef })
            return { ok: true, value: wrapIdentities(await deleteIdentity(ctx.credentials!, identityState, args.id, tokenRef)) }
          } catch (error) {
            return failure('remove-failed', 'Could not remove this Doca identity.')
          }
        },
        select: async (args, signal) => {
          try {
            signal.throwIfAborted()
            const identityState = await loadIdentities(ctx.credentials!, { serverUrl, tokenRef })
            const applied = await selectIdentity(ctx.credentials!, editor, entry, identityState, args.id)
            if (!applied) return failure('not-found', 'This identity no longer exists.')
            // The config change hot-reloads the plugin, which reconnects to the
            // identity's site with its stored token; the response may race that
            // reload, so the client treats transport errors as success.
            return { ok: true, value: { connected: true as const } }
          } catch (error) {
            return failure('select-failed', 'Could not switch to this Doca identity.')
          }
        },
        websiteLoginInfo: async (args, signal) => {
          try {
            signal.throwIfAborted()
            const identityState = await loadIdentities(ctx.credentials!, { serverUrl, tokenRef })
            // 自动重连的凭据必须匹配 guest 所在的站点：优先显式 id，其次当前
            // 配置行对应的站点身份，最后才是 blob 的 activeId 标记。
            const identity = (args.id !== undefined ? identityState.identities.find(item => item.id === args.id) : undefined)
              ?? identityState.identities.find(item => item.serverUrl === serverUrl)
              ?? identityState.identities.find(item => item.id === identityState.activeId)
            if (identity === undefined) return failure('not-configured', 'No such Doca identity.')
            const password = identity.passwordRef === ''
              ? ''
              : (await ctx.credentials!.resolve(identity.passwordRef).catch(() => undefined))?.value ?? ''
            // Surfaced masked in the identity table; the owner reveals it on demand.
            const mcpToken = (await ctx.credentials!.resolve(identity.tokenRef).catch(() => undefined))?.value ?? ''
            return { ok: true, value: { username: identity.username, password, mcpToken } }
          } catch (error) {
            return failure('login-info-failed', 'Could not load the stored website login.')
          }
        },
      }

  const backend: DocaQueriesBackend = {
    status: async () => { await pendingProbe; return state },
    refresh: async () => { await checkConnection(); return state },
    reading: () => state.state === 'ready' ? active?.reading : undefined,
    ledger,
    signIn: userId
      ? async () => connectionFailure('company-connection', 'Use the configured company service and user ID for this profile.')
      : createSignIn(ctx, pair, lifetime.signal),
    identities: identitiesBackend,
  }
  ctx.plugin(DocaQueriesService, backend)
  if (ctx.typert !== undefined) disposers.push(ctx.typert.register(buildManifest()))
  if (serverUrl !== '') void checkConnection()

  return async () => {
    lifetime.abort()
    try {
      await active?.pool.dispose(AbortSignal.timeout(2_000))
    } finally {
      active?.wire.close()
      await Promise.allSettled(disposers.splice(0).reverse().map(async dispose => dispose()))
    }
  }
}

// Re-exports for tests and the future client face.
export { validateConfig, normalizeServerUrl } from './config.js'
export type { DocaPluginConfig } from './config.js'
export { SessionLedger, classifyOutcome, LEDGER_CAPACITY } from './ledger/ledger.js'
export type { LedgerEntry, LedgerStatus, LedgerTarget } from './ledger/ledger.js'
export { evaluate, evaluateCall, describe } from './gate/gate.js'
export type { ConfirmationMode, ConfirmationRequirement, GateDisplay } from './gate/gate.js'
export { classifyCall, classifiedDocaTools, PLUGIN_TOOLS } from './traits/classification.js'
export type { OperationClass } from './traits/classification.js'
export { MemoryDocaWire, MOCK_META_TOOLS } from './wire/memory-adapter.js'
export { mapHttpStatus } from './wire/types.js'
export type { DocaWire, DocaCall, WireCall, WireResult, DocaWireError } from './wire/types.js'
