import { randomBytes } from 'node:crypto'
import { DEFAULT_CONFIG, normalizeServerUrl, siteCredentialPrefix, type ConnectionPair } from '../config.js'
import type { DshContext } from '../dsh-types.js'
import type { UiOutcome } from '../queries/service.js'
import type { DocaWire, DocaWireError, WireInitializeResult } from '../wire/types.js'
import { HttpDocaWire } from '../wire/http-adapter.js'
import { connectionFailure, withPersonalMcpToken } from './sign-in.js'

export interface SignInInput {
  serverUrl: string
  login: string
  password: string
}

export async function probeDoca(wire: DocaWire, signal?: AbortSignal): Promise<UiOutcome<WireInitializeResult>> {
  const initialized = await wire.initialize(signal)
  if (!initialized.ok) return probeFailure(initialized.error)
  const tools = await wire.listTools(signal)
  if (!tools.ok) return probeFailure(tools.error)
  if (!tools.value.includes('doca_tools') || !tools.value.includes('doca_call')) {
    return connectionFailure('unsupported', 'This site does not expose the Doca MCP tools.')
  }
  return initialized
}

function probeFailure(error: DocaWireError) {
  switch (error.kind) {
    case 'aborted': return connectionFailure('cancelled', 'The connection attempt was cancelled.')
    case 'unauthorized':
    case 'forbidden': return connectionFailure('mcp-denied', 'Doca did not allow MCP access. Check your Doca MCP settings.')
    case 'busy': return connectionFailure('busy', 'Doca is busy. Try again later.')
    case 'not-found':
    case 'protocol': return connectionFailure('unsupported', 'This site does not expose the Doca MCP tools.')
    default: return connectionFailure('unreachable', 'Could not reach this Doca site.')
  }
}

function normalizeEnteredSite(input: string) {
  const trimmed = input.trim()
  if (/[\s\\\u0000-\u001f\u007f]/u.test(trimmed)) return undefined
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`)
    if (url.username || url.password || url.search) return undefined
    const result = normalizeServerUrl(input)
    return result.ok ? result.url : undefined
  } catch {
    return undefined
  }
}

class ConnectionChanged extends Error {}

export function createSignIn(
  ctx: Pick<DshContext, 'credentials' | 'get' | 'fiber'>,
  previous: ConnectionPair,
  lifetime: AbortSignal,
  deps = { mint: withPersonalMcpToken, createWire: (pair: { serverUrl: string; token: string }): DocaWire => new HttpDocaWire(pair) },
) {
  let pending = false
  return async (input: SignInInput, caller: AbortSignal) => {
    if (pending) return connectionFailure('busy', 'Another connection attempt is still running.')
    if (input.serverUrl.trim() === '') return connectionFailure('address-required', 'Enter the Doca service address.')
    const serverUrl = normalizeEnteredSite(input.serverUrl)
    if (serverUrl === undefined) return connectionFailure('invalid-address', 'Enter a Doca HTTPS address. HTTP is allowed only for localhost.')
    const credentials = ctx.credentials
    const editor = ctx.get?.('configEditor')
    const entry = ctx.fiber?.entry
    if (!credentials || !editor || !entry) return connectionFailure('read-only', 'This Harness profile cannot save a Doca connection.')
    const signal = AbortSignal.any([caller, lifetime, AbortSignal.timeout(25_000)])
    if (signal.aborted) return connectionFailure('cancelled', 'The connection attempt was cancelled.')
    pending = true
    try {
      return await deps.mint(serverUrl, input.login.trim(), input.password, signal, async (token, retain) => {
        const wire = deps.createWire({ serverUrl, token })
        try {
          const verified = await probeDoca(wire, signal)
          if (!verified.ok) return verified
          const tokenRef = `${siteCredentialPrefix(serverUrl)}${randomBytes(8).toString('hex')}`
          let mayBeCommitted = false
          try {
            signal.throwIfAborted()
            await credentials.set(tokenRef, token)
            signal.throwIfAborted()
            await editor.edit(entry, current => {
              signal.throwIfAborted()
              const raw = current['serverUrl'] ?? DEFAULT_CONFIG.serverUrl
              const currentUrl = typeof raw === 'string' && raw !== '' ? normalizeServerUrl(raw) : undefined
              if (typeof raw !== 'string' || (currentUrl?.ok ? currentUrl.url : raw) !== previous.serverUrl
                || (current['tokenRef'] ?? DEFAULT_CONFIG.tokenRef) !== previous.tokenRef) throw new ConnectionChanged()
              mayBeCommitted = true
              return { ...current, serverUrl, tokenRef }
            })
            return { ok: true as const, value: { connected: true as const } }
          } catch (error) {
            // A crash or failed rollback after a profile write must not invalidate its possible new reference.
            if (mayBeCommitted) retain()
            else await credentials.unset(tokenRef).catch(() => {})
            if (error instanceof ConnectionChanged) return connectionFailure('conflict', 'The Doca configuration changed. Reopen the page before retrying.')
            if (signal.aborted && !mayBeCommitted) return connectionFailure('cancelled', 'The connection attempt was cancelled.')
            return connectionFailure('save-failed', 'Could not save the Doca connection in this Harness profile.')
          }
        } finally {
          wire.close()
        }
      })
    } finally {
      pending = false
    }
  }
}
