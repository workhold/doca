import { createHash } from 'node:crypto'
import type { ConfirmationMode } from './gate/gate.js'
import z from '@deepseek-ai/schemastery'

/**
 * Plugin configuration. Every field is hot-reloadable: DSH re-runs `apply`
 * with a fresh instance when the user changes settings, so no field needs
 * extra invalidation logic here.
 */
export interface DocaPluginConfig {
  /** Doca site URL, normalized before use. Empty means unconfigured. */
  serverUrl: string
  /** Credential reference holding the Doca access token. */
  tokenRef: string
  /** MCP server name registered into DSH; model-visible tool names derive from it. */
  serverName: string
  /** Company service: operate as this Doca user. Empty for personal service. */
  userId?: string
  confirmation: ConfirmationMode
  toolCallTimeoutMs: number
  interfaceEnabled: boolean
  showGuideEntry: boolean
  openInBrowserTab: boolean
  downloadDir: string
}

export const DEFAULT_CONFIG: Omit<DocaPluginConfig, 'userId'> & { userId?: string } = {
  serverUrl: '',
  tokenRef: 'DOCA_MCP_TOKEN',
  serverName: 'doca',
  userId: undefined,
  confirmation: 'structural',
  toolCallTimeoutMs: 600_000,
  interfaceEnabled: true,
  showGuideEntry: true,
  openInBrowserTab: true,
  downloadDir: './doca-downloads',
}

export type NormalizeResult = { ok: true; url: string } | { ok: false; reason: string }

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/**
 * Normalize a user-supplied site address: add the scheme, require HTTPS
 * (loopback may use HTTP), drop the trailing slash.
 */
export function normalizeServerUrl(input: string): NormalizeResult {
  const trimmed = input.trim()
  if (trimmed === '') return { ok: false, reason: 'empty' }
  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`
  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    return { ok: false, reason: 'invalid-url' }
  }
  if (url.protocol === 'https:') {
    // fall through to normalization
  } else if (url.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(url.hostname.toLowerCase())) {
    // loopback HTTP allowed
  } else {
    return { ok: false, reason: 'insecure' }
  }
  const base = `${url.protocol}//${url.host}${url.pathname === '/' ? '' : url.pathname}`
  return { ok: true, url: base.replace(/\/+$/, '') }
}

export interface ConnectionPair {
  serverUrl: string
  tokenRef: string
}

const MANAGED_PREFIX = 'DOCA_MCP_SITE_'

export function siteCredentialPrefix(serverUrl: string): string {
  return `${MANAGED_PREFIX}${createHash('sha256').update(serverUrl).digest('hex').slice(0, 32)}_`
}

export function matchesCredentialSite({ serverUrl, tokenRef }: ConnectionPair): boolean {
  if (!tokenRef.startsWith(MANAGED_PREFIX)) return true
  const prefix = siteCredentialPrefix(serverUrl)
  return tokenRef.startsWith(prefix) && /^[a-f0-9]{16}$/u.test(tokenRef.slice(prefix.length))
}

export type ValidateResult = { ok: true; config: DocaPluginConfig } | { ok: false; reason: string }

/**
 * Harness credential-reference grammar (`packages/credentials/credentials`:
 * a POSIX environment-variable name; the store applies no length bound).
 */
export const CREDENTIAL_REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/
const UUID_CORE = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
const UUID_PATTERN = new RegExp(`^${UUID_CORE}$`)
/** The schema form: empty (personal service) or a UUID. */
const USER_ID_PATTERN = new RegExp(`^(?:${UUID_CORE})?$`)
const TOOL_CALL_TIMEOUT_MIN_MS = 1000
const TOOL_CALL_TIMEOUT_MAX_MS = 2_147_483_647
/**
 * A relative directory: not POSIX-absolute, not home-prefixed, and not a
 * Windows root either (a drive prefix or a leading backslash), which a POSIX
 * host would otherwise accept as a file name and only refuse much later as a
 * path outside the workspace. No parent traversal.
 */
const RELATIVE_DIRECTORY_PATTERN = /^(?!\/)(?!\\)(?![A-Za-z]:)(?!~)(?:(?!\.\.)[\s\S])*$/

export function validateConfig(input: Partial<DocaPluginConfig>): ValidateResult {
  const merged: DocaPluginConfig = { ...DEFAULT_CONFIG, ...input }

  if (merged.serverUrl !== '') {
    const normalized = normalizeServerUrl(merged.serverUrl)
    if (!normalized.ok) return { ok: false, reason: `serverUrl: ${normalized.reason}` }
    merged.serverUrl = normalized.url
  }
  if (!CREDENTIAL_REF_PATTERN.test(merged.tokenRef)) {
    return { ok: false, reason: `tokenRef: must match ${CREDENTIAL_REF_PATTERN}` }
  }
  if (!SERVER_NAME_PATTERN.test(merged.serverName)) {
    return { ok: false, reason: 'serverName: must match [A-Za-z0-9_-]{1,32}' }
  }
  if (merged.userId !== undefined && merged.userId !== '' && !UUID_PATTERN.test(merged.userId)) {
    return { ok: false, reason: 'userId: must be a UUID when set' }
  }
  if (!['structural', 'write', 'none'].includes(merged.confirmation)) {
    return { ok: false, reason: 'confirmation: must be structural | write | none' }
  }
  if (!Number.isInteger(merged.toolCallTimeoutMs) || merged.toolCallTimeoutMs < TOOL_CALL_TIMEOUT_MIN_MS || merged.toolCallTimeoutMs > TOOL_CALL_TIMEOUT_MAX_MS) {
    return { ok: false, reason: `toolCallTimeoutMs: integer between ${TOOL_CALL_TIMEOUT_MIN_MS} and ${TOOL_CALL_TIMEOUT_MAX_MS}` }
  }
  if (!RELATIVE_DIRECTORY_PATTERN.test(merged.downloadDir)) {
    return { ok: false, reason: 'downloadDir: must be a relative path inside the workspace' }
  }
  return { ok: true, config: merged }
}

/**
 * Schemastery schema Cordis validates before `apply`. Settings changes reload
 * the plugin instance, so fields stay plain values rather than volatile wrappers.
 * Every constraint mirrors `validateConfig` so a row Cordis accepts also loads.
 * Descriptions are English only: DSH does not resolve a schema description
 * by language, so a locale map would not reach the reader.
 */
export const ConfigSchema = z.object({
  serverUrl: z.string().role('url').default(DEFAULT_CONFIG.serverUrl).description('Doca site address (HTTPS; localhost may use HTTP)'),
  tokenRef: z.string().pattern(CREDENTIAL_REF_PATTERN).default(DEFAULT_CONFIG.tokenRef).description('Name that refers to the access token in the Harness credential store'),
  serverName: z.string().pattern(SERVER_NAME_PATTERN).default(DEFAULT_CONFIG.serverName).description('Name of the MCP server registered in DSH'),
  userId: z.string().pattern(USER_ID_PATTERN).default('').description('User ID on a company service (leave empty for a personal service)'),
  confirmation: z.union(['structural', 'write', 'none']).default(DEFAULT_CONFIG.confirmation).description('Confirmation before changes: structural (creates, moves and deletes), write (every write), none (no confirmation)'),
  toolCallTimeoutMs: z.number().step(1).min(TOOL_CALL_TIMEOUT_MIN_MS).max(TOOL_CALL_TIMEOUT_MAX_MS).default(DEFAULT_CONFIG.toolCallTimeoutMs).description('Longest wait for one assistant operation, in milliseconds'),
  interfaceEnabled: z.boolean().default(DEFAULT_CONFIG.interfaceEnabled).description('Allow viewing documents and searching in the DSH interface'),
  showGuideEntry: z.boolean().default(DEFAULT_CONFIG.showGuideEntry).description('Show the Doca entry on the start page'),
  openInBrowserTab: z.boolean().default(DEFAULT_CONFIG.openInBrowserTab).description("Open spreadsheets, presentations and canvases in the right sidebar's Browser tab"),
  downloadDir: z.string().pattern(RELATIVE_DIRECTORY_PATTERN).default(DEFAULT_CONFIG.downloadDir).description('Download directory, relative to the workspace'),
})
