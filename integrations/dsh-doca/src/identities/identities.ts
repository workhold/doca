import { randomUUID } from 'node:crypto'

/**
 * Persistent Doca site identities for the DSH UI. The list lives in the
 * Harness credential store under a dedicated reference — host-managed storage
 * that survives restarts, following the same seam the connection module uses
 * for MCP tokens. The ACTIVE connection remains the plugin config row
 * (`serverUrl` + `tokenRef`, edited through the ConfigEditor exactly as the
 * connection flow does); the list records which identity that row was last
 * applied from.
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

// Harness credential refs must match /^[A-Za-z_][A-Za-z0-9_]*$/ — no hyphens.
export const IDENTITIES_REF = 'DOCA_IDENTITIES'
export const WEB_PASSWORD_PREFIX = 'DOCA_WEB_'

export function webPasswordRef(identityId: string): string {
  return `${WEB_PASSWORD_PREFIX}${identityId.replace(/-/g, '')}`
}

function parseState(raw: string | undefined): IdentityState | undefined {
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw) as Partial<IdentityState>
    if (!Array.isArray(parsed.identities)) return undefined
    const identities = parsed.identities.filter(
      (item): item is DocaIdentity =>
        typeof item?.id === 'string' && typeof item?.serverUrl === 'string' && typeof item?.tokenRef === 'string',
    )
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

/**
 * Read the identity state. When nothing is stored yet, a legacy config row
 * with a real connection migrates into one synthesized identity (默认站点)
 * and the state is persisted — re-entrant afterwards.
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
    name: '默认站点',
    serverUrl: legacy.serverUrl,
    username: '',
    tokenRef: legacy.tokenRef,
    passwordRef: '',
  }
  const state: IdentityState = { identities: [identity], activeId: identity.id }
  await credentials.set(IDENTITIES_REF, JSON.stringify(state)).catch(() => {})
  return state
}

export async function saveIdentities(credentials: IdentityCredentials, state: IdentityState): Promise<void> {
  try {
    await credentials.set(IDENTITIES_REF, JSON.stringify(state))
  } catch (error) {
    // The credential store validates ref names; a failure here must not take
    // the activation down.
    throw error instanceof Error ? error : new Error(String(error))
  }
}

/**
 * Upsert one identity. When `password` is a non-empty string it is stored in
 * the credential store and referenced from the identity. Returns the stored
 * state (including the minted id for new identities).
 */
export async function upsertIdentity(
  credentials: IdentityCredentials,
  state: IdentityState,
  input: { id?: string; name: string; serverUrl: string; username: string; tokenRef: string; password?: string },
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
  const rest = state.identities.filter(item => item.id !== id)
  const identities = [...rest, identity]
  const next: IdentityState = {
    identities,
    ...(state.activeId !== undefined
      ? { activeId: state.activeId }
      : state.identities.length === 0 ? { activeId: id } : {}),
  }
  if (input.password !== undefined && input.password !== '') {
    await credentials.set(identity.passwordRef, input.password).catch(() => {})
  }
  await saveIdentities(credentials, next)
  return next
}

/**
 * Delete an identity. The website password is always removed; the MCP token
 * is removed only when the identity is not the one the active connection is
 * using (matched by tokenRef against `activeConnectionTokenRef`).
 */
export async function deleteIdentity(
  credentials: IdentityCredentials,
  state: IdentityState,
  id: string,
  activeConnectionTokenRef: string | undefined,
): Promise<IdentityState> {
  const identity = state.identities.find(item => item.id === id)
  if (identity === undefined) return state
  const next: IdentityState = {
    identities: state.identities.filter(item => item.id !== id),
    ...(state.activeId === id ? {} : { activeId: state.activeId }),
  }
  await credentials.unset(identity.passwordRef).catch(() => {})
  const tokenInUse = activeConnectionTokenRef !== undefined && identity.tokenRef === activeConnectionTokenRef
  if (!tokenInUse) await credentials.unset(identity.tokenRef).catch(() => {})
  await saveIdentities(credentials, next)
  return next
}


export interface IdentityEditor {
  edit(entry: { readonly options: { readonly id: string } }, change: (current: Record<string, unknown>) => Record<string, unknown>): Promise<void>
}

/**
 * Apply a stored identity as the active connection: an atomic config edit
 * (conflict-checked like the connection flow) followed by updating the
 * stored active marker. The plugin hot-reloads on the config change, which
 * reconnects to the identity's site with its stored token.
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
  // Persist the active marker BEFORE the config commit: the commit hot-reloads
  // the plugin, and the blob must already be consistent when the new instance
  // reads it.
  await saveIdentities(credentials, { identities: state.identities, activeId: id })
  await editor.edit(entry, current => {
    void current
    return { ...current, serverUrl: identity.serverUrl, tokenRef: identity.tokenRef }
  })
  return true
}

/**
 * Record the site a successful sign-in just connected to. Reads the committed
 * tokenRef from the config row (`current`) and upserts the identity for that
 * site, so later switches reuse the stored token without a new sign-in. The
 * recorded identity also becomes the active one: the config row IS the active
 * connection, and websiteLoginInfo (auto-relogin) reads credentials for the
 * identity the row points at.
 */
export async function saveIdentityFromSignIn(
  credentials: IdentityCredentials,
  committedTokenRef: string,
  input: { name?: string; serverUrl: string; username: string; password?: string },
): Promise<IdentityState> {
  const state = await loadIdentities(credentials, undefined)
  const existing = state.identities.find(item => item.serverUrl === input.serverUrl)
  const next = await upsertIdentity(credentials, state, {
    id: existing?.id,
    name: input.name !== undefined && input.name !== '' ? input.name : existing?.name ?? hostNameOf(input.serverUrl),
    serverUrl: input.serverUrl,
    username: input.username,
    tokenRef: committedTokenRef,
    ...(input.password !== undefined ? { password: input.password } : {}),
  })
  const saved = next.identities.find(item => item.serverUrl === input.serverUrl)
  if (saved === undefined || next.activeId === saved.id) return next
  const withActive: IdentityState = { identities: next.identities, activeId: saved.id }
  await saveIdentities(credentials, withActive)
  return withActive
}

function hostNameOf(serverUrl: string): string {
  try { return new URL(serverUrl).host } catch { return serverUrl }
}
