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

const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/
const CREDENTIAL_REF_PATTERN = /^[\w.-]{1,64}$/
const UUID_PATTERN = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/

export function validateConfig(input: Partial<DocaPluginConfig>): ValidateResult {
  const merged: DocaPluginConfig = { ...DEFAULT_CONFIG, ...input }

  if (merged.serverUrl !== '') {
    const normalized = normalizeServerUrl(merged.serverUrl)
    if (!normalized.ok) return { ok: false, reason: `serverUrl: ${normalized.reason}` }
    merged.serverUrl = normalized.url
  }
  if (!CREDENTIAL_REF_PATTERN.test(merged.tokenRef)) {
    return { ok: false, reason: 'tokenRef: must match [\\w.-]{1,64}' }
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
  if (!Number.isInteger(merged.toolCallTimeoutMs) || merged.toolCallTimeoutMs < 1000 || merged.toolCallTimeoutMs > 2_147_483_647) {
    return { ok: false, reason: 'toolCallTimeoutMs: integer between 1000 and 2147483647' }
  }
  if (merged.downloadDir.includes('..') || merged.downloadDir.startsWith('/')) {
    return { ok: false, reason: 'downloadDir: must be a relative path inside the workspace' }
  }
  return { ok: true, config: merged }
}

/**
 * Schemastery schema Cordis validates before `apply`. Settings changes reload
 * the plugin instance, so fields stay plain values rather than volatile wrappers.
 */
export const ConfigSchema = z.object({
  serverUrl: z.string().role('url').default(DEFAULT_CONFIG.serverUrl).description('Doca 站点地址（https，本机回环可用 http）'),
  tokenRef: z.string().default(DEFAULT_CONFIG.tokenRef).description('访问令牌在 DSH 凭据里的引用名'),
  serverName: z.string().default(DEFAULT_CONFIG.serverName).description('注册的 MCP 服务名'),
  userId: z.string().default('').description('公司服务的用户 ID（个人服务留空）'),
  confirmation: z.union(['structural', 'write', 'none']).default(DEFAULT_CONFIG.confirmation).description('写操作确认：structural=结构操作前 / write=每次写入前 / none=不确认'),
  toolCallTimeoutMs: z.number().default(DEFAULT_CONFIG.toolCallTimeoutMs).description('单次助手操作最长等待（毫秒）'),
  interfaceEnabled: z.boolean().default(DEFAULT_CONFIG.interfaceEnabled).description('允许在 DSH 界面里查看文档和搜索'),
  showGuideEntry: z.boolean().default(DEFAULT_CONFIG.showGuideEntry).description('在开始页显示 Doca 入口'),
  openInBrowserTab: z.boolean().default(DEFAULT_CONFIG.openInBrowserTab).description('表格、演示、画板在侧栏浏览器里打开'),
  downloadDir: z.string().default(DEFAULT_CONFIG.downloadDir).description('下载目录（工作区内相对路径）'),
})
