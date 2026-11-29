import { randomUUID } from 'node:crypto'
import { CREDENTIAL_REF_PATTERN, normalizeServerUrl } from '../config.js'

/**
 * Persistent Doca site identities for the DSH UI. The list lives in the Harness
 * credential store under one dedicated reference: host-managed storage that
 * survives restarts, the same seam the connection module uses for MCP tokens.
 * The ACTIVE connection remains the plugin config row (`serverUrl` + `tokenRef`,
 * edited through the ConfigEditor exactly as the connection flow does); the list
 * records which identity that row was last applied from.
 */

export interface DocaIdentity {
  /** Stable identity id (uuid). */
  readonly id: string
  /** User-facing display name. */
  readonly name: string
  /** Normalized site URL. */
  readonly serverUrl: string
  /** Website login username (prefill + auto-relogin). */
  readonly username: string
  /** Credential reference holding this identity's MCP token. */
  readonly tokenRef: string
  /** Credential reference holding this identity's website password ('' = none). */
  readonly passwordRef: string
}

export interface IdentityState {
  readonly identities: readonly DocaIdentity[]
  readonly activeId?: string
}

export interface IdentityCredentials {
  resolve(ref: string): Promise<{ value: string; source: string } | undefined>
  set(ref: string, value: string): Promise<void>
  unset(ref: string): Promise<void>
}

export { CREDENTIAL_REF_PATTERN }
export const IDENTITIES_REF = 'DOCA_IDENTITIES'
export const WEB_PASSWORD_PREFIX = 'DOCA_WEB_'
/** Prefix of the MCP tokens this plugin mints; a reference without it belongs to the user and is never removed here. */
const MANAGED_TOKEN_PREFIX = 'DOCA_MCP_SITE_'

export function webPasswordRef(identityId: string): string {
  return `${WEB_PASSWORD_PREFIX}${identityId.replace(/-/g, '')}`
}

// The grammar every Harness credential-store reference must match (see config.ts):
// a reference outside it is rejected when the store is validated at the next
// start-up, and that refusal takes the whole app down.
function assertCredentialRef(ref: string): void {
  if (!CREDENTIAL_REF_PATTERN.test(ref)) throw new Error(`Invalid credential reference: ${ref}`)
}

/** The credential store with the reference grammar enforced in front of every write. */
export function guardedCredentials(credentials: IdentityCredentials): IdentityCredentials {
  return {
    resolve: ref => credentials.resolve(ref),
    async set(ref, value) {
      assertCredentialRef(ref)
      await credentials.set(ref, value)
    },
    async unset(ref) {
      assertCredentialRef(ref)
      await credentials.unset(ref)
    },
  }
}

/** Two addresses name the same site when they normalize to the same URL. */
export function sameSite(left: string, right: string): boolean {
  const a = normalizeServerUrl(left)
  const b = normalizeServerUrl(right)
  return a.ok && b.ok && a.url === b.url
}

function parseState(raw: string | undefined): IdentityState | undefined {
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw) as Partial<IdentityState>
    if (!Array.isArray(parsed.identities)) return undefined
    const identities = parsed.identities.flatMap((item): DocaIdentity[] => {
      if (typeof item?.id !== 'string' || typeof item.serverUrl !== 'string' || typeof item.tokenRef !== 'string') return []
      return [{
        id: item.id,
        name: typeof item.name === 'string' ? item.name : '',
        serverUrl: item.serverUrl,
        username: typeof item.username === 'string' ? item.username : '',
        tokenRef: item.tokenRef,
        passwordRef: typeof item.passwordRef === 'string' ? item.passwordRef : '',
      }]
    })
    return {
      identities,
      ...(typeof parsed.activeId === 'string' ? { activeId: parsed.activeId } : {}),
    }
  } catch {
    return undefined
  }
}

/** Legacy single connection carried by the plugin config row, if any. */
export interface LegacyConnection {
  serverUrl: string
  tokenRef: string
}

/** The migration write in flight, shared by every caller: two first reads must not synthesize two identities. */
let migrating: Promise<void> | undefined

/**
 * Read the identity state. When nothing is stored yet, a legacy config row
 * with a real connection migrates into one synthesized identity and the state
 * is persisted. The write is repeated until it succeeds, so the step is
 * re-entrant; concurrent first reads share one migration.
 */
export async function loadIdentities(
  credentials: IdentityCredentials,
  legacy: LegacyConnection | undefined,
): Promise<IdentityState> {
  const stored = parseState((await credentials.resolve(IDENTITIES_REF).catch(() => undefined))?.value)
  if (stored !== undefined) return stored
  if (!legacy || !legacy.serverUrl || !legacy.tokenRef) return { identities: [] }
  const identity: DocaIdentity = {
    id: randomUUID(),
    name: 'Default site',
    serverUrl: legacy.serverUrl,
    username: '',
    tokenRef: legacy.tokenRef,
    passwordRef: '',
  }
  const state: IdentityState = { identities: [identity], activeId: identity.id }
  migrating ??= credentials.set(IDENTITIES_REF, JSON.stringify(state))
    .catch(() => {})
    .finally(() => { migrating = undefined })
  await migrating
  return state
}

export async function saveIdentities(credentials: IdentityCredentials, state: IdentityState): Promise<void> {
  await credentials.set(IDENTITIES_REF, JSON.stringify(state))
}

export interface IdentityInput {
  id?: string
  name: string
  serverUrl: string
  username: string
  tokenRef: string
  password?: string
}

/**
 * Upsert one identity. A non-empty `password` is stored under the identity's
 * password reference. Returns the stored state, including the minted id of a new
 * identity. `inUseTokenRef` is the token reference the active connection runs on:
 * it is never removed, even when the upsert replaces it. With `makeActive` the
 * saved identity becomes the active one, whatever the state said before.
 */
export async function upsertIdentity(
  credentials: IdentityCredentials,
  state: IdentityState,
  input: IdentityInput,
  inUseTokenRef?: string,
  makeActive = false,
): Promise<IdentityState> {
  const id = input.id !== undefined && input.id !== '' ? input.id : randomUUID()
  const existing = input.id !== undefined && input.id !== ''
    ? state.identities.find(item => item.id === input.id)
    : undefined
  const passwordRef = existing?.passwordRef !== undefined && existing.passwordRef !== ''
    ? existing.passwordRef
    : webPasswordRef(id)
  const identity: DocaIdentity = {
    id,
    name: input.name,
    serverUrl: input.serverUrl,
    username: input.username,
    tokenRef: input.tokenRef,
    passwordRef,
  }
  const identities = [...state.identities.filter(item => item.id !== id), identity]
  const first = state.identities.length === 0
  const next: IdentityState = {
    identities,
    ...(makeActive || (state.activeId === undefined && first)
      ? { activeId: id }
      : state.activeId !== undefined ? { activeId: state.activeId } : {}),
  }
  if (input.password !== undefined && input.password !== '') {
    // A password that cannot be stored fails the whole save: an identity whose
    // stored password is missing would stop signing in after the next restart,
    // with nothing to show for it.
    await credentials.set(passwordRef, input.password)
  }
  await saveIdentities(credentials, next)
  // The token this plugin minted for the identity before is dropped once the
  // config row and every other identity have let go of it.
  if (existing !== undefined && existing.tokenRef !== identity.tokenRef
    && existing.tokenRef.startsWith(MANAGED_TOKEN_PREFIX) && existing.tokenRef !== inUseTokenRef
    && !identities.some(item => item.tokenRef === existing.tokenRef)) {
    await credentials.unset(existing.tokenRef).catch(() => {})
  }
  return next
}

/**
 * Delete an identity. Its website password is always removed. Its MCP token is
 * removed only when this plugin minted it, no remaining identity refers to it,
 * and it is not the one the active connection runs on (`activeConnectionTokenRef`).
 */
export async function deleteIdentity(
  credentials: IdentityCredentials,
  state: IdentityState,
  id: string,
  activeConnectionTokenRef: string | undefined,
): Promise<IdentityState> {
  const identity = state.identities.find(item => item.id === id)
  if (identity === undefined) return state
  const remaining = state.identities.filter(item => item.id !== id)
  const next: IdentityState = {
    identities: remaining,
    ...(state.activeId === id ? {} : { activeId: state.activeId }),
  }
  // The list is written first: if that fails the identity is still listed with
  // its references intact, instead of listed with credentials that are gone.
  await saveIdentities(credentials, next)
  if (identity.passwordRef !== '') await credentials.unset(identity.passwordRef).catch(() => {})
  const tokenInUse = activeConnectionTokenRef !== undefined && identity.tokenRef === activeConnectionTokenRef
  const tokenShared = remaining.some(item => item.tokenRef === identity.tokenRef)
  if (!tokenInUse && !tokenShared && identity.tokenRef.startsWith(MANAGED_TOKEN_PREFIX)) {
    await credentials.unset(identity.tokenRef).catch(() => {})
  }
  return next
}

export interface IdentityEditor {
  edit(entry: { readonly options: { readonly id: string } }, change: (current: Record<string, unknown>) => Record<string, unknown>): Promise<void>
}

/**
 * Apply a stored identity as the active connection: the stored active marker, then
 * one config edit that writes the identity's address and token reference over the
 * row's. The edit goes through the editor's own conflict detection (a row
 * overridden by a home patch or changed underneath is refused); an explicit
 * select does not compare against the previous pair, because replacing it is its
 * purpose. The plugin hot-reloads on the config change, which reconnects to the
 * identity's site with its stored token. When the edit is refused the marker is
 * put back, so a refused switch leaves both the row and the stored list as they
 * were.
 */
export async function selectIdentity(
  credentials: IdentityCredentials,
  editor: IdentityEditor,
  entry: { readonly options: { readonly id: string } },
  state: IdentityState,
  id: string,
): Promise<boolean> {
  const identity = state.identities.find(item => item.id === id)
  if (identity === undefined) return false
  // The marker is written first: the commit hot-reloads the plugin, and the new
  // instance must already see a consistent state when it reads.
  await saveIdentities(credentials, { identities: state.identities, activeId: id })
  try {
    await editor.edit(entry, current => ({ ...current, serverUrl: identity.serverUrl, tokenRef: identity.tokenRef }))
  } catch (error) {
    await restoreActiveMarker(credentials, state.activeId)
    throw error
  }
  return true
}

/**
 * Put the active marker back after a refused commit. Only the marker is
 * rewritten: the list as it is now stays, so an identity saved or removed in the
 * meantime is not clobbered. A failed restore is reported, not hidden.
 */
async function restoreActiveMarker(credentials: IdentityCredentials, activeId: string | undefined): Promise<void> {
  try {
    const current = parseState((await credentials.resolve(IDENTITIES_REF))?.value)
    if (current === undefined || current.activeId === activeId) return
    await saveIdentities(credentials, activeId === undefined ? { identities: current.identities } : { identities: current.identities, activeId })
  } catch (restoreError) {
    throw new Error('The switch was refused and the stored active marker could not be put back.', { cause: restoreError })
  }
}

/**
 * Record the site a successful sign-in just connected to. The site address is
 * normalized the way the config row stores it, so it matches the identity a
 * migration created for the same site. `committedTokenRef` is the token reference
 * the config row now holds; the recorded identity becomes the active one, because
 * the row is the active connection.
 */
export async function saveIdentityFromSignIn(
  credentials: IdentityCredentials,
  committedTokenRef: string,
  input: { name?: string; serverUrl: string; username: string; password?: string },
  inUseTokenRef?: string,
): Promise<IdentityState> {
  const state = await loadIdentities(credentials, undefined)
  const normalized = normalizeServerUrl(input.serverUrl)
  const serverUrl = normalized.ok ? normalized.url : input.serverUrl
  const existing = state.identities.find(item => sameSite(item.serverUrl, serverUrl))
  // The row now points at this identity, so it becomes the active one, in the
  // same single write that records it.
  const next = await upsertIdentity(credentials, state, {
    id: existing?.id,
    name: input.name !== undefined && input.name !== '' ? input.name : existing?.name ?? hostNameOf(serverUrl),
    serverUrl,
    username: input.username,
    tokenRef: committedTokenRef,
    ...(input.password !== undefined ? { password: input.password } : {}),
  }, inUseTokenRef, true)
  return next
}

function hostNameOf(serverUrl: string): string {
  try { return new URL(serverUrl).host } catch { return serverUrl }
}
