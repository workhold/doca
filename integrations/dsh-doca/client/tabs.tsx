import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  Button, Input, StateDot, Tooltip,
  IconChevronLeftOutlineRegular, IconDeliverDocRegular, IconGlobeOutlineRegular,
  IconCloseOutlineRegular, IconPanelLeftOutlineRegular, IconPlusOutlineRegular, IconRefreshOutlineRegular,
  IconSettingsOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type en from '../locale/en.json'
import type { SignInInput } from '../src/account/connection.js'
import type { LedgerEntry } from '../src/ledger/ledger.js'
import type { UiConnectionState, UiOutcome } from '../src/queries/service.js'
import type { DocumentView, ImageContent, SearchPage } from '../src/reading/reading.js'
import { isDocumentRoute, isSiteAddress, isSiteRoute, siteKeyOf, websiteUrl } from './site-address.js'

export { websiteUrl } from './site-address.js'

const DOCUMENT_ADDRESS = 'dsh-resource://doca-document/'
const FORMATS = {
  rich_text: 'doca.format.rich_text', markdown: 'doca.format.markdown', spreadsheet: 'doca.format.spreadsheet',
  presentation: 'doca.format.presentation', canvas: 'doca.format.canvas',
} as const
type DocaKey = keyof typeof en
type DocaTranslate = (key: DocaKey, params?: Record<string, string | number>) => string
export type BrowserTab = (kind: 'browser', options: { params: { url: string } }) => void

/** Legacy pre-identity credentials, migrated into the identity store on use. */
interface LegacyWebLogin {
  login: string
  password: string
}
const LEGACY_WEB_LOGIN_KEY = 'doca.dsh-web-login'
function readLegacyWebLogin(): LegacyWebLogin | undefined {
  try {
    const raw = localStorage.getItem(LEGACY_WEB_LOGIN_KEY)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Partial<LegacyWebLogin>
    if (typeof parsed.login === 'string' && typeof parsed.password === 'string' && parsed.login && parsed.password) {
      return { login: parsed.login, password: parsed.password }
    }
    return undefined
  } catch { return undefined }
}
function clearLegacyWebLogin(): void {
  try { localStorage.removeItem(LEGACY_WEB_LOGIN_KEY) } catch {}
}

/** Hand-written shape of the desktop browser lease bridge exposed on `dshDesktop`. */
export interface PanelDesktopBridge {
  acquire: (workspace: string) => Promise<{ lease: string; partition: string }>
  release: (lease: string) => Promise<void>
  onOpenRequested: (lease: string, listener: (url: string) => void) => () => void
}

interface PanelWebviewElement extends HTMLElement {
  loadURL(url: string): Promise<void>
  getURL(): string
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>
}

export interface UiIdentityState {
  identities: readonly { id: string; name: string; serverUrl: string; username: string; active?: boolean }[]
  activeId?: string
}

interface DocaTabProps {
  sessionId: string
  useTabInfo: () => {
    tab: {
      navigation: { address: string }
      signal: AbortSignal
      actions: {
        openResource(address: string): void
        openTab: BrowserTab
        bindCommands(commands: { refresh: () => void }): () => void
      }
    }
  }
  doca: DocRemote
  t: DocaTranslate
  canOpenSidebarBrowser: boolean
  openInPanel?: () => void
  desktop?: PanelDesktopBridge
  /** Subscribes a listener for pages handed over from the main-column view. */
  onSidebarHandoff?: (listener: (url: string) => void) => () => void
  /** Opens a URL the embedded site must not host (another origin, or a page of the site that is not one of its routes) outside the guest. */
  openInBrowser?: (url: string) => void
  /** Shows the plugin's site view; a reading tab goes there when the website session is gone. */
  openSiteView?: () => void
  resolveWorkspaceFor?: (sessionId: string, signal: AbortSignal) => Promise<string | undefined>
  resolveUrl?: (signal: AbortSignal) => Promise<SiteUrlResult>
  noteUrl?: (url: string) => void
  initialUrl?: () => string | undefined
  currentSite?: () => string
}

export interface DocRemote {
  status: (signal?: AbortSignal) => Promise<UiOutcome<UiConnectionState>>
  refresh: (signal?: AbortSignal) => Promise<UiOutcome<UiConnectionState>>
  search: (args: { query: string }, signal?: AbortSignal) => Promise<UiOutcome<SearchPage>>
  document: (args: { resourceId: string }, signal?: AbortSignal) => Promise<UiOutcome<DocumentView>>
  canvasImage: (args: { resourceId: string }, signal?: AbortSignal) => Promise<UiOutcome<ImageContent>>
  ledger: (args: { sessionId: string }, signal?: AbortSignal) => Promise<UiOutcome<readonly LedgerEntry[]>>
  signIn: (args: SignInInput, signal?: AbortSignal) => Promise<UiOutcome<{ connected: true }>>
  identitiesList: (signal?: AbortSignal) => Promise<UiOutcome<UiIdentityState>>
  identitiesSave: (args: { name?: string; username: string; password?: string }, signal?: AbortSignal) => Promise<UiOutcome<UiIdentityState>>
  identitiesRemove: (args: { id: string }, signal?: AbortSignal) => Promise<UiOutcome<UiIdentityState>>
  identitiesSelect: (args: { id: string }, signal?: AbortSignal) => Promise<UiOutcome<{ connected: true }>>
  websiteLoginInfo: (args: { id?: string }, signal?: AbortSignal) => Promise<UiOutcome<{ username: string; password: string; mcpToken: string; serverUrl: string }>>
}

function useRequest<T>(task: (signal: AbortSignal) => Promise<T>, key: unknown, outer?: AbortSignal, delay = 0) {
  const [generation, setGeneration] = useState(0)
  const [settled, setSettled] = useState<{ key: unknown; generation: number; value?: T; failed?: true }>()
  const latest = useRef(task)
  latest.current = task
  useEffect(() => {
    const run = new AbortController()
    const signal = outer === undefined ? run.signal : AbortSignal.any([run.signal, outer])
    const execute = async () => {
      if (signal.aborted) return
      try {
        const value = await latest.current(signal)
        if (!signal.aborted) setSettled({ key, generation, value })
      } catch {
        if (!signal.aborted) setSettled({ key, generation, failed: true })
      }
    }
    const timer = delay ? setTimeout(() => void execute(), delay) : undefined
    if (!delay) void execute()
    return () => { clearTimeout(timer); run.abort() }
  }, [key, generation, outer, delay])
  const current = settled && settled.key === key && settled.generation === generation ? settled : undefined
  return { loading: current === undefined, value: current?.value, reload: () => setGeneration(n => n + 1) }
}

function errorText(t: DocaTranslate, code?: string) {
  const key = code?.startsWith('doca/') ? `doca.error.${code.slice(5)}` : 'doca.error.unknown'
  const translated = t(key as DocaKey)
  return translated === key ? t('doca.error.unknown') : translated
}

function Notice({ t, title, code, retry, action }: {
  t: DocaTranslate; title: string; code?: string; retry?: () => void
  /** A second way out, named by the caller (the identity surface for a site that cannot be reached). */
  action?: { label: string; run: () => void }
}) {
  return <div className="doca-notice" role="alert">
    <h3>{title}</h3>
    <p>{errorText(t, code)}</p>
    {(retry || action) && <div className="doca-notice-actions">
      {retry && <Button size="sm" variant="outline" onClick={retry}>{t('doca.tab.document.retry')}</Button>}
      {action && <Button size="sm" variant="outline" onClick={action.run}>{action.label}</Button>}
    </div>}
  </div>
}

function Loading({ text, list = false }: { text: string; list?: boolean }) {
  return <div className={`doca-loading${list ? ' doca-loading-list' : ''}`} role="status" aria-label={text}>
    {list ? <div aria-hidden="true"><span /><span /><span /></div> : <StateDot state="ongoing" size={20} />}
  </div>
}

function IconButton({ label, children, onClick, disabled, pressed }: {
  label: string; children: ReactNode; onClick: (event: React.MouseEvent) => void; disabled?: boolean; pressed?: boolean
}) {
  return <Tooltip label={label} side="bottom" delayMs={500} portal>
    <Button size="sm" className="doca-icon-button" aria-label={label} aria-pressed={pressed} onClick={onClick} disabled={disabled}>{children}</Button>
  </Tooltip>
}

function DocaMark() {
  return <span className="doca-mark"><IconDeliverDocRegular size={15} /></span>
}

function formatKey(format: string) {
  return Object.hasOwn(FORMATS, format) ? FORMATS[format as keyof typeof FORMATS] : FORMATS.rich_text
}

function FormatIcon({ format, t }: { format: string; t: DocaTranslate }) {
  return <span className="doca-format-icon" data-format={format} title={t(formatKey(format))}>
    <IconDeliverDocRegular size={14} />
  </span>
}

/**
 * Website sessions seen in this renderer run, per site. `in` was signed in at the
 * last probe. `out` was signed in earlier and has been signed out since: that is
 * the user's own logout inside the site, and it is not undone automatically.
 * `refused`: the site answered 4xx to the stored password. It is not sent again
 * in this run, from any surface or remount, because the site limits login
 * attempts per IP and the user's own login shares that budget. A fresh run starts
 * empty, which is what makes an app restart a fresh session.
 */
const seenSessions = new Map<string, 'in' | 'out' | 'refused'>()

/** Sites on which the legacy website login was tried in this renderer run. */
const legacyLoginTried = new Set<string>()
/** Sites that refused a legacy login while nothing else is stored for them: nothing there that Connect could retry. */
const refusedWithoutLogin = new Set<string>()

/** `ok` signed in, `rejected` the site refused these credentials, `failed` the attempt did not complete. */
type SignInOutcome = 'ok' | 'rejected' | 'failed'

/** The silent sign-in in flight per site, shared by every guest of that site: one request, whoever asks. */
const signInFlights = new Map<string, Promise<SignInOutcome>>()

/** Explicit intent to enter a site again (select, sign in, reconnect) re-arms its automatic sign-in. */
function resumeSiteSession(site?: string): void {
  if (site === undefined) {
    seenSessions.clear()
    refusedWithoutLogin.clear()
  } else {
    seenSessions.delete(siteKeyOf(site))
    refusedWithoutLogin.delete(siteKeyOf(site))
  }
}

/** Consecutive commits to another origin after which the guest stops turning the navigation back. */
const MAX_OFF_SITE_BOUNCES = 5
/** A committed page is probed soon: the website session is a cookie the request carries. */
const COMMIT_PROBE_DELAY_MS = 300
/** In-page moves (hash routes) come in bursts and are debounced. */
const IN_PAGE_PROBE_DELAY_MS = 1500
/** How often a visible site is asked about its session: not every sign-out of the site changes the address. */
const SESSION_WATCH_MS = 5_000

/** A mounted guest's answer about the website session of its site: signed in, signed out, or no answer (its page is not the site's yet, or did not answer). */
type SessionProbe = () => Promise<boolean | undefined>

/** Every mounted site guest registers one probe here; removed again when the guest unmounts. */
const sessionProbes = new Set<SessionProbe>()

/** What a session check established: a guest is signed `in`; the guests find the site signed `out`; `unknown` when no guest could answer. */
export type WebsiteSession = 'in' | 'out' | 'unknown'

/** How long a document link waits for the website session before it shows the site view instead, and how often it asks meanwhile. */
const SESSION_CHECK_BUDGET_MS = 5_000
const SESSION_CHECK_INTERVAL_MS = 250

/**
 * Make sure the website session of the shared browser partition is valid before a
 * raw Browser tab opens a Doca URL: each mounted guest checks its site and signs
 * in silently with stored credentials when needed. Best effort. A guest that cannot
 * answer yet leaves the session `unknown`, which is not the same as signed out.
 */
export function ensureWebsiteSession(timeoutMs = 5_000): Promise<WebsiteSession> {
  if (sessionProbes.size === 0) return Promise.resolve('unknown')
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<WebsiteSession>(resolve => { timer = setTimeout(() => resolve('unknown'), timeoutMs) })
  const probes = [...sessionProbes].map(run => run().catch(() => undefined))
  return Promise.race([
    Promise.allSettled(probes).then((settled) => {
      if (settled.some(item => item.status === 'fulfilled' && item.value === true)) return 'in'
      return settled.every(item => item.status === 'fulfilled' && item.value === false) ? 'out' : 'unknown'
    }),
    deadline,
  ]).finally(() => clearTimeout(timer))
}

const pause = (ms: number): Promise<void> => new Promise<void>(done => setTimeout(done, ms))

/** Resolves once a site guest is mounted, false when there is none after `timeoutMs`. */
async function waitForSiteGuest(timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (sessionProbes.size === 0) {
    if (Date.now() > deadline) return false
    await pause(SESSION_CHECK_INTERVAL_MS)
  }
  return true
}

/**
 * Asks the mounted guests about the website session until one answers, within
 * `timeoutMs` in all. A guest that has just mounted is still loading its page and
 * has no answer for a moment; its own probe signs the site in meanwhile.
 */
async function awaitWebsiteSession(timeoutMs: number): Promise<WebsiteSession> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) return 'unknown'
    const session = await ensureWebsiteSession(remaining)
    if (session !== 'unknown') return session
    if (!(await waitForSiteGuest(remaining))) return 'unknown'
    await pause(SESSION_CHECK_INTERVAL_MS)
  }
}

function WebsiteLink({ site, resourceId, openTab, openSiteView, children }: {
  site: string; resourceId?: string; openTab?: BrowserTab
  /** Shows the plugin's site view: it signs the site in, or offers the identity surface. */
  openSiteView?: () => void
  children: ReactNode
}) {
  const href = websiteUrl(site, resourceId)
  // Outside DSH (a modified click, the host's own window handling) the site is an
  // ordinary page, not the narrow layout.
  const external = websiteUrl(site, resourceId, false)
  if (!href || !external) return null
  return <a className="doca-web-link" href={external} target="_blank" rel="noopener noreferrer" onClick={event => {
    if (!openTab || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    const link = event.currentTarget
    void (async () => {
      link.setAttribute('aria-busy', 'true')
      try {
        const deadline = Date.now() + SESSION_CHECK_BUDGET_MS
        let session = await ensureWebsiteSession(SESSION_CHECK_BUDGET_MS)
        // Without a mounted site nobody can sign the partition in (a reading tab
        // restored before the site view was ever opened): show the site view, let it
        // sign in, and keep asking within the same budget.
        if (session === 'unknown' && openSiteView !== undefined) {
          openSiteView()
          session = await awaitWebsiteSession(deadline - Date.now())
        }
        // The Browser tab shares the guests' storage partition. While the session is
        // gone its page would be the site's own login form, and while no guest answers
        // nobody vouches for it: in both cases the site view takes over, with Connect
        // or the identity surface.
        if (session !== 'in' && openSiteView !== undefined) return openSiteView()
        try {
          openTab('browser', { params: { url: href } })
        } catch {
          // The default link action was already cancelled: hand it to the host's
          // window-open handling, the same path a plain target=_blank link takes.
          window.open(external, '_blank', 'noopener,noreferrer')
        }
      } finally {
        link.removeAttribute('aria-busy')
      }
    })().catch(() => {})
  }}><IconGlobeOutlineRegular size={15} />{children}</a>
}

function ConnectionForm({ doca, t, site, signal, onDone, onCancel, connectedSite, onSignedIn, firstUse }: {
  doca: DocRemote; t: DocaTranslate; site: string; signal?: AbortSignal
  /** The site that was just connected, as the form names it. */
  onDone: (site: string) => void; onCancel?: () => void
  connectedSite?: string
  /** Returns whether the identity was stored; `false` keeps the form open and reports it. */
  onSignedIn?: (login: string, password: string) => boolean | Promise<boolean>
  /** No identity is saved yet: the copy introduces the first connection instead of a switch. */
  firstUse?: boolean
}) {
  const uid = useId()
  const pending = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [showPassword, setShowPassword] = useState(false)
  const [serverUrl, setServerUrl] = useState(site)
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  // Values prefilled from the identity stored for the connected site. They follow
  // the address: once the address points at another site they are dropped, so one
  // site's credentials are never submitted to another by accident.
  const prefill = useRef<{ site: string; login: string; password: string } | undefined>(undefined)
  // The address as it stands when an answer arrives, which may be after the user edited it.
  const addressRef = useRef(serverUrl)
  addressRef.current = serverUrl
  useEffect(() => {
    let cancelled = false
    void doca.websiteLoginInfo({}, undefined).then(result => {
      if (cancelled || !result.ok) return
      // Only the identity of the site the form points at right now may fill it:
      // one site's credentials are never filled in under another site's address.
      if (siteKeyOf(result.value.serverUrl) !== siteKeyOf(addressRef.current)) return
      prefill.current = { site: addressRef.current, login: result.value.username, password: result.value.password }
      setLogin(result.value.username)
      setPassword(result.value.password)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [doca, site])
  useEffect(() => () => pending.current?.abort(), [])
  const onAddressChange = (value: string): void => {
    const filled = prefill.current
    setServerUrl(value)
    if (filled === undefined || value.trim() === filled.site.trim()) return
    if (login === filled.login && password === filled.password) {
      setLogin('')
      setPassword('')
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current !== null) return
    const address = serverUrl.trim()
    const user = login.trim()
    if (!address || !user || !password) return
    const request = new AbortController()
    pending.current = request
    const attempt = signal === undefined ? request.signal : AbortSignal.any([request.signal, signal])
    setBusy(true)
    setError(undefined)
    try {
      const result = await doca.signIn({ serverUrl: address, login: user, password }, attempt)
      if (attempt.aborted) return
      if (!result.ok) {
        setError(result.error.code)
        return
      }
      const stored = await onSignedIn?.(user, password)
      if (attempt.aborted) return
      // The connection is made even when its identity could not be stored. The form
      // stays open and says so rather than letting the save fail silently.
      if (stored === false) {
        setError('doca/identity-save-failed')
        return
      }
      onDone(address)
    } catch {
      if (!attempt.aborted) setError('doca/unknown')
    } finally {
      pending.current = null
      if (!attempt.aborted) setBusy(false)
    }
  }
  return <section className="doca-setup" aria-labelledby={`${uid}-title`}>
    <div className="doca-setup-heading">
      <DocaMark />
      <h2 id={`${uid}-title`}>{t('doca.connection.connectTitle')}</h2>
      <p>{t(firstUse === true || onCancel === undefined ? 'doca.connection.connectHint' : 'doca.connection.switchHint')}</p>
      {connectedSite && connectedSite !== '' && <p className="doca-meta">{t('doca.connection.current', { site: connectedSite })}</p>}
    </div>
    <form className="doca-signin" onSubmit={event => void submit(event)} aria-busy={busy}>
      <label htmlFor={`${uid}-site`}>{t('doca.connection.address')}</label>
      <Input id={`${uid}-site`} name="serverUrl" value={serverUrl} onChange={event => onAddressChange(event.target.value)}
        placeholder="https://docs.example.com" inputMode="url" autoCapitalize="off" spellCheck={false} maxLength={2048}
        required disabled={busy} aria-describedby={`${uid}-hint`} />
      <p id={`${uid}-hint`} className="doca-meta">{t('doca.connection.addressHint')}</p>
      <label htmlFor={`${uid}-login`}>{t('doca.connection.username')}</label>
      <Input id={`${uid}-login`} name="login" value={login} onChange={event => setLogin(event.target.value)}
        autoComplete="username" autoCapitalize="off" maxLength={254} required disabled={busy} />
      <label htmlFor={`${uid}-password`}>{t('doca.connection.password')}</label>
      <div className="doca-password-row">
        <Input id={`${uid}-password`} name="password" type={showPassword ? 'text' : 'password'} value={password}
          onChange={event => setPassword(event.target.value)} autoComplete="current-password" maxLength={1024} required disabled={busy} />
        <Button size="sm" type="button" aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>
          {t(showPassword ? 'doca.connection.hidePassword' : 'doca.connection.showPassword')}
        </Button>
      </div>
      {error && <p className="doca-form-error" role="alert">{errorText(t, error)}</p>}
      <div className="doca-form-actions">
        <Button size="sm" variant="primary" type="submit" disabled={busy}>{t('doca.connection.submit')}</Button>
        {onCancel && <Button size="sm" onClick={onCancel} disabled={busy}>{t('doca.connection.cancel')}</Button>}
        {busy && <span role="status" className="doca-meta">{t('doca.connection.progress')}</span>}
      </div>
    </form>
  </section>
}

const ACTIVITY_LABELS = {
  requested: 'doca.activity.requested', succeeded: 'doca.activity.succeeded', failed: 'doca.activity.failedStatus',
  denied: 'doca.activity.denied', cancelled: 'doca.activity.cancelled',
} as const

function ActivityView({ doca, t, sessionId, signal, openDocument }: {
  doca: DocRemote; t: DocaTranslate; sessionId: string; signal?: AbortSignal; openDocument: (id: string) => void
}) {
  const request = useRequest(inner => doca.ledger({ sessionId }, inner), sessionId, signal)
  if (request.loading) return <Loading text={t('doca.activity.loading')} list />
  if (!request.value?.ok) return <Notice t={t} title={t('doca.activity.failed')} code={request.value?.error.code} retry={request.reload} />
  const rows = [...request.value.value].reverse()
  if (!rows.length) return <div className="doca-empty"><h3>{t('doca.activity.empty')}</h3><p>{t('doca.activity.hint')}</p></div>
  const groups = [
    ['doca.activity.pending', rows.filter(row => row.status === 'requested')],
    ['doca.activity.read', rows.filter(row => row.status !== 'requested' && row.class === 'read')],
    ['doca.activity.write', rows.filter(row => row.status !== 'requested' && ['modify', 'create', 'move', 'delete'].includes(row.class))],
    ['doca.activity.other', rows.filter(row => row.status !== 'requested' && !['read', 'modify', 'create', 'move', 'delete'].includes(row.class))],
  ] as const
  return <div className="doca-activity">
    <div className="doca-activity-toolbar"><IconButton label={t('doca.tab.document.retry')} onClick={request.reload}><IconRefreshOutlineRegular size={15} /></IconButton></div>
    {groups.map(([key, entries]) => entries.length > 0 && <section key={key}><h3>{t(key)}</h3><ul className="doca-results">
      {entries.map(row => <li key={row.id} className="doca-activity-row">
        <span className="doca-meta">{t(ACTIVITY_LABELS[row.status])}</span>
        {row.target === 'document' && row.resourceId && row.status === 'succeeded' && row.class !== 'delete'
          ? <Button size="sm" className="doca-activity-title" onClick={() => openDocument(row.resourceId!)}>{row.title ?? row.tool}</Button>
          : <span>{row.title ?? row.tool}</span>}
      </li>)}
    </ul></section>)}
  </div>
}

export function DocaPanelIcon({ size }: { size: number }) {
  return <IconDeliverDocRegular size={size} />
}

export function DocaConversationAction({ t, openDoca }: { t: DocaTranslate; openDoca: () => void }) {
  const label = t('doca.nav.openInSidebar')
  return <Tooltip label={label} side="bottom" delayMs={500} portal>
    <Button size="sm" className="doca-conversation-action" aria-label={label} onClick={openDoca} icon={<DocaPanelIcon size={16} />}><span>{t('doca.tab.home.title')}</span></Button>
  </Tooltip>
}

type SitePhase = 'loading' | 'live' | 'failed'
/** A site URL; `null` when the connection settled without one, `undefined` while the answer is unknown. */
type SiteUrlResult = string | null | undefined
/**
 * Why the site is not signed in when the identity surface takes over.
 * `signed-out`: the user's own logout inside the site. `refused`: the site did not
 * accept the stored login. `no-credentials`: nothing is stored for this site that
 * could sign it in. `company`: this Harness profile runs a company service with a
 * fixed user ID, for which the website is not signed in from here.
 */
export type AuthLoss = 'signed-out' | 'refused' | 'no-credentials' | 'company'

const SESSION_PROBE = `fetch('/api/v1/bootstrap', { credentials: 'include' }).then(r => r.ok ? r.json().then(d => Boolean(d.user)) : null).catch(() => null)`

/**
 * Shared embedded-website guest: lease, webview lifecycle, resize re-binding and
 * the website session. The guest stays mounted while another section or the
 * identity surface is in front, so the open page is not lost. The site's own
 * login page is never what the user sees: a fresh session is signed in silently
 * with stored credentials, and otherwise the identity surface takes over.
 */
function SiteGuest({ t, doca, desktop, resolveWorkspace, resolveUrl, initialUrl, noteUrl, attempt, urlRef, urlGetterRef, identityRef, navigateRef, onPhase, onAuth, visible, openInBrowser, children }: {
  t: DocaTranslate
  doca: DocRemote
  desktop?: PanelDesktopBridge
  resolveWorkspace: (signal: AbortSignal) => Promise<string | undefined>
  resolveUrl: (signal: AbortSignal) => Promise<SiteUrlResult>
  /** Page another surface handed over; honoured when it belongs to the configured site. */
  initialUrl: () => string | undefined
  noteUrl: (url: string) => void
  attempt: number
  urlRef: { current: string | undefined }
  urlGetterRef: { current: () => string }
  /** Identity the surface selected, read until the host connection has followed. */
  identityRef: { current: string | undefined }
  /** Lets the surface move the mounted guest to another page of the same site. */
  navigateRef: { current: ((url: string) => void) | undefined }
  onPhase: (phase: SitePhase) => void
  /** Publishes the website session once it is known; a lost one comes with its reason. */
  onAuth: (authed: boolean, loss?: AuthLoss) => void
  visible: boolean
  openInBrowser?: (url: string) => void
  children?: ReactNode
}) {
  const [phase, setPhase] = useState<SitePhase>('loading')
  // The attempt whose probe settled the session. The cover is up whenever it is not
  // the current one, so a rebuilt guest is covered in the very commit that asks for
  // the rebuild — the one that also takes the identity surface away — and not only
  // once this guest's effect has run.
  const [probedFor, setProbedFor] = useState<number | undefined>(undefined)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const elementRef = useRef<PanelWebviewElement | null>(null)
  const onAuthRef = useRef(onAuth)
  onAuthRef.current = onAuth
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  /** The mounted guest's own check of the session, for the checks that are not tied to a navigation. */
  const checkRef = useRef<(() => void) | undefined>(undefined)
  const applyPhase = (next: SitePhase): void => {
    setPhase(next)
    onPhase(next)
  }
  // Coming back to the site view, the session is looked at at once: it may have
  // changed while another section or the identity surface was in front. The first
  // show is the mount itself, whose own first probe covers it.
  const shownBefore = useRef(false)
  useEffect(() => {
    if (!visible) return
    if (!shownBefore.current) {
      shownBefore.current = true
      return
    }
    const timer = setTimeout(() => { checkRef.current?.() }, COMMIT_PROBE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [visible])
  useEffect(() => {
    const run = new AbortController()
    let lease: string | undefined
    let released = false
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    const teardown = (): void => {
      const current = elementRef.current
      elementRef.current = null
      current?.remove()
      const pending = lease
      lease = undefined
      if (pending !== undefined && desktop !== undefined && !released) {
        released = true
        void desktop.release(pending).catch(() => {})
      }
    }
    const mount = async (): Promise<void> => {
      applyPhase('loading')
      // The loading cover stays until this guest's own first probe of the site (the
      // lease bootstrap is never probed), so a page that is not signed in yet is
      // never shown, not even between load and probe.
      setProbedFor(undefined)
      try {
        const workspace = await resolveWorkspace(run.signal)
        // `undefined` means the answer is not known yet (the status query failed,
        // for example while the host reloads) and is retried briefly. `null` is a
        // settled answer without a site (unconfigured, or unreachable) and ends
        // the wait at once.
        let settled: SiteUrlResult = undefined
        const deadline = Date.now() + 8_000
        while (!run.signal.aborted) {
          settled = await resolveUrl(run.signal).catch(() => undefined)
          if (settled !== undefined || Date.now() > deadline) break
          await new Promise<void>(done => {
            retryTimer = setTimeout(done, 1000)
            run.signal.addEventListener('abort', () => { clearTimeout(retryTimer); done() }, { once: true })
          })
        }
        if (run.signal.aborted) return
        const site = typeof settled === 'string' ? settled : undefined
        if (desktop === undefined || workspace === undefined || site === undefined) {
          urlRef.current = site
          applyPhase('failed')
          return
        }
        urlRef.current = site
        const reservation = await desktop.acquire(workspace)
        if (run.signal.aborted) {
          void desktop.release(reservation.lease).catch(() => {})
          return
        }
        lease = reservation.lease
        // A surface hand-off names the page to resume from. It is read once the
        // lease is granted, after the last await before the guest exists: a page
        // handed over while this mount was waiting is still seen here, and from
        // now on the mounted guest takes pages through navigateRef.
        const handed = initialUrl()
        const target = handed !== undefined && isSiteAddress(site, handed) ? handed : site
        urlRef.current = target
        const element = document.createElement('webview') as PanelWebviewElement
        element.setAttribute('name', reservation.lease)
        element.setAttribute('partition', reservation.partition)
        element.setAttribute('allowpopups', '')
        element.setAttribute('src', `about:blank#${reservation.lease}`)
        element.className = 'doca-site-frame'
        const container = hostRef.current
        if (container === null) throw new Error('The site viewport is not mounted')
        const options = { signal: run.signal }

        // dom-ready fires again on every top-level navigation. Only the lease-bearing
        // bootstrap document is redirected to the site.
        let booted = false
        // Set once the guest has given up on this run (a failed load, too many
        // bounces): the failure notice with Retry is shown and nothing reloads.
        let stopped = false
        const giveUp = (): void => {
          if (run.signal.aborted) return
          stopped = true
          applyPhase('failed')
        }
        element.addEventListener('dom-ready', () => {
          if (booted) return
          booted = true
          void element.loadURL(target).catch((error: unknown) => {
            console.error('Doca site view navigation failed', error)
          })
        }, options)
        // The guest belongs to the configured site: a navigation that leaves it is
        // turned back when it commits. did-navigate fires after commit, so the other
        // document's scripts may have run already; the credentials path does not
        // rely on this guard (guestSignIn checks the page it posts to). An address
        // that keeps leaving (a redirect to another origin, a login gateway) cannot
        // be hosted: after a few consecutive bounces the guest gives up instead of
        // reloading at network speed.
        let bounces = 0
        element.addEventListener('did-navigate', () => {
          if (!booted || stopped) return
          if (isSiteAddress(site, element.getURL())) {
            bounces = 0
            return
          }
          if (bounces >= MAX_OFF_SITE_BOUNCES) {
            giveUp()
            return
          }
          bounces += 1
          void element.loadURL(urlRef.current ?? target).catch(() => {})
        }, options)
        // Only pages of the configured site update the tracked URL, so a foreign
        // address is never handed to another surface.
        const observe = (event: Event): void => {
          if ((event as Event & { isMainFrame?: boolean }).isMainFrame === false) return
          const current = element.getURL()
          if (current && !current.startsWith('about:blank#') && isSiteAddress(site, current)) {
            urlRef.current = current
            noteUrl(current)
          }
        }
        element.addEventListener('did-navigate', observe, options)
        element.addEventListener('did-navigate-in-page', observe, options)
        // A failed main-frame load (site down, DNS, TLS, connection refused) and a
        // lost renderer end in the failure state with its Retry notice. -3 is a
        // load abandoned in favour of a newer navigation, which is not a failure.
        for (const name of ['did-fail-load', 'render-process-gone', 'destroyed']) {
          element.addEventListener(name, (event) => {
            const detail = event as Event & { isMainFrame?: boolean; errorCode?: number }
            if (name === 'did-fail-load' && (detail.isMainFrame === false || detail.errorCode === -3)) return
            giveUp()
          }, options)
        }
        // target=_blank and window.open from the site reach the lease owner only
        // through this bridge; without a listener the host drops them. The site's
        // own routes stay in the guest; anything else (an inline attachment, the
        // bare root, another origin) opens in a Browser tab, which has a back
        // control and the same session.
        const stopOpen = desktop.onOpenRequested(reservation.lease, (address) => {
          if (run.signal.aborted) return
          if (isSiteRoute(site, address)) void element.loadURL(address).catch(() => {})
          else openInBrowser?.(address)
        })
        run.signal.addEventListener('abort', stopOpen, { once: true })

        const siteKey = siteKeyOf(site)
        const onSite = (): boolean => isSiteAddress(site, element.getURL())
        const probe = (): Promise<unknown> => element.executeJavaScript(SESSION_PROBE, true)
        const postSignIn = async (login: string, password: string): Promise<SignInOutcome> => {
          // Credentials only ever go to the configured site, never to whatever page
          // the guest happens to be showing.
          if (!onSite()) return 'failed'
          // The address is built from the configured site: even in the moment between
          // that check and the request, a page of another origin would face a
          // cross-origin request, which the browser stops before the body leaves.
          let address: string
          try { address = new URL('/api/v1/auth/login', site).href } catch { return 'failed' }
          // Double stringify: the interpolated value must be a string literal,
          // otherwise fetch receives an object and serializes "[object Object]".
          const payload = JSON.stringify(JSON.stringify({ login, password }))
          let status: unknown
          try {
            status = await element.executeJavaScript(
              `fetch(${JSON.stringify(address)}, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: ${payload} }).then(r => r.status).catch(() => 0)`,
              true,
            )
          } catch { return 'failed' }
          if (status !== 200) {
            if (typeof status === 'number' && status >= 400 && status < 500) {
              // The site's answer to these credentials (wrong password, account
              // pending, rate limited): remembered for the run, so that no path
              // sends them again until the user reconnects explicitly.
              seenSessions.set(siteKey, 'refused')
              return 'rejected'
            }
            return 'failed'
          }
          seenSessions.set(siteKey, 'in')
          return 'ok'
        }
        // One sign-in at a time per site, whoever asks: this guest's own probe, the
        // check that precedes a Browser tab, another guest of the same site (the
        // sidebar tab stays mounted under the main view), a guest rebuilt meanwhile.
        const guestSignIn = (login: string, password: string): Promise<SignInOutcome> => {
          let flight = signInFlights.get(siteKey)
          if (flight === undefined) {
            flight = postSignIn(login, password).finally(() => { if (signInFlights.get(siteKey) === flight) signInFlights.delete(siteKey) })
            signInFlights.set(siteKey, flight)
          }
          return flight.then((outcome) => {
            // Each guest that asked shows the session on its own page.
            if (outcome === 'ok' && !run.signal.aborted && onSite()) void element.executeJavaScript('location.reload()', true).catch(() => {})
            return outcome
          })
        }
        type StoredLogin = { username: string; password: string }
        /**
         * The website login the host holds for the site this guest shows:
         * - the credentials themselves;
         * - `bare`: an identity of this site that never had a website login, which is
         *   what a connection of a build that predates identities becomes on its
         *   first read;
         * - `missing`: nothing is stored that could sign this site in;
         * - `company`: this Harness profile runs a company service with a fixed user
         *   ID, for which the website is not signed in from here;
         * - undefined when there is no answer — also while the host still answers for
         *   another site, the reload a switch triggers — so nothing of that other
         *   site is ever sent here.
         */
        type HeldLogin = StoredLogin | 'bare' | 'missing' | 'company' | undefined
        const storedLogin = async (): Promise<HeldLogin> => {
          const args = identityRef.current === undefined ? {} : { id: identityRef.current }
          const result = await doca.websiteLoginInfo(args, run.signal).catch(() => undefined)
          if (run.signal.aborted || result === undefined) return undefined
          if (!result.ok) {
            if (result.error.code === 'doca/not-configured') return 'missing'
            return result.error.code === 'doca/company-connection' ? 'company' : undefined
          }
          const stored = result.value
          if (!isSiteAddress(site, stored.serverUrl)) return undefined
          if (stored.username === '' && stored.password === '') return 'bare'
          return stored.username === '' || stored.password === ''
            ? 'missing'
            : { username: stored.username, password: stored.password }
        }
        // Credentials kept by builds that predate identities are moved into the
        // identity store; the old copy is dropped only after that store confirmed
        // the save. The entry cannot say which site it belonged to, so it is used
        // only where it can belong — on the bare identity such a connection
        // becomes — and once per site and run. `rejected`: the site refused them
        // (recorded for the run by postSignIn); `skipped`: nothing was tried, or the
        // attempt did not complete.
        const migrateLegacyLogin = async (): Promise<'ok' | 'rejected' | 'skipped'> => {
          if (legacyLoginTried.has(siteKey)) return 'skipped'
          const legacy = readLegacyWebLogin()
          if (legacy === undefined) return 'skipped'
          legacyLoginTried.add(siteKey)
          const outcome = await guestSignIn(legacy.login, legacy.password)
          if (outcome !== 'ok') return outcome === 'rejected' ? 'rejected' : 'skipped'
          const saved = await doca.identitiesSave({ username: legacy.login, password: legacy.password }, run.signal).catch(() => undefined)
          if (saved?.ok === true) clearLegacyWebLogin()
          return 'ok'
        }
        let probeTimer: ReturnType<typeof setTimeout> | undefined
        let probeScheduled = false
        let probeAttempts = 0
        /** Ends the cover and publishes whether the site session is valid. */
        const settle = (authed: boolean, loss?: AuthLoss): void => {
          setProbedFor(attempt)
          onAuthRef.current(authed, loss)
        }
        /** Retries briefly before settling; false once the retries are used up. */
        const retry = (): boolean => {
          if (probeAttempts >= 2) return false
          probeAttempts += 1
          probeTimer = setTimeout(() => { probeScheduled = false; probeAuth() }, IN_PAGE_PROBE_DELAY_MS)
          return true
        }
        const probeAuth = (): void => {
          const current = element.getURL()
          // The lease bootstrap (about:blank#lease) is a committed document too and
          // fires did-navigate. While it is still what the guest shows, nothing is
          // settled: the site's own commit schedules its own probe.
          if (!booted || current.startsWith('about:blank#')) return
          // A page outside the site is being turned back, or has ended in the
          // failure notice: the cover stays until the site's own commit is probed.
          if (!isSiteAddress(site, current)) return
          void probe().then(async (authed) => {
            if (run.signal.aborted) return
            if (typeof authed !== 'boolean') {
              // The page loaded but its API did not answer (a proxy error, the API
              // down): once the retries are used up the cover lifts and the site's
              // own page shows; a site that is down does not raise the identity surface.
              if (retry()) return
              setProbedFor(attempt)
              return
            }
            if (authed) {
              seenSessions.set(siteKey, 'in')
              settle(true)
              return
            }
            const seen = seenSessions.get(siteKey)
            if (seen === 'refused') {
              // The stored password was refused earlier in this run; the surface
              // offers Connect instead of sending it again — unless what was refused
              // is a legacy login and nothing else is stored for the site.
              settle(false, refusedWithoutLogin.has(siteKey) ? 'no-credentials' : 'refused')
              return
            }
            if (seen !== undefined) {
              // Signed in earlier in this run and signed out since: the user's own
              // logout or an expired session. It is not undone automatically.
              seenSessions.set(siteKey, 'out')
              settle(false, 'signed-out')
              return
            }
            // Fresh session: try what the host holds for this site before anything
            // is shown.
            const stored = await storedLogin()
            if (run.signal.aborted) return
            if (typeof stored === 'object') {
              const outcome = await guestSignIn(stored.username, stored.password)
              // A guest rebuilt meanwhile (Retry, a switch) owns the state now.
              if (run.signal.aborted) return
              if (outcome === 'ok') return
              if (outcome === 'rejected') return settle(false, 'refused')
            } else if (stored !== undefined) {
              // The entry of builds that predate identities is tried on the bare
              // identity such a connection becomes, and only there. Whatever its
              // answer, nothing else is stored for this site, and waiting does not
              // change that: the surface says so.
              const legacy = stored === 'bare' ? await migrateLegacyLogin() : 'skipped'
              if (run.signal.aborted) return
              if (legacy === 'ok') return
              if (legacy === 'rejected') refusedWithoutLogin.add(siteKey)
              return settle(false, stored === 'company' ? 'company' : 'no-credentials')
            }
            // The attempt did not complete, or the host gave no answer yet (the
            // identity save that follows a sign-in can still be in flight): retry
            // briefly before settling on the identity surface.
            if (retry()) return
            settle(false)
          }).catch(() => {})
        }
        const scheduleProbe = (event: Event): void => {
          if (probeScheduled) return
          // Only a committed document of the site is probed: the lease bootstrap's
          // did-navigate is not a page.
          if (!booted || !isSiteAddress(site, element.getURL())) return
          probeScheduled = true
          probeAttempts = 0
          // A committed page is probed soon, and so is every move of a site that is
          // signed in: a logout made inside the site leaves its own login form
          // showing, which the surface must replace without delay. The in-page moves
          // of a session that is still being established come in bursts and are
          // debounced.
          const prompt = event.type === 'did-navigate' || seenSessions.get(siteKey) === 'in'
          probeTimer = setTimeout(() => { probeScheduled = false; probeAuth() }, prompt ? COMMIT_PROBE_DELAY_MS : IN_PAGE_PROBE_DELAY_MS)
        }
        element.addEventListener('did-navigate', scheduleProbe, options)
        element.addEventListener('did-navigate-in-page', scheduleProbe, options)
        // Answer for the benefit of a raw Browser tab that is about to open a Doca
        // URL (same storage partition): whether the site is signed in, signing it in
        // with the stored login when needed. `undefined` when this guest cannot tell:
        // its page is not the site's yet, or gave no usable answer. A logout the user
        // made, or a password the site refused, is left alone.
        const ensureSession: SessionProbe = async () => {
          const seen = seenSessions.get(siteKey)
          if (seen === 'out' || seen === 'refused') return false
          if (!onSite()) return undefined
          const authed = await probe().catch(() => null)
          if (authed === true) return true
          if (typeof authed !== 'boolean') return undefined
          const stored = await storedLogin()
          if (typeof stored !== 'object') return stored === undefined ? undefined : false
          return await guestSignIn(stored.username, stored.password) === 'ok'
        }
        sessionProbes.add(ensureSession)
        // A sign-out made on one of the site's own account pages changes no address,
        // and a session can expire while the user reads: the session is asked about
        // now and then while the site is what the user sees.
        const watch = setInterval(() => { if (visibleRef.current) probeAuth() }, SESSION_WATCH_MS)
        checkRef.current = probeAuth
        run.signal.addEventListener('abort', () => {
          sessionProbes.delete(ensureSession)
          if (checkRef.current === probeAuth) checkRef.current = undefined
          clearInterval(watch)
          clearTimeout(probeTimer)
          probeScheduled = false
        }, { once: true })
        elementRef.current = element
        container.replaceChildren(element)
        urlGetterRef.current = (): string => {
          const current = elementRef.current?.getURL()
          return current !== undefined && isSiteAddress(site, current) ? current : urlRef.current ?? ''
        }
        navigateRef.current = (address: string): void => {
          if (run.signal.aborted || !isSiteAddress(site, address)) return
          void element.loadURL(address).catch(() => {})
        }
        // Electron's webview does not follow percentage sizes reliably: after the
        // container changes (dock animation, surface switch, panel resize) the guest
        // keeps its old size and shows as a half-height page. Setting explicit pixel
        // sizes and hiding the element for one frame re-binds the guest.
        let lastWidth = 0
        let lastHeight = 0
        const syncSize = (): void => {
          const rect = container.getBoundingClientRect()
          const width = Math.round(rect.width)
          const height = Math.round(rect.height)
          if (width <= 0 || height <= 0) return
          const first = lastWidth === 0 && lastHeight === 0
          lastWidth = width
          lastHeight = height
          element.style.width = `${width}px`
          element.style.height = `${height}px`
          if (first) return
          element.style.display = 'none'
          requestAnimationFrame(() => { element.style.display = '' })
        }
        syncSize()
        const observer = new ResizeObserver(syncSize)
        observer.observe(container)
        run.signal.addEventListener('abort', () => observer.disconnect(), { once: true })
        applyPhase('live')
      } catch {
        if (!run.signal.aborted) applyPhase('failed')
      }
    }
    void mount()
    return () => {
      run.abort()
      navigateRef.current = undefined
      teardown()
    }
  }, [attempt, desktop, resolveWorkspace, resolveUrl])
  return <div className="doca-site-body">
    <div className="doca-site-viewport" ref={hostRef} aria-hidden={!visible} style={visible ? undefined : { display: 'none' }} />
    {(phase === 'loading' || (phase === 'live' && probedFor !== attempt)) && <div className="doca-site-status"><Loading text={t('doca.site.loading')} /></div>}
    {children}
  </div>
}

type SecretKind = 'password' | 'mcp'
interface IdentitySecrets { password?: string; mcpToken?: string }
type UiIdentity = UiIdentityState['identities'][number]

/**
 * The saved identities as one credential row each: avatar, username over the host,
 * and labelled password / MCP key pills. A pill cycles on click: reveal, copy the
 * full value (shown until the next click), hide again. Secrets are read from the
 * host only when a pill is first revealed and dropped when it is hidden, so the
 * list never holds every identity's password up front. Which row is current comes
 * from the live connection, the only authority on the connected site.
 */
function IdentityList({ t, doca, onSwitch, onAdd, onEmpty, onReconnect, loss, signal, reloadKey, formOpen, onEmptinessChange }: {
  t: DocaTranslate
  doca: DocRemote
  /** The user chose this identity. The host commit has succeeded, or its response was lost to the reload it triggers. */
  onSwitch: (site: string, id: string) => void
  onAdd: () => void
  /** Fires once each time the list turns out to be empty: the connection form opens over the empty note. */
  onEmpty?: () => void
  /** Present while the current identity is disconnected and Connect can sign it in again. */
  onReconnect?: () => void
  /** Why the site is not signed in; named under the rows so the next step is clear. */
  loss?: AuthLoss
  signal?: AbortSignal
  /** Bumped by the surface after a sign-in, so the list and the connection are read again. */
  reloadKey?: number
  /** Whether the connection form is open: the add control toggles it and turns into a cross. */
  formOpen?: boolean
  /** Reports each change of whether the list is empty (the form copy depends on it). */
  onEmptinessChange?: (empty: boolean) => void
}) {
  const request = useRequest(inner => doca.identitiesList(inner), doca, signal)
  const connection = useRequest(inner => doca.status(inner), doca, signal)
  const reloadRef = useRef(() => {
    request.reload()
    connection.reload()
  })
  reloadRef.current = () => {
    request.reload()
    connection.reload()
  }
  const lastReloadKey = useRef(reloadKey)
  useEffect(() => {
    if (lastReloadKey.current === reloadKey) return
    lastReloadKey.current = reloadKey
    reloadRef.current()
  }, [reloadKey])
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  // onEmpty is a new function on every parent render and must not be a dependency
  // here: while the list is empty that would reopen a form the user just closed.
  const emptyNoted = useRef(false)
  const onEmptyRef = useRef(onEmpty)
  onEmptyRef.current = onEmpty
  const empty = !request.loading && request.value?.ok === true && request.value.value.identities.length === 0
  useEffect(() => {
    if (!empty) {
      emptyNoted.current = false
      return
    }
    if (emptyNoted.current) return
    emptyNoted.current = true
    onEmptyRef.current?.()
  }, [empty])
  const onEmptinessRef = useRef(onEmptinessChange)
  onEmptinessRef.current = onEmptinessChange
  useEffect(() => { onEmptinessRef.current?.(empty) }, [empty])
  const [secrets, setSecrets] = useState<Record<string, IdentitySecrets | 'loading'>>({})
  const [revealed, setRevealed] = useState<Record<string, SecretKind>>({})
  const [copied, setCopied] = useState<Record<string, boolean>>({})
  const [pendingId, setPendingId] = useState<string>()
  const [confirmDelete, setConfirmDelete] = useState<string>()
  const [error, setError] = useState<string>()
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(confirmTimer.current), [])

  if (request.loading) return <Loading text={t('doca.site.loading')} list />
  if (!request.value?.ok) {
    return <div className="doca-identities">
      <Notice t={t} title={t('doca.identity.title')} code={request.value && !request.value.ok ? request.value.error.code : undefined} retry={request.reload} />
    </div>
  }
  const identities = request.value.value.identities
  const status = connection.value?.ok ? connection.value.value : undefined
  // The configured site is the current identity whatever the host's answer says
  // about it: a site that is unreachable, or still being probed, has not been
  // switched away from, and its row is not offered for switching or deletion.
  const connected = status?.serverUrl ?? ''
  // When the host cannot connect at all, no site is ever shown and nothing else
  // says why: the surface names the reason and offers the way back. A profile
  // without an address is the first-use surface, which explains itself.
  const inactive = status !== undefined && identities.length > 0
    && (status.state === 'failed' || (status.state === 'unconfigured' && status.serverUrl !== ''))
  const inactiveCode = status?.state === 'unconfigured' ? 'doca/token-missing' : status?.reason ?? 'doca/unreachable'
  const isActive = (identity: UiIdentity): boolean => connected !== '' && siteKeyOf(identity.serverUrl) === siteKeyOf(connected)
  const hostOf = (serverUrl: string): string => {
    try { return new URL(serverUrl).host } catch { return serverUrl }
  }
  const copyText = async (value: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(value)
      return true
    } catch {
      try {
        const area = document.createElement('textarea')
        const focused = document.activeElement
        area.value = value
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const ok = document.execCommand('copy')
        area.remove()
        if (focused instanceof HTMLElement) focused.focus()
        return ok
      } catch { return false }
    }
  }
  const loadSecrets = async (id: string): Promise<void> => {
    const result = await doca.websiteLoginInfo({ id }, signal).catch(() => undefined)
    if (!alive.current) return
    setSecrets(prev => ({ ...prev, [id]: result?.ok === true ? { password: result.value.password, mcpToken: result.value.mcpToken } : {} }))
  }
  const secretText = (id: string, kind: SecretKind): string => {
    if (revealed[id] !== kind) return '••••••••'
    const secret = secrets[id]
    if (secret === undefined || secret === 'loading') return '…'
    const value = kind === 'password' ? secret.password : secret.mcpToken
    if (!value) return '—'
    return kind === 'mcp' ? `…${value.slice(-8)}` : value
  }
  // Pill cycle: hidden, revealed, copied (the full value went to the clipboard),
  // hidden again. The MCP key is only ever shown by its last characters.
  const activatePill = (id: string, kind: SecretKind): void => {
    if (revealed[id] !== kind) {
      setRevealed(prev => ({ ...prev, [id]: kind }))
      setCopied(prev => ({ ...prev, [id]: false }))
      if (secrets[id] === undefined) {
        setSecrets(prev => ({ ...prev, [id]: 'loading' }))
        void loadSecrets(id)
      }
      return
    }
    if (copied[id] === true) {
      setRevealed(prev => { const next = { ...prev }; delete next[id]; return next })
      setCopied(prev => { const next = { ...prev }; delete next[id]; return next })
      setSecrets(prev => { const next = { ...prev }; delete next[id]; return next })
      return
    }
    const secret = secrets[id]
    const value = secret === undefined || secret === 'loading' ? undefined : kind === 'password' ? secret.password : secret.mcpToken
    if (!value) return
    void copyText(value).then(ok => {
      if (ok && alive.current) setCopied(prev => ({ ...prev, [id]: true }))
    })
  }
  const switchTo = async (identity: UiIdentity): Promise<void> => {
    if (pendingId !== undefined) return
    setError(undefined)
    setConfirmDelete(undefined)
    setPendingId(identity.id)
    let refused: string | undefined
    try {
      const result = await doca.identitiesSelect({ id: identity.id }, signal)
      // A refused outcome is final. A transport failure is not: the commit reloads
      // the host and may cut the response, so the surface follows the choice.
      if (!result.ok && !result.error.code.startsWith('gateway/')) refused = result.error.code
    } catch { /* Lost to the host reload; treated as committed. */ }
    // The host has switched to this identity even when the list is gone by now
    // (the user closed the surface meanwhile): the guest follows regardless, or
    // it would keep showing the previous site and refuse the new one's pages.
    if (refused === undefined) {
      resumeSiteSession(identity.serverUrl)
      onSwitch(identity.serverUrl, identity.id)
    }
    if (!alive.current) return
    setPendingId(undefined)
    if (refused !== undefined) {
      setError(refused)
      reloadRef.current()
    }
  }
  // Deleting drops stored credentials and cannot be undone: the first click asks,
  // the second (within a few seconds) deletes.
  const remove = async (identity: UiIdentity): Promise<void> => {
    if (confirmDelete !== identity.id) {
      setConfirmDelete(identity.id)
      clearTimeout(confirmTimer.current)
      confirmTimer.current = setTimeout(() => { if (alive.current) setConfirmDelete(undefined) }, 4000)
      return
    }
    clearTimeout(confirmTimer.current)
    setConfirmDelete(undefined)
    setError(undefined)
    try {
      const result = await doca.identitiesRemove({ id: identity.id }, signal)
      if (alive.current && !result.ok) setError(result.error.code)
    } catch {
      if (alive.current) setError('doca/unknown')
    }
    if (alive.current) reloadRef.current()
  }
  const pill = (identity: UiIdentity, kind: SecretKind, extraClass?: string) => {
    const id = identity.id
    const shown = revealed[id] === kind
    const done = shown && copied[id] === true
    const label = kind === 'password' ? t('doca.connection.password') : t('doca.identity.mcpKey')
    return <button type="button" className={done ? `doca-secret-pill copied${extraClass ?? ''}` : `doca-secret-pill${extraClass ?? ''}`}
      title={shown ? t('doca.identity.copy') : label}
      onClick={event => { event.stopPropagation(); activatePill(id, kind) }}>
      <span className="doca-secret-label" aria-live="polite">{done ? t('doca.identity.copied') : label}</span>
      <span className="doca-secret-value">{secretText(id, kind)}</span>
    </button>
  }
  return <div className="doca-identities">
    <div className="doca-identity-head">
      <h3>{t('doca.identity.title')}</h3>
      <button type="button" className={formOpen === true ? 'doca-identity-add open' : 'doca-identity-add'}
        aria-label={t('doca.identity.add')} aria-expanded={formOpen === true} title={t('doca.identity.add')} onClick={onAdd}>
        <IconPlusOutlineRegular size={14} aria-hidden="true" />
      </button>
    </div>
    {inactive && !formOpen && <Notice t={t} title={t('doca.connection.inactive')} code={inactiveCode} retry={connection.reload}
      action={{ label: t('doca.identity.connectAgain'), run: onAdd }} />}
    <div className="doca-identity-rows">
      {empty && <div className="doca-identity-empty">{t('doca.identity.empty')}</div>}
      {identities.map(identity => {
        const id = identity.id
        const active = isActive(identity)
        const busy = pendingId === id
        const name = identity.username !== '' ? identity.username : '—'
        return <div key={id}
          className={active ? 'doca-identity-row active' : busy ? 'doca-identity-row switchable pending' : 'doca-identity-row switchable'}
          onClick={active || busy ? undefined : () => void switchTo(identity)}>
          <span className="doca-identity-avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
          <span className="doca-identity-main" title={identity.serverUrl}>
            <span className="doca-identity-name">{name}</span>
            <span className="doca-identity-host">{hostOf(identity.serverUrl)}</span>
          </span>
          {pill(identity, 'password')}
          {pill(identity, 'mcp', ' doca-secret-mcp')}
          {active
            ? <span className="doca-identity-actions">
              {onReconnect !== undefined && <button type="button" className="doca-identity-reconnect"
                onClick={event => { event.stopPropagation(); onReconnect() }}>{t('doca.identity.reconnect')}</button>}
              <span className="doca-identity-current">{t('doca.identity.current')}</span>
            </span>
            : <span className="doca-identity-actions">
              <button type="button" className="doca-identity-select" disabled={busy}
                onClick={event => { event.stopPropagation(); void switchTo(identity) }}>{t('doca.identity.select')}</button>
              {confirmDelete === id
                ? <Button size="sm" variant="outline" className="doca-identity-del-confirm"
                  onClick={event => { event.stopPropagation(); void remove(identity) }}>{t('doca.identity.confirmDelete')}</Button>
                : <IconButton label={t('doca.identity.delete')} disabled={busy}
                  onClick={event => { event.stopPropagation(); void remove(identity) }}><IconCloseOutlineRegular size={14} /></IconButton>}
            </span>}
        </div>
      })}
    </div>
    {loss !== undefined && loss !== 'signed-out' && formOpen !== true &&
      <p className="doca-identity-note" role="status">{t(loss === 'refused' ? 'doca.identity.loginRefused' : loss === 'company' ? 'doca.error.company-connection' : 'doca.identity.noPassword')}</p>}
    {error && <p className="doca-form-error" role="alert">{errorText(t, error)}</p>}
  </div>
}

/**
 * Brand column of the identity surface: drawn by the plugin in the look of the
 * Docca landing page (warm gradient, floating document cards, the idea, plan and
 * review path). Decoration only; it loads nothing from the site.
 */
function IdentityHero({ t }: { t: DocaTranslate }) {
  return <div className="doca-hero" aria-hidden="true">
    <h3>{t('doca.hero.title')}</h3>
    <p>{t('doca.hero.tagline')}</p>
    <div className="doca-hero-cards">
      <div className="doca-hero-card doca-hero-card-a">{t('doca.hero.cardA')}</div>
      <div className="doca-hero-card doca-hero-card-b">{t('doca.hero.cardB')}</div>
    </div>
    <div className="doca-hero-path">{t('doca.hero.path')}</div>
  </div>
}

type SiteUrlResolver = (signal: AbortSignal) => Promise<SiteUrlResult>

/**
 * State shared by the two site surfaces (the middle panel and the right sidebar
 * tab): the guest's phase and website session, and what happens when the user
 * switches identity, signs in or reconnects.
 */
function useSiteSurface(resolveUrl: SiteUrlResolver | undefined, closeOverlays: () => void) {
  const [attempt, setAttempt] = useState(0)
  const [phase, setPhase] = useState<SitePhase>('loading')
  const [authed, setAuthedState] = useState<boolean | undefined>(undefined)
  const [authLoss, setAuthLoss] = useState<AuthLoss | undefined>(undefined)
  const [listVersion, setListVersion] = useState(0)
  const urlRef = useRef<string | undefined>(undefined)
  const urlGetterRef = useRef((): string => urlRef.current ?? '')
  const navigateRef = useRef<((url: string) => void) | undefined>(undefined)
  const pendingSiteRef = useRef<string | undefined>(undefined)
  const pendingIdentityRef = useRef<string | undefined>(undefined)
  const closeRef = useRef(closeOverlays)
  closeRef.current = closeOverlays
  const bump = (): void => setAttempt(value => value + 1)
  // The reason the session was lost travels with the answer and is dropped as soon
  // as the session is unknown again (a switch, a sign-in, Connect).
  const setAuthed = useCallback((authed: boolean | undefined, loss?: AuthLoss): void => {
    setAuthLoss(authed === false ? loss : undefined)
    setAuthedState(authed)
  }, [])
  // After a switch the host connection needs a moment to follow the committed row.
  // Until it does, the guest is pointed straight at the chosen site and reads that
  // identity's credentials, so nothing of the previous site crosses over.
  const resolveUrlForGuest = useCallback(async (signal: AbortSignal): Promise<SiteUrlResult> => {
    const pending = pendingSiteRef.current
    if (pending !== undefined) {
      // The chosen site is shown at once. Whether the host has followed the committed
      // row is found out in the background: the status answer may wait for a probe.
      void resolveUrl?.(new AbortController().signal).then(resolved => {
        if (typeof resolved === 'string' && siteKeyOf(resolved) === siteKeyOf(pending)) {
          pendingSiteRef.current = undefined
          pendingIdentityRef.current = undefined
        }
      }).catch(() => {})
      return websiteUrl(pending) ?? null
    }
    return await resolveUrl?.(signal).catch(() => undefined)
  }, [resolveUrl])
  const switchTo = (site: string, id: string): void => {
    pendingSiteRef.current = site
    pendingIdentityRef.current = id
    closeRef.current()
    setAuthed(undefined)
    setListVersion(value => value + 1)
    bump()
  }
  const finishSignIn = (site: string): void => {
    // The sign-in committed its own site: no override, the host is the authority.
    // Only that site's session is entered again: a password another site refused
    // earlier in this run stays refused.
    pendingSiteRef.current = undefined
    pendingIdentityRef.current = undefined
    resumeSiteSession(site)
    closeRef.current()
    setAuthed(undefined)
    setListVersion(value => value + 1)
    bump()
  }
  /** The page the next guest starts from when the surface decides it; read once. */
  const entryUrlRef = useRef<string | undefined>(undefined)
  const entryUrl = (): string | undefined => {
    const page = entryUrlRef.current
    entryUrlRef.current = undefined
    return page
  }
  const reconnect = (): void => {
    // Entering the current identity again is explicit intent: the guest is rebuilt
    // and signs in silently when the site session is gone. A page reached while
    // signed out (the site's home, in its ordinary layout) is not where the user
    // left off: the site is entered afresh, on its narrow document list.
    resumeSiteSession(urlRef.current)
    const page = urlRef.current
    if (page !== undefined && !isDocumentRoute(page)) entryUrlRef.current = websiteUrl(page)
    closeRef.current()
    setAuthed(undefined)
    bump()
  }
  // The identity surface takes over when no site can be shown, or when the website
  // session is gone.
  const needSetup = (phase === 'failed' && urlRef.current === undefined) || authed === false
  // Connect signs the website in again with the stored login. It is offered only
  // when the website session is what is gone and a login is stored for the site:
  // after a logout, and after the site refused the login (Connect then tries that
  // password once more). With nothing stored for the site there is nothing it could
  // send, and when the host itself cannot connect the surface names that instead.
  const reconnectWhenSessionLost = authed === false && (authLoss === 'signed-out' || authLoss === 'refused') ? reconnect : undefined
  return { attempt, phase, setPhase, authed, authLoss, setAuthed, bump, urlRef, urlGetterRef, navigateRef, pendingIdentityRef, resolveUrlForGuest, needSetup, switchTo, finishSignIn, reconnect, reconnectWhenSessionLost, entryUrl, listVersion }
}

async function saveIdentity(doca: DocRemote, login: string, password: string): Promise<boolean> {
  const saved = await doca.identitiesSave({ username: login, password }).catch(() => undefined)
  return saved?.ok === true
}

/** Right sidebar tab: the site in a narrow surface, the session activity, and the identity surface. */
export function HomeTab({ useTabInfo, doca, sessionId, t, desktop, openInBrowser, onSidebarHandoff, resolveWorkspaceFor, resolveUrl, noteUrl, initialUrl, currentSite, openInPanel }: DocaTabProps) {
  const { tab } = useTabInfo()
  const [section, setSection] = useState<'site' | 'activity'>('site')
  const [editing, setEditing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [noIdentities, setNoIdentities] = useState(false)
  const closeOverlays = useCallback(() => { setAdding(false); setEditing(false) }, [])
  const onAdd = (): void => setAdding(value => !value)
  const site = useSiteSurface(resolveUrl, closeOverlays)
  const { attempt, phase, setPhase, setAuthed, authLoss, bump, urlRef, urlGetterRef, navigateRef, pendingIdentityRef, resolveUrlForGuest, needSetup, listVersion } = site
  // This tab stays mounted, so a page handed over from the main column reaches an
  // already mounted guest. A guest that is not mounted yet reads the page on mount.
  useEffect(() => onSidebarHandoff?.(url => {
    navigateRef.current?.(url)
  }), [onSidebarHandoff])
  const resolveWorkspace = useCallback(
    (signal: AbortSignal) => resolveWorkspaceFor?.(sessionId, signal) ?? Promise.resolve(undefined),
    [sessionId, resolveWorkspaceFor],
  )
  const surface = needSetup || editing
  const showActivity = !surface && section === 'activity'
  const toggleEditing = (): void => {
    setEditing(value => !value)
    // Re-read the connection so the form prefills from the site actually connected.
    void resolveUrl?.(new AbortController().signal).catch(() => {})
  }
  return <div className="doca-home">
    <header className="doca-workbench-header">
      <div className="doca-identity"><DocaMark /><h2>{t('doca.tab.home.title')}</h2></div>
      <div className="doca-header-actions">
        <IconButton label={t('doca.site.showActivity')} pressed={showActivity}
          onClick={() => setSection(value => value === 'site' ? 'activity' : 'site')}>
          <IconDeliverDocRegular size={15} />
        </IconButton>
        <IconButton label={t('doca.connection.edit')} onClick={toggleEditing}><IconSettingsOutlineRegular size={15} /></IconButton>
        {openInPanel && <IconButton label={t('doca.nav.openInPanel')} onClick={openInPanel}><IconPanelLeftOutlineRegular size={15} /></IconButton>}
      </div>
    </header>
    {showActivity && <div className="doca-tab-scroll"><ActivityView doca={doca} t={t} sessionId={sessionId} signal={tab.signal}
      openDocument={id => tab.actions.openResource(`${DOCUMENT_ADDRESS}${encodeURIComponent(id)}`)} /></div>}
    {/* The guest stays mounted under the activity view and the identity surface, so
        the open page survives both and the silent sign-in can run underneath. */}
    <div className={surface || showActivity ? 'doca-home-guest-collapsed' : 'doca-home-guest'}>
      <SiteGuest t={t} doca={doca} desktop={desktop} attempt={attempt} urlRef={urlRef} urlGetterRef={urlGetterRef}
        identityRef={pendingIdentityRef} navigateRef={navigateRef} onPhase={setPhase} visible={!surface && !showActivity} onAuth={setAuthed}
        openInBrowser={openInBrowser}
        resolveWorkspace={resolveWorkspace} resolveUrl={resolveUrlForGuest} initialUrl={() => site.entryUrl() ?? initialUrl?.()}
        noteUrl={noteUrl ?? (() => {})}>
        {phase === 'failed' && urlRef.current !== undefined && <div className="doca-site-status">
          <Notice t={t} title={t('doca.site.failed')} retry={bump} action={{ label: t('doca.identity.chooseOther'), run: () => setEditing(true) }} />
        </div>}
      </SiteGuest>
    </div>
    {surface && <div className="doca-site-form doca-home-surface">
      <IdentityHero t={t} />
      <div className="doca-hero-content">
        <IdentityList t={t} doca={doca} signal={tab.signal} formOpen={adding} reloadKey={listVersion} loss={authLoss}
          onEmptinessChange={setNoIdentities} onSwitch={site.switchTo} onReconnect={site.reconnectWhenSessionLost}
          onAdd={onAdd} onEmpty={() => setAdding(true)} />
        {adding && <ConnectionForm doca={doca} t={t} site={currentSite?.() ?? ''} connectedSite={currentSite?.()} firstUse={noIdentities}
          onSignedIn={(login, password) => saveIdentity(doca, login, password)} onDone={site.finishSignIn} onCancel={() => setAdding(false)} />}
      </div>
    </div>}
  </div>
}

/** Main-column site view: the site at full width, with the identity surface on top when needed. */
export function DocaSitePanel({ t, doca, backToConversation, desktop, openInBrowser, resolveWorkspace, resolveUrl, initialUrl, hostInSidebar, noteUrl, currentSite }: {
  t: DocaTranslate
  doca: DocRemote
  backToConversation: () => void
  desktop?: PanelDesktopBridge
  openInBrowser?: (url: string) => void
  resolveWorkspace: (signal: AbortSignal) => Promise<string | undefined>
  resolveUrl: SiteUrlResolver
  initialUrl: () => string | undefined
  hostInSidebar: (url: string) => boolean
  noteUrl: (url: string) => void
  currentSite?: () => string
}) {
  const [editing, setEditing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [noIdentities, setNoIdentities] = useState(false)
  const closeOverlays = useCallback(() => { setAdding(false); setEditing(false) }, [])
  const onAdd = (): void => setAdding(value => !value)
  const site = useSiteSurface(resolveUrl, closeOverlays)
  const { attempt, phase, setPhase, setAuthed, authLoss, bump, urlRef, urlGetterRef, navigateRef, pendingIdentityRef, resolveUrlForGuest, needSetup, listVersion } = site
  const surface = needSetup || editing
  const toggleEditing = (): void => {
    setEditing(value => !value)
    // Re-read the connection so the form prefills from the site actually connected.
    void resolveUrl(new AbortController().signal).catch(() => {})
  }
  return <section className="doca-site" aria-label={t('doca.tab.home.title')}>
    <header className="doca-site-header" data-window-drag="">
      <Button size="sm" onClick={backToConversation} icon={<IconChevronLeftOutlineRegular size={16} />}>{t('doca.nav.backToConversation')}</Button>
      <span className="doca-site-title"><DocaMark />{t('doca.tab.home.title')}</span>
      <Tooltip label={t('doca.connection.edit')} side="bottom" delayMs={500} portal>
        <Button size="sm" className="doca-icon-button" aria-label={t('doca.connection.edit')} aria-expanded={editing}
          onClick={toggleEditing} icon={<IconSettingsOutlineRegular size={15} />} />
      </Tooltip>
      <Button size="sm" onClick={() => hostInSidebar(urlGetterRef.current())}>{t('doca.site.openInSidebar')}</Button>
    </header>
    <div className="doca-site-main">
      <SiteGuest t={t} doca={doca} desktop={desktop} attempt={attempt} urlRef={urlRef} urlGetterRef={urlGetterRef}
        identityRef={pendingIdentityRef} navigateRef={navigateRef} onPhase={setPhase} visible={!surface} onAuth={setAuthed}
        openInBrowser={openInBrowser}
        resolveWorkspace={resolveWorkspace} resolveUrl={resolveUrlForGuest} initialUrl={() => site.entryUrl() ?? initialUrl()} noteUrl={noteUrl}>
        {phase === 'failed' && urlRef.current !== undefined && <div className="doca-site-status">
          <Notice t={t} title={t('doca.site.failed')} retry={bump} action={{ label: t('doca.identity.chooseOther'), run: () => setEditing(true) }} />
        </div>}
      </SiteGuest>
      {surface && <div className="doca-site-status doca-site-form">
        <IdentityHero t={t} />
        <div className="doca-hero-content">
          <IdentityList t={t} doca={doca} formOpen={adding} reloadKey={listVersion} onEmptinessChange={setNoIdentities} loss={authLoss}
            onSwitch={site.switchTo} onReconnect={site.reconnectWhenSessionLost}
            onAdd={onAdd} onEmpty={() => setAdding(true)} />
          {adding && <ConnectionForm doca={doca} t={t} site={currentSite?.() ?? ''} connectedSite={currentSite?.()} firstUse={noIdentities}
            onSignedIn={(login, password) => saveIdentity(doca, login, password)} onDone={site.finishSignIn} onCancel={() => setAdding(false)} />}
        </div>
      </div>}
    </div>
  </section>
}

export function DocumentTab({ useTabInfo, doca, t, canOpenSidebarBrowser, openSiteView }: DocaTabProps) {
  const { tab } = useTabInfo()
  const resourceId = tab.navigation.address.slice(DOCUMENT_ADDRESS.length)
  return <DocumentViewPanel key={resourceId} doca={doca} t={t} resourceId={resourceId} signal={tab.signal}
    openTab={canOpenSidebarBrowser ? tab.actions.openTab : undefined} openSiteView={openSiteView} bindCommands={tab.actions.bindCommands} />
}

function DocumentViewPanel({ doca, t, resourceId, signal, openTab, openSiteView, bindCommands }: {
  doca: DocRemote; t: DocaTranslate; resourceId: string; signal?: AbortSignal; openTab?: BrowserTab
  openSiteView?: () => void
  bindCommands?: (commands: { refresh: () => void }) => () => void
}) {
  const connection = useRequest(inner => doca.status(inner), doca, signal)
  const request = useRequest(async inner => {
    const result = await doca.document({ resourceId }, inner)
    if (!result.ok) return { result }
    const canvas = result.value.format === 'canvas' ? await doca.canvasImage({ resourceId }, inner) : undefined
    return { result, canvas: canvas?.ok ? canvas.value : undefined }
  }, resourceId, signal)
  const reload = useRef(request.reload)
  reload.current = request.reload
  useEffect(() => bindCommands?.({ refresh: () => reload.current() }), [bindCommands])
  const site = connection.value?.ok ? connection.value.value.serverUrl : ''
  const browse = connection.value?.ok && connection.value.value.openInBrowserTab ? openTab : undefined
  const data = request.value?.result
  if (request.loading) return <Loading text={t('doca.tab.document.loading')} />
  if (!data?.ok) return <section className="doca-doc">
    <Notice t={t} title={t('doca.tab.document.connectionLost')} code={data?.error.code} retry={request.reload} />
    {data?.error.code === 'doca/not-found' && <WebsiteLink site={site} resourceId={resourceId} openTab={browse} openSiteView={openSiteView}>{t('doca.tab.document.requestAccess')}</WebsiteLink>}
  </section>
  const view = data.value
  return <article className="doca-doc">
    <header className="doca-doc-header">
      <div><FormatIcon format={view.format} t={t} /><h2>{view.title || t('doca.document.untitled')}</h2></div>
      <IconButton label={t('doca.document.refresh')} onClick={request.reload}><IconRefreshOutlineRegular size={15} /></IconButton>
      <p className="doca-meta">{t(formatKey(view.format))}{view.version === undefined ? '' : ` · v${view.version}`}</p>
    </header>
    <div className="doca-doc-body">
      {view.truncated && <p className="doca-notice">{t('doca.tab.document.tooLong')}</p>}
      <DocumentBody t={t} view={view} canvas={request.value?.canvas} />
    </div>
    <footer className="doca-reader-actions"><WebsiteLink site={site} resourceId={resourceId} openTab={browse} openSiteView={openSiteView}>{t('doca.document.openFull')}</WebsiteLink></footer>
  </article>
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function array(value: unknown): unknown[] { return Array.isArray(value) ? value : [] }

function parseContent(content: string): unknown {
  try { return JSON.parse(content) } catch { return content }
}

function richText(value: unknown, depth = 0): ReactNode {
  if (depth > 16) return null
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map((item, i) => <span key={i}>{richText(item, depth + 1)}</span>)
  const node = record(value)
  let text = richText(node.text ?? node.children ?? node.content, depth + 1)
  if (node.bold === true) text = <strong>{text}</strong>
  if (node.italic === true) text = <em>{text}</em>
  if (node.code === true) text = <code>{text}</code>
  return text
}

/** Doca's rich-text headings are block types; imported documents may carry the level in `title` instead. */
const HEADING_TAGS = {
  'heading-one': 'h2', 'heading-two': 'h3', 'heading-three': 'h4', 'heading-four': 'h5', 'heading-five': 'h6',
} as const

function RichBody({ t, blocks }: { t: DocaTranslate; blocks: unknown[] }) {
  const listItems = (children: unknown): ReactNode => array(children).map((item, index) =>
    // A list item holds paragraph-like lines.
    <li key={index}>{array(record(item).children).map((line, lineIndex) =>
      <span key={lineIndex}>{lineIndex > 0 && <br />}{richText(record(line).children)}</span>)}</li>)
  return <div className="doca-rich">{blocks.map((value, i) => {
    const block = record(value)
    const type = String(block.type)
    const imported = /^h[1-5]$/u.exec(String(block.title))
    const heading = Object.hasOwn(HEADING_TAGS, type)
      ? HEADING_TAGS[type as keyof typeof HEADING_TAGS]
      : imported !== null ? (`h${Number(imported[0][1]) + 1}` as 'h2') : undefined
    if (heading !== undefined) { const Tag = heading; return <Tag key={i}>{richText(block.children)}</Tag> }
    if (type === 'code' || type === 'code-block') return <pre key={i}><code>{typeof block.code === 'string' ? block.code : richText(block.children)}</code></pre>
    if (type === 'table') return <div className="doca-table-scroll" key={i}><table><tbody>{array(block.children).map((row, j) =>
      <tr key={j}>{array(record(row).children).map((cell, k) => <td key={k}>{richText(record(cell).children)}</td>)}</tr>)}</tbody></table></div>
    if (['image', 'diagram', 'flowchart', 'mindmap'].includes(type)) return <p key={i} className="doca-meta">{t('doca.document.embeddedBlock')}</p>
    if (type === 'bulleted-list') return <ul key={i}>{listItems(block.children)}</ul>
    if (type === 'numbered-list') return <ol key={i}>{listItems(block.children)}</ol>
    if (type === 'block-quote' || type === 'blockquote') {
      const inner = array(block.children)
      return <blockquote key={i}>{inner.length === 0
        ? richText(block.text)
        : inner.map((child, j) => <p key={j}>{richText(record(child).children ?? child)}</p>)}</blockquote>
    }
    if (type === 'divider' || type === 'hr') return <hr key={i} />
    if (type === 'todo' || block.list === 'checkbox') return <p key={i} className="doca-todo"><input type="checkbox" checked={block.checked === true} readOnly disabled />{richText(block.children ?? block.text)}</p>
    if (block.list === 'ul') return <ul key={i}><li>{richText(block.children)}</li></ul>
    if (block.list === 'ol') return <ol key={i}><li>{richText(block.children)}</li></ol>
    return <p key={i}>{richText(block.children ?? block.text ?? block.content)}</p>
  })}</div>
}

function DocumentBody({ t, view, canvas }: { t: DocaTranslate; view: DocumentView; canvas?: ImageContent }) {
  const outline = record(view.outline.raw)
  if (view.truncated && (view.format === 'rich_text' || view.format === 'markdown')) {
    const headings = array(outline.headings ?? outline.blocks).map(record).filter(row => typeof (row.preview ?? row.text) === 'string').slice(0, 30)
    return headings.length ? <ul>{headings.map((item, i) => <li key={i}>{String(item.preview ?? item.text)}</li>)}</ul> : null
  }
  if (view.format === 'markdown') {
    const source = parseContent(view.content)
    return <pre className="doca-md">{typeof source === 'string' ? source : String(record(source).text ?? record(source).markdown ?? '')}</pre>
  }
  if (view.format === 'rich_text') {
    const content = parseContent(view.content)
    return Array.isArray(content) ? <RichBody t={t} blocks={content} /> : <p className="doca-meta">{t('doca.document.noOutline')}</p>
  }
  if (view.format === 'canvas') {
    const mime = canvas?.mimeType
    const raster = mime && ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mime) && /^[a-z0-9+/]+={0,2}$/iu.test(canvas.base64)
    return <section className="doca-structure"><h3>{t('doca.document.objects')}</h3>
      <p className="doca-meta">{t('doca.document.objectCount', { count: Number(outline.childCount ?? array(outline.children).length) })}</p>
      {raster ? <img className="doca-canvas-image" alt={t('doca.document.canvasPreview')} src={`data:${mime};base64,${canvas.base64}`} /> : <p className="doca-meta">{t('doca.document.canvasMissing')}</p>}
    </section>
  }
  const sheets = view.format === 'spreadsheet'
  const entries = array(sheets ? outline.sheets : outline.slides).map(record)
  if (entries.length === 0) return <p className="doca-meta">{t('doca.document.noOutline')}</p>
  return <section className="doca-structure"><h3>{t(sheets ? 'doca.document.sheets' : 'doca.document.slides')}</h3><ol>
    {entries.map((entry, i) => <li key={i}>{typeof entry.name === 'string' && entry.name ? entry.name : `${i + 1}`}
      {sheets && typeof entry.rowCount === 'number' && typeof entry.columnCount === 'number' && <span className="doca-meta">{t('doca.document.sheetSize', { rows: entry.rowCount, columns: entry.columnCount })}</span>}
    </li>)}
  </ol></section>
}
