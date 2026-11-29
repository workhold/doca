import type { DocaPluginConfig } from './config.js'
import { validateConfig, ConfigSchema, matchesCredentialSite } from './config.js'
import type { DshContext, PreToolDecision, ToolExecution, ToolExecutionResult, ToolRunContext, ConfigEditor, ConfigEntry } from './dsh-types.js'
import { SessionLedger, classifyOutcome } from './ledger/ledger.js'
import { evaluate, describe, type ConfirmationMode } from './gate/gate.js'
import { classifyCall } from './traits/classification.js'
import type { DocaCall } from './wire/types.js'
import { HttpDocaWire } from './wire/http-adapter.js'
import { ContextPool } from './contexts/contexts.js'
import { Reading } from './reading/reading.js'
import DocaQueriesService, { type DocaQueriesBackend, type IdentitiesBackend, type UiConnectionState, type UiIdentityState } from './queries/service.js'
import { deleteIdentity, loadIdentities, saveIdentityFromSignIn, saveIdentities, selectIdentity, upsertIdentity, guardedCredentials, sameSite } from './identities/identities.js'
import { normalizeServerUrl } from './config.js'
import { buildManifest } from './queries/manifest.js'
import { transferToolDefinitions } from './transfer/tools.js'
import { dshFsPort } from './transfer/fs-adapter.js'
import { abortedTransferError, DocaToolError, TRANSFER_ERROR_CODES } from './transfer/transfer.js'
import { DOCA_SKILL } from './skill/skill.js'
import { createSignIn, probeDoca } from './account/connection.js'
import { connectionFailure } from './account/sign-in.js'

export const name = '@smartdoca/dsh-doca'
/**
 * Cordis service keys this plugin reads as `ctx.<name>`. Cordis resolves
 * those only for injected names (any other direct read throws), and the
 * entry loads once all of them are provided. Optional services
 * (`workingDirectory`, `sandboxPolicy`, `configEditor`) are read through
 * `ctx.get` instead, so a profile without them still loads the plugin.
 */
export const inject = ['credentials', 'tools', 'skills', 'fs', 'mcpManager', 'typert']

/** One connection probe's overall budget. */
const PROBE_TIMEOUT_MS = 20_000
/** At most one probe per interval; repeated status reads share the in-flight probe. */
const PROBE_MIN_INTERVAL_MS = 2_000
/**
 * Lower bound for the transfer tools' cooperative timeout: a 20 MiB file is
 * 160 sequential 128 KiB pages, so the budget must cover a slow link even
 * when the configured per-call timeout is tuned for quick metadata calls.
 */
const MIN_TRANSFER_TIMEOUT_MS = 300_000

function wrapIdentities(identityState: { identities: readonly { id: string; name: string; serverUrl: string; username: string }[]; activeId?: string }): UiIdentityState {
  return {
    identities: identityState.identities.map(item => ({
      id: item.id, name: item.name, serverUrl: item.serverUrl, username: item.username,
      ...(identityState.activeId === item.id ? { active: true } : {}),
    })),
    ...(identityState.activeId !== undefined ? { activeId: identityState.activeId } : {}),
  }
}

/** The config row as the profile stores it, or an empty object when it cannot be read. */
function committedRow(editor: ConfigEditor, entry: ConfigEntry): { serverUrl?: string; tokenRef?: string } {
  const listed = editor.configuration?.().find(item => item.entry === entry)
  if (listed === undefined) return {}
  const composed: Record<string, unknown> = { ...listed.inherited, ...listed.override }
  const url = composed['serverUrl']
  const ref = composed['tokenRef']
  return {
    ...(typeof url === 'string' && url !== '' ? { serverUrl: url } : {}),
    ...(typeof ref === 'string' && ref !== '' ? { tokenRef: ref } : {}),
  }
}

/** A failed identity operation as the client reads it: the code carries the plugin's error namespace. */
function failure(code: string, message: string): { ok: false; error: { code: string; message: string } } {
  return { ok: false, error: { code: `doca/${code}`, message } }
}
export const Config = ConfigSchema

/** Recognize the call shapes this plugin gates and records: the two transfer tools and `doca_call`. */
export function parseDocaCall(exec: ToolExecution, serverName: string): DocaCall | undefined {
  if (exec.name === 'doca_put_files' || exec.name === 'doca_get_file') {
    return { tool: exec.name, input: asRecord(exec.arguments) }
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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The mcp-manager refusal for a name that is already configured or registered. */
function isServerNameTaken(error: unknown): boolean {
  return messageOf(error).includes('is already configured or registered')
}

function hostOf(serverUrl: string): string {
  try {
    return new URL(serverUrl).host
  } catch {
    return serverUrl
  }
}

/** Wire, pool and reading bound to one credential value. */
interface Generation {
  wire: HttpDocaWire
  pool: ContextPool
  reading: Reading
  token: string
}

type ConnectionState = Omit<UiConnectionState, 'serverUrl' | 'openInBrowserTab'>

/**
 * Host-half entry point. Assembled here: the tool pipeline riders (gate on
 * tools/pre-execute, ledger on tools/result), the Doca connection with its
 * per-probe credential resolution, MCP-manager registration, the bundled skill,
 * the transfer tools, and the Typert query face with the saved identities.
 *
 * Deliberately an arrow function: Cordis invokes a plugin callback that has a
 * `prototype` (a `function` declaration) with `new` and discards what it
 * returns, so the returned disposer would never run. As a plain function the
 * disposer below is collected by the plugin's fiber and runs on unload.
 */
export const apply = (ctx: DshContext, config: Partial<DocaPluginConfig>): (() => Promise<void>) => {
  const validated = validateConfig(config)
  if (!validated.ok) {
    throw new Error(`@smartdoca/dsh-doca: invalid config — ${validated.reason}`)
  }
  const { serverName, confirmation, serverUrl, tokenRef, toolCallTimeoutMs, openInBrowserTab, userId, downloadDir } = validated.config
  const pair = { serverUrl, tokenRef }
  const usablePair = serverUrl !== '' && matchesCredentialSite(pair)
  const mode: ConfirmationMode = confirmation
  const ledger = new SessionLedger()
  const disposers: Array<() => void | Promise<void>> = []
  const info = (message: string): void => { ctx.logger?.info('%s', message) }
  const warn = (message: string): void => { ctx.logger?.warn('%s', message) }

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

  // Model-visible Doca tools: DSH's MCP manager owns the connection. A taken
  // name is not fatal — the plugin still serves reading and transfer — but it
  // is recorded on the connection state and logged, never swallowed.
  let registrationReason: string | undefined
  if (usablePair && ctx.mcpManager !== undefined) {
    try {
      const dispose = ctx.mcpManager.register(serverName, {
        transport: 'streamable-http',
        url: `${serverUrl}/api/v1/mcp`,
        headers: { Authorization: `Bearer \${credential:${tokenRef}}` },
        toolCallTimeoutMs,
      })
      disposers.push(dispose)
    } catch (error) {
      registrationReason = isServerNameTaken(error) ? 'doca/mcp-name-taken' : 'doca/mcp-register-failed'
      warn(`doca: MCP registration for "${serverName}" was refused (${registrationReason}): ${messageOf(error)}`)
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
    } catch (error) {
      warn(`doca: skill "${DOCA_SKILL.name}" was not registered: ${messageOf(error)}`)
    }
  }

  const lifetime = new AbortController()
  const site = { serverUrl, openInBrowserTab }
  let state: UiConnectionState = { ...site, state: 'unconfigured' }
  let active: Generation | undefined
  let pendingProbe: Promise<void> | undefined
  let lastProbeAt = Number.NEGATIVE_INFINITY
  let unauthorizedSeen = false
  let trailingProbe: { timer: ReturnType<typeof setTimeout>; done: () => void; finished: Promise<void> } | undefined

  function setState(next: ConnectionState): void {
    // A registration problem stays visible on every non-failed state; a probe
    // failure names the more urgent connectivity reason.
    state = {
      ...site,
      ...next,
      ...(registrationReason !== undefined && next.state !== 'failed' ? { reason: registrationReason } : {}),
    }
  }

  /** Retire a generation: its running work finishes, then its contexts and client close. */
  async function retire(generation: Generation): Promise<void> {
    try {
      await generation.pool.dispose()
    } finally {
      generation.wire.close()
    }
  }

  function buildGeneration(token: string): Generation {
    let generation: Generation
    const wire = new HttpDocaWire({
      serverUrl,
      token,
      ...(userId ? { userId } : {}),
      // A rejected credential: the reference may hold a new value, or the
      // server revoked this one; either way the next probe decides. A
      // retired generation still finishing its work no longer speaks for
      // the connection, and a rejection the probe itself is observing
      // already drives the state through the probe's outcome.
      onUnauthorized: () => {
        if (active !== generation || pendingProbe !== undefined) return
        unauthorizedSeen = true
        void checkConnection(true)
      },
    })
    const pool = new ContextPool(wire, { log: info })
    generation = { wire, pool, reading: new Reading(wire, pool), token }
    return generation
  }

  async function probe(): Promise<void> {
    if (!usablePair) {
      if (serverUrl !== '') setState({ state: 'failed', reason: 'doca/site-mismatch' })
      return
    }
    const credential = await ctx.credentials?.resolve(tokenRef)
    if (lifetime.signal.aborted) return
    if (credential === undefined) {
      info(`doca: credential reference ${tokenRef} has no value`)
      const previous = active
      active = undefined
      if (previous !== undefined) void retire(previous)
      setState({ state: 'unconfigured' })
      return
    }
    if (active !== undefined && (active.token !== credential.value || unauthorizedSeen)) {
      info(active.token !== credential.value
        ? 'doca: the credential changed; rebuilding the connection'
        : 'doca: Doca rejected the credential; rebuilding the connection')
      const previous = active
      active = undefined
      void retire(previous)
    }
    unauthorizedSeen = false
    active ??= buildGeneration(credential.value)
    const deadline = AbortSignal.timeout(PROBE_TIMEOUT_MS)
    const outcome = await probeDoca(active.wire, AbortSignal.any([lifetime.signal, deadline]))
    if (lifetime.signal.aborted) return
    if (outcome.ok) {
      info(`doca: connected to ${hostOf(serverUrl)} (server ${outcome.value.serverVersion || 'unknown'})`)
      setState({ state: 'ready', ...(outcome.value.serverVersion ? { serverVersion: outcome.value.serverVersion } : {}) })
      return
    }
    // The probe's own deadline reports as cancelled at the wire level; for
    // the user that is an unreachable site.
    const reason = outcome.error.code === 'doca/cancelled' && deadline.aborted ? 'doca/unreachable' : outcome.error.code
    warn(`doca: connection probe to ${hostOf(serverUrl)} failed (${reason}): ${outcome.error.message}`)
    setState({ state: 'failed', reason })
  }

  /**
   * Re-probe when the state is not ready (or when forced by a credential
   * change or a rejected token). Never two probes in flight and at most one
   * per interval; a forced probe that lands inside the interval runs once,
   * coalesced, when the interval ends.
   */
  function checkConnection(force = false): Promise<void> {
    if (pendingProbe !== undefined) return pendingProbe
    if (!force && state.state === 'ready') return Promise.resolve()
    const elapsed = Date.now() - lastProbeAt
    if (elapsed >= PROBE_MIN_INTERVAL_MS) return startProbe()
    if (!force) return Promise.resolve()
    // A forced probe inside the interval waits for it: one coalesced probe
    // runs when the interval ends, and every caller of this round joins it.
    if (trailingProbe === undefined) {
      let done!: () => void
      const finished = new Promise<void>(resolve => { done = resolve })
      const timer = setTimeout(() => {
        trailingProbe = undefined
        void checkConnection(true).finally(done)
      }, PROBE_MIN_INTERVAL_MS - elapsed)
      timer.unref?.()
      trailingProbe = { timer, done, finished }
    }
    return trailingProbe.finished
  }

  function startProbe(): Promise<void> {
    lastProbeAt = Date.now()
    pendingProbe = probe().catch((error: unknown) => {
      warn(`doca: connection probe crashed: ${messageOf(error)}`)
      setState({ state: 'failed', reason: 'doca/unreachable' })
    }).finally(() => {
      pendingProbe = undefined
    })
    return pendingProbe
  }

  ctx.on('credentials/reference-updated', (ref: string) => {
    if (ref === tokenRef) void checkConnection(true)
  })

  if (ctx.tools !== undefined && ctx.fs !== undefined) {
    const fs = dshFsPort(ctx.fs)
    const timeoutMs = Math.max(toolCallTimeoutMs, MIN_TRANSFER_TIMEOUT_MS)
    for (const definition of transferToolDefinitions({
      connection: async () => {
        await checkConnection()
        return active
      },
      sessionFs: async (exec: ToolRunContext) => {
        const agent = exec.agent
        // An optional sibling service: absent in profiles that mount no
        // `working-directory`, and readable only through `ctx.get` because it
        // is not injected.
        const workingDirectory = ctx.get?.('workingDirectory')
        if (workingDirectory === undefined || agent === undefined || agent === null) {
          throw new DocaToolError(TRANSFER_ERROR_CODES.workspaceUnavailable, 'this call has no session workspace; file transfer needs a DSH session')
        }
        let cwd: string
        try {
          cwd = await workingDirectory.ensure(agent, exec.signal)
        } catch (error) {
          if (exec.signal.aborted) throw abortedTransferError(exec.signal, { cause: error })
          throw new DocaToolError(TRANSFER_ERROR_CODES.workspaceUnavailable, `the session working directory is unavailable: ${messageOf(error)}`, { cause: error })
        }
        const session = (agent as { session?: unknown }).session
        const sandboxPolicy = ctx.get?.('sandboxPolicy')?.resolve(session === undefined ? {} : { session })
        return fs.session({ cwd, signal: exec.signal, ...(sandboxPolicy === undefined ? {} : { sandboxPolicy }) })
      },
      downloadDir,
      timeoutMs,
      log: (level, message) => (level === 'warn' ? warn : info)(message),
    })) {
      try {
        disposers.push(ctx.tools.register(definition))
      } catch (error) {
        warn(`doca: transfer tool "${definition.name}" was not registered: ${messageOf(error)}`)
      }
    }
  }

  const entry = ctx.fiber?.entry
  const editor = ctx.get?.('configEditor')
  const identitiesBackend: IdentitiesBackend | undefined = entry === undefined || editor === undefined || ctx.credentials === undefined
    ? undefined
    : (() => {
        // Every write goes through the reference-grammar guard.
        const store = guardedCredentials(ctx.credentials!)
        // A failed identity operation answers with a stable code and leaves one log
        // line naming the cause. No rejection may escape: it would take the service
        // process down.
        const failed = (operation: string, code: string, message: string) => (error: unknown) => {
          warn(`doca: identities.${operation} failed: ${messageOf(error)}`)
          return failure(code, message)
        }
        // A profile with a configured user ID runs one fixed company connection,
        // exactly as for the sign-in: its row is never rewritten from here.
        const companyRefusal = (): { ok: false; error: { code: string; message: string } } | undefined =>
          userId !== undefined && userId !== ''
            ? connectionFailure('company-connection', 'This profile uses the configured company service and user ID; identities cannot be switched here.')
            : undefined
        return {
          list: async () => {
            try {
              const identityState = await loadIdentities(store, { serverUrl, tokenRef })
              return { ok: true, value: wrapIdentities(identityState) }
            } catch (error) {
              return failed('list', 'list-failed', 'Could not read the saved Doca identities.')(error)
            }
          },
          save: async (args, signal) => {
            try {
              signal.throwIfAborted()
              const refused = companyRefusal()
              if (refused !== undefined) return refused
              // Derive the site from the committed config row, not from the client:
              // the row is the authoritative address/token pair just verified. It is
              // read, never written: a no-op edit would still rewrite the profile and
              // reconcile the entry. This instance's own pair is the fallback.
              const row = committedRow(editor, entry)
              const identityState = await saveIdentityFromSignIn(store, row.tokenRef ?? tokenRef, {
                name: args.name,
                serverUrl: row.serverUrl ?? serverUrl,
                username: args.username,
                ...(args.password !== undefined && args.password !== '' ? { password: args.password } : {}),
              }, row.tokenRef ?? tokenRef)
              return { ok: true, value: wrapIdentities(identityState) }
            } catch (error) {
              return failed('save', 'identity-save-failed', 'Could not store the Doca identity in this Harness profile.')(error)
            }
          },
          remove: async (args, signal) => {
            try {
              signal.throwIfAborted()
              const identityState = await loadIdentities(store, { serverUrl, tokenRef })
              // The token the connection runs on is the committed row's, which may be
              // one this instance has not reloaded for yet.
              const inUse = committedRow(editor, entry).tokenRef ?? tokenRef
              return { ok: true, value: wrapIdentities(await deleteIdentity(store, identityState, args.id, inUse)) }
            } catch (error) {
              return failed('remove', 'remove-failed', 'Could not remove this Doca identity.')(error)
            }
          },
          select: async (args, signal) => {
            try {
              signal.throwIfAborted()
              const refused = companyRefusal()
              if (refused !== undefined) return refused
              const identityState = await loadIdentities(store, { serverUrl, tokenRef })
              const applied = await selectIdentity(store, editor, entry, identityState, args.id)
              if (!applied) return failure('identity-not-found', 'This identity no longer exists.')
              // The config change hot-reloads the plugin, which reconnects to the
              // identity's site with its stored token; the response may race that
              // reload, so the client treats a lost response as success.
              return { ok: true, value: { connected: true as const } }
            } catch (error) {
              return failed('select', 'select-failed', 'Could not switch to this Doca identity.')(error)
            }
          },
          websiteLoginInfo: async (args, signal) => {
            try {
              signal.throwIfAborted()
              // A company-service profile runs its fixed connection for a user ID;
              // its website is not signed in from here, so no password is handed out.
              const refused = companyRefusal()
              if (refused !== undefined) return refused
              const identityState = await loadIdentities(store, { serverUrl, tokenRef })
              // An explicit id wins (the surface names the identity it just selected).
              // Otherwise only an identity of the connected site qualifies: credentials
              // of another site are never handed out for it.
              const identity = args.id !== undefined
                ? identityState.identities.find(item => item.id === args.id)
                : identityState.identities.find(item => sameSite(item.serverUrl, serverUrl))
              if (identity === undefined) return failure('not-configured', 'No saved identity for this Doca site.')
              const secret = async (ref: string): Promise<string> =>
                ref === '' ? '' : (await store.resolve(ref))?.value ?? ''
              // The site travels with the credentials so the client can send them to
              // that site and to no other.
              return {
                ok: true,
                value: {
                  username: identity.username,
                  password: await secret(identity.passwordRef),
                  mcpToken: await secret(identity.tokenRef),
                  serverUrl: identity.serverUrl,
                },
              }
            } catch (error) {
              return failed('websiteLoginInfo', 'login-info-failed', 'Could not read the stored website login.')(error)
            }
          },
        }
      })()

  const backend: DocaQueriesBackend = {
    status: async () => { await checkConnection(); return state },
    refresh: async () => { await checkConnection(true); return state },
    reading: () => state.state === 'ready' ? active?.reading : undefined,
    ledger,
    signIn: userId
      ? async () => connectionFailure('company-connection', 'Use the configured company service and user ID for this profile.')
      : createSignIn(ctx, pair, lifetime.signal),
    identities: identitiesBackend,
  }
  const service = ctx.plugin(DocaQueriesService, backend)
  if (ctx.typert !== undefined) disposers.push(ctx.typert.register(buildManifest()))
  if (serverUrl !== '') void checkConnection()

  return async () => {
    lifetime.abort()
    if (trailingProbe !== undefined) {
      clearTimeout(trailingProbe.timer)
      trailingProbe.done()
      trailingProbe = undefined
    }
    try {
      // The queries service drains its in-flight reads before the wire goes away.
      await service?.dispose()
    } finally {
      try {
        await active?.pool.dispose(AbortSignal.timeout(2_000))
      } finally {
        active?.wire.close()
        await Promise.allSettled(disposers.splice(0).reverse().map(async dispose => dispose()))
      }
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
