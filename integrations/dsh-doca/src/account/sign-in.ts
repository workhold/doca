import { z } from 'zod'
import type { UiOutcome } from '../queries/service.js'

const sessionBody = z.object({ status: z.string().optional(), sessionToken: z.string().regex(/^[a-f0-9]{64}$/u).optional() })
const serviceBody = z.object({ service: z.object({ id: z.uuid(), revision: z.number().int().positive() }), token: z.unknown() })
const mcpToken = z.string().regex(/^doca_mcp_v1_[a-f0-9]{64}$/u)

export type SignInFetch = (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>

export async function withPersonalMcpToken<T>(
  serverUrl: string,
  login: string,
  password: string,
  signal: AbortSignal,
  accept: (token: string, retain: () => void) => Promise<UiOutcome<T>>,
  fetchImpl: SignInFetch = fetch,
): Promise<UiOutcome<T>> {
  const base = `${serverUrl}/api/v1`
  const send = (path: string, body: unknown, session?: string, requestSignal = signal) => fetchImpl(`${base}${path}`, {
    method: 'POST',
    headers: {
      origin: new URL(serverUrl).origin,
      'content-type': 'application/json',
      ...(session === undefined ? { 'x-doca-client': 'mobile' } : { authorization: `Bearer ${session}` }),
    },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: requestSignal,
  })
  let session: string | undefined
  let service: { id: string; revision: number } | undefined
  let accepted = false
  try {
    signal.throwIfAborted()
    const response = await send('/auth/login', { login, password })
    if (response.status === 401) return connectionFailure('unauthorized', 'The username or password was not accepted.')
    if (response.status === 429) return connectionFailure('busy', 'Doca is limiting sign-in attempts. Try again later.')
    if (!response.ok) return connectionFailure('unreachable', 'Could not sign in to this Doca site.')
    const signedIn = sessionBody.safeParse(await response.json())
    if (signedIn.success && signedIn.data.status === 'pending') return connectionFailure('pending', 'This account is awaiting approval.')
    session = signedIn.success ? signedIn.data.sessionToken : undefined
    if (session === undefined) return connectionFailure('unsupported', 'This site did not return a Doca login session.')

    // Rotating an existing service here would invalidate the active connection before verification.
    signal.throwIfAborted()
    const created = await send('/me/mcp-services', {
      name: 'DeepSeek Harness', enabled: true, grantMode: 'all', toolIds: [], skillIds: [], expiresAt: null,
    }, session)
    if (!created.ok) return connectionFailure('rejected', 'Doca did not create a personal MCP service.')
    const issued = serviceBody.safeParse(await created.json())
    if (!issued.success) return connectionFailure('unsupported', 'This site did not return a Doca MCP credential.')
    service = issued.data.service
    const token = mcpToken.safeParse(issued.data.token)
    if (!token.success) return connectionFailure('unsupported', 'This site did not return a Doca MCP credential.')
    signal.throwIfAborted()
    const result = await accept(token.data, () => { accepted = true })
    if (result.ok) accepted = true
    return result
  } catch {
    return signal.aborted ? abortedFailure(signal) : connectionFailure('unreachable', 'Could not connect to this Doca site.')
  } finally {
    if (session !== undefined) {
      const cleanup = AbortSignal.timeout(3_000)
      if (!accepted && service !== undefined) {
        await send(`/me/mcp-services/${service.id}/revoke`, { revision: service.revision }, session, cleanup).catch(() => {})
      }
      await send('/auth/logout', {}, session, cleanup).catch(() => {})
    }
  }
}

/** A sign-in deadline that ran out is not a cancellation by the user. */
export function abortedFailure(signal: AbortSignal) {
  const expired = (signal.reason as { name?: string } | undefined)?.name === 'TimeoutError'
  return expired
    ? connectionFailure('unreachable', 'Doca did not answer in time.')
    : connectionFailure('cancelled', 'The connection attempt was cancelled.')
}

export function connectionFailure(code: string, message: string) {
  return { ok: false as const, error: { code: `doca/${code}`, message } }
}
