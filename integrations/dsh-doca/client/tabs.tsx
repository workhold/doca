import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  Button, Input, StateDot, Tooltip,
  IconChevronLeftOutlineRegular, IconDeliverDocRegular, IconGlobeOutlineRegular,
  IconPanelLeftOutlineRegular, IconPlusOutlineRegular, IconRefreshOutlineRegular, IconSettingsOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type en from '../locale/en.json'
import type { SignInInput } from '../src/account/connection.js'
import type { LedgerEntry } from '../src/ledger/ledger.js'
import type { UiConnectionState, UiOutcome } from '../src/queries/service.js'
import type { DocumentView, ImageContent, SearchPage } from '../src/reading/reading.js'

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
  resolveWorkspaceFor?: (sessionId: string, signal: AbortSignal) => Promise<string | undefined>
  resolveUrl?: (signal: AbortSignal) => Promise<string | undefined>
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
  websiteLoginInfo: (args: { id?: string }, signal?: AbortSignal) => Promise<UiOutcome<{ username: string; password: string; mcpToken: string }>>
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

function Notice({ t, title, code, retry }: { t: DocaTranslate; title: string; code?: string; retry?: () => void }) {
  return <div className="doca-notice" role="alert">
    <h3>{title}</h3>
    <p>{errorText(t, code)}</p>
    {retry && <Button size="sm" variant="outline" onClick={retry}>{t('doca.tab.document.retry')}</Button>}
  </div>
}

function Loading({ text, list = false }: { text: string; list?: boolean }) {
  return <div className={`doca-loading${list ? ' doca-loading-list' : ''}`} role="status" aria-label={text}>
    {list ? <div aria-hidden="true"><span /><span /><span /></div> : <StateDot state="ongoing" size={20} />}
  </div>
}

function IconButton({ label, children, onClick, disabled }: { label: string; children: ReactNode; onClick: (event: React.MouseEvent) => void; disabled?: boolean }) {
  return <Tooltip label={label} side="bottom" delayMs={500} portal>
    <Button size="sm" className="doca-icon-button" aria-label={label} onClick={onClick} disabled={disabled}>{children}</Button>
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

export function websiteUrl(site: string, resourceId?: string) {
  if (!site) return undefined
  try {
    const url = new URL(site)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    if (url.username || url.password || url.search) return undefined
    if (!url.pathname.endsWith('/')) url.pathname += '/'
    url.hash = resourceId === undefined ? '/documents?from=dsh&layout=compact' : `/r/${encodeURIComponent(resourceId)}`
    return url.href
  } catch { return undefined }
}

function WebsiteLink({ site, resourceId, openTab, children }: { site: string; resourceId?: string; openTab?: BrowserTab; children: ReactNode }) {
  const href = websiteUrl(site, resourceId)
  if (!href) return null
  return <a className="doca-web-link" href={href} target="_blank" rel="noopener noreferrer" onClick={event => {
    if (!openTab || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    // 先确保共享分区的网站会话有效（隐藏的嵌入视图里静默重连），
    // Browser 标签里就不会出现网站自己的登录页。
    void ensureWebsiteSession().catch(() => false).then(() => {
      try {
        openTab('browser', { params: { url: href } })
      } catch { /* 保留普通链接行为 */ }
    })
  }}><IconGlobeOutlineRegular size={15} />{children}</a>
}

/** 每个已挂载的嵌入视图注册一个“确保网站会话”钩子：把 URL 交给 DSH Browser
 * 标签之前调用，共享分区的会话先恢复，Browser 里就不会出现登录页。 */
const ensureSessionHooks = new Set<() => Promise<boolean>>()
export async function ensureWebsiteSession(timeoutMs = 12_000): Promise<boolean> {
  if (ensureSessionHooks.size === 0) return false
  const attempts = [...ensureSessionHooks].map(fn => fn().catch(() => false))
  const results = await Promise.race([
    Promise.allSettled(attempts).then(settled => settled.map(s => (s.status === 'fulfilled' ? s.value : false))),
    new Promise<boolean[]>(done => setTimeout(() => done([false]), timeoutMs)),
  ])
  return results.some(Boolean)
}

function ConnectionForm({ doca, t, site, signal, onDone, onCancel, connectedSite, onSignedIn }: {
  doca: DocRemote; t: DocaTranslate; site: string; signal?: AbortSignal; onDone: () => void; onCancel?: () => void
  connectedSite?: string
  onSignedIn?: (login: string, password: string) => void | Promise<void>
}) {
  const uid = useId()
  const pending = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [showPassword, setShowPassword] = useState(false)
  // 回显已保存的连接环境：服务地址由调用方传入，账号密码来自身份存储。
  useEffect(() => {
    let cancelled = false
    void doca.websiteLoginInfo({}, undefined).then(result => {
      if (cancelled || !result.ok) return
      const user = document.getElementById(`${uid}-login`) as HTMLInputElement | null
      const pass = document.getElementById(`${uid}-password`) as HTMLInputElement | null
      const set = (el: HTMLInputElement | null, value: string): void => {
        if (el === null || el.value !== '') return
        el.value = value
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }
      set(user, result.value.username)
      set(pass, result.value.password)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [doca, uid])
  useEffect(() => () => pending.current?.abort(), [])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current !== null) return
    const form = event.currentTarget
    const fields = new FormData(form)
    const serverUrl = String(fields.get('serverUrl') ?? '').trim()
    const login = String(fields.get('login') ?? '').trim()
    const password = String(fields.get('password') ?? '')
    if (!serverUrl || !login || !password) return
    const field = form.elements.namedItem('password') as HTMLInputElement
    field.value = ''
    const request = new AbortController()
    pending.current = request
    const attempt = signal === undefined ? request.signal : AbortSignal.any([request.signal, signal])
    setBusy(true)
    setError(undefined)
    try {
      const result = await doca.signIn({ serverUrl, login, password }, attempt)
      if (attempt.aborted) return
      if (result.ok) {
        await onSignedIn?.(login, password)
        onDone()
      } else setError(result.error.code)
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
      <p>{t(onCancel ? 'doca.connection.switchHint' : 'doca.connection.connectHint')}</p>
      {connectedSite && <p className="doca-meta">{t('doca.connection.current', { site: connectedSite })}</p>}
    </div>
    <form className="doca-signin" onSubmit={event => void submit(event)} aria-busy={busy}>
      <label htmlFor={`${uid}-site`}>{t('doca.connection.address')}</label>
      <Input id={`${uid}-site`} name="serverUrl" defaultValue={site} placeholder="https://docs.example.com" inputMode="url" autoCapitalize="off" spellCheck={false} maxLength={2048} required disabled={busy} aria-describedby={`${uid}-hint`} />
      <p id={`${uid}-hint`} className="doca-meta">{t('doca.connection.addressHint')}</p>
      <label htmlFor={`${uid}-login`}>{t('doca.connection.username')}</label>
      <Input id={`${uid}-login`} name="login" autoComplete="username" autoCapitalize="off" maxLength={254} required disabled={busy} />
      <label htmlFor={`${uid}-password`}>{t('doca.connection.password')}</label>
      <div className="doca-password-row">
        <Input id={`${uid}-password`} name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" maxLength={1024} required disabled={busy} />
        <Button size="sm" type="button" onClick={() => setShowPassword(value => !value)}>{t(showPassword ? 'doca.connection.hidePassword' : 'doca.connection.showPassword')}</Button>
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

/**
 * Shared embedded-website guest: lease, webview lifecycle, resize re-binding, and a
 * silent auto-relogin with the identity's stored credentials. The guest stays mounted
 * even while hidden so the silent sign-in can run underneath the identity surface;
 * the website's own login page is never shown to the user.
 */
function SiteGuest({ t, doca, desktop, resolveWorkspace, resolveUrl, initialUrl, noteUrl, attempt, urlRef, urlGetterRef, onPhase, onAuth, reloadRef, visible, children }: {
  t: DocaTranslate
  doca: DocRemote
  desktop?: PanelDesktopBridge
  resolveWorkspace: (signal: AbortSignal) => Promise<string | undefined>
  resolveUrl: (signal: AbortSignal) => Promise<string | undefined>
  initialUrl: () => string | undefined
  noteUrl: (url: string) => void
  attempt: number
  urlRef: { current: string | undefined }
  urlGetterRef: { current: () => string }
  reloadRef: { current: () => void }
  onPhase: (phase: SitePhase) => void
  onAuth: (authed: boolean) => void
  visible: boolean
  children?: ReactNode
}) {
  const [phase, setPhase] = useState<SitePhase>('loading')
  const [probed, setProbed] = useState(false)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const targetRef = useRef<string | undefined>(undefined)
  const elementRef = useRef<PanelWebviewElement | null>(null)
  const onAuthRef = useRef(onAuth)
  onAuthRef.current = onAuth
  const applyPhase = (next: SitePhase): void => {
    setPhase(next)
    onPhase(next)
  }
  useEffect(() => {
    const run = new AbortController()
    let lease: string | undefined
    let released = false
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    // 会话内一旦在线过，之后的掉线视为用户主动退出：不再自动重连，
    // 回到身份界面由用户决定；只有全新会话（重启、cookie 丢失）才静默重连。
    let everAuthed = false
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
      try {
        // 面板可能在插件连接仍在探测时打开：按时间预算重试（≤60s，每 4s 一次），
        // 避免开得太早卡在身份界面不再恢复。
        const workspace = await resolveWorkspace(run.signal)
        let url: string | undefined
        const deadline = Date.now() + 60_000
        while (!run.signal.aborted) {
          url = await resolveUrl(run.signal)
          if (url !== undefined || run.signal.aborted) break
          if (Date.now() > deadline) break
          await new Promise<void>(done => {
            retryTimer = setTimeout(done, 4000)
            run.signal.addEventListener('abort', () => { clearTimeout(retryTimer); done() }, { once: true })
          })
        }
        if (run.signal.aborted) return
        if (run.signal.aborted) return
        if (desktop === undefined || workspace === undefined || url === undefined) {
          urlRef.current = url
          applyPhase('failed')
          return
        }
        urlRef.current = url
        targetRef.current = url
        const reservation = await desktop.acquire(workspace)
        if (run.signal.aborted) {
          void desktop.release(reservation.lease).catch(() => {})
          return
        }
        lease = reservation.lease
        const element = document.createElement('webview') as PanelWebviewElement
        element.setAttribute('name', reservation.lease)
        element.setAttribute('partition', reservation.partition)
        element.setAttribute('allowpopups', '')
        element.setAttribute('src', `about:blank#${reservation.lease}`)
        element.className = 'doca-site-frame'
        const container = hostRef.current
        if (container === null) throw new Error('The site viewport is not mounted')
        element.addEventListener('dom-ready', () => {
          const target = targetRef.current
          if (target === undefined) return
          void element.loadURL(target).catch((error: unknown) => {
            console.error('Doca site view navigation failed', error)
          })
        }, { signal: run.signal })
        // The lease-bearing bootstrap document also fires did-navigate; only real
        // addresses update the tracked URL (kept apart from the load target).
        const observe = (event: Event): void => {
          if ((event as Event & { isMainFrame?: boolean }).isMainFrame === false) return
          const current = element.getURL()
          if (current && !current.startsWith('about:blank#')) {
            urlRef.current = current
            noteUrl(current)
          }
        }
        // If the website session is gone (app restart, cookie loss), sign back in
        // silently with the active identity's stored credentials — no login UI; the
        // website's own page appears when nothing usable is stored.
        let probeTimer: ReturnType<typeof setTimeout> | undefined
        let probeScheduled = false
        let probeAttempts = 0
        const guestSignIn = async (login: string, password: string): Promise<boolean> => {
          // Double stringify: the interpolated value must be a string literal,
          // otherwise fetch receives an object and serializes "[object Object]".
          const payload = JSON.stringify(JSON.stringify({ login, password }))
          const ok = await element.executeJavaScript(
            `fetch('/api/v1/auth/login', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: ${payload} }).then(r => r.ok).catch(() => false)`,
            true,
          )
          if (ok !== true) return false
          element.executeJavaScript('location.reload()', true).catch(() => {})
          return true
        }
        const probeAuth = (): void => {
          element.executeJavaScript(
            `fetch('/api/v1/bootstrap', { credentials: 'include' }).then(r => r.json()).then(d => Boolean(d.user)).catch(() => null)`,
            true,
          ).then(async (authed) => {
            if (run.signal.aborted || typeof authed !== 'boolean') return
            setProbed(true)
            onAuthRef.current(authed)
            if (authed !== false) {
              everAuthed = true
              return
            }
            if (everAuthed) return
            const storedResult = await doca.websiteLoginInfo({}, run.signal).catch(() => undefined)
            if (run.signal.aborted) return
            const stored = storedResult?.ok === true ? storedResult.value : undefined
            if (stored !== undefined && stored.password !== '' && stored.username !== ''
              && await guestSignIn(stored.username, stored.password).catch(() => false)) return
            // One-time migration: credentials saved client-side before identities
            // existed are tried, recorded into the identity store, and cleared.
            const legacy = readLegacyWebLogin()
            if (legacy && urlRef.current && await guestSignIn(legacy.login, legacy.password).catch(() => false)) {
              await doca.identitiesSave({ username: legacy.login, password: legacy.password }, run.signal).catch(() => {})
              clearLegacyWebLogin()
              return
            }
            // A sign-in's identity save and the plugin restart it triggers can race
            // this probe; retry a bounded number of times before leaving the guest
            // on the website's own page.
            if (probeAttempts < 2) {
              probeAttempts += 1
              probeTimer = setTimeout(() => { probeScheduled = false; probeAuth() }, 4000)
            }
          }).catch(() => {})
        }
        const scheduleProbe = (): void => {
          if (probeScheduled) return
          probeScheduled = true
          probeAttempts = 0
          probeTimer = setTimeout(() => { probeScheduled = false; probeAuth() }, 1500)
        }
        // 打开 DSH Browser 标签前的会话保障：探测 + 静默登录（同 guestSignIn 通道）。
        const ensureSession = async (): Promise<boolean> => {
          const current = elementRef.current
          if (current === null) return false
          const authed = await current.executeJavaScript(
            `fetch('/api/v1/bootstrap', { credentials: 'include' }).then(r => r.json()).then(d => Boolean(d.user)).catch(() => null)`,
            true,
          )
          if (authed === true || run.signal.aborted) return authed === true
          const storedResult = await doca.websiteLoginInfo({}, run.signal).catch(() => undefined)
          if (run.signal.aborted) return false
          const stored = storedResult?.ok === true ? storedResult.value : undefined
          if (stored === undefined || stored.password === '' || stored.username === '') return false
          return guestSignIn(stored.username, stored.password).catch(() => false)
        }
        ensureSessionHooks.add(ensureSession)
        run.signal.addEventListener('abort', () => { ensureSessionHooks.delete(ensureSession) }, { once: true })
        element.addEventListener('did-navigate', scheduleProbe, { signal: run.signal })
        element.addEventListener('did-navigate-in-page', scheduleProbe, { signal: run.signal })
        run.signal.addEventListener('abort', () => { clearTimeout(probeTimer); probeScheduled = false }, { once: true })
        element.addEventListener('did-navigate', observe, { signal: run.signal })
        element.addEventListener('did-navigate-in-page', observe, { signal: run.signal })
        element.addEventListener('destroyed', () => { if (!run.signal.aborted) applyPhase('failed') }, { signal: run.signal })
        elementRef.current = element
        container.replaceChildren(element)
        urlGetterRef.current = (): string => elementRef.current?.getURL() ?? urlRef.current ?? ''
        reloadRef.current = (): void => { element.executeJavaScript('location.reload()', true).catch(() => {}) }
        // Electron 的 webview 对百分比尺寸不可靠：容器尺寸一变（dock 展开、
        // 表面切换、面板动画）它内部的 guest 视图就停在旧尺寸，表现为“半截
        // 渲染”。显式像素尺寸 + 一帧隐藏强制重新绑定，这是该类 bug 的根治。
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
      teardown()
    }
  }, [attempt, desktop, resolveWorkspace, resolveUrl])
  return <div className="doca-site-body">
    <div className="doca-site-viewport" ref={hostRef} aria-hidden={!visible} style={visible ? undefined : { display: 'none' }} />
    {(phase === 'loading' || (phase === 'live' && !probed)) && <div className="doca-site-status"><Loading text={t('doca.site.loading')} /></div>}
    {children}
  </div>
}

/** 身份表格：服务地址 | 用户名 | 密码（点击可见）| MCP 密钥（宽屏显示，点击可见）| 操作。
 * 非活动行整行点击切换；列表为空时显示占位并触发 onEmpty（首次使用自动弹出连接表单）。 */
/** 已保存身份卡片：一行一身份的凭据行（头像 + 用户名 + 主机名 + 密码/MCP 胶囊 +
 * 选择/删除）。胶囊三态循环：点击揭示 → 再点复制完整值（已复制反馈）→ 再点收回。
 * “当前”跟随实际连接（配置行站点）而非 blob 标记，避免与真实连接不一致。 */
function IdentityList({ t, doca, onSwitch, onDelete, onAdd, onEmpty, signal, currentSite, formOpen }: {
  t: DocaTranslate
  doca: DocRemote
  /** 切换回调收到目标站点的 serverUrl（宿主提交 + guest 直达都靠它）。 */
  onSwitch: (site: string) => void
  onDelete: (id: string) => void
  onAdd: () => void
  onEmpty?: () => void
  signal?: AbortSignal
  currentSite?: string
  /** 连接表单是否展开：＋ 成为开合开关（旋转为 ×）。 */
  formOpen?: boolean
}) {
  const request = useRequest(inner => doca.identitiesList(inner), doca, signal)
  const activeId = request.value?.ok ? request.value.value.activeId : undefined
  const [secrets, setSecrets] = useState<Record<string, { password?: string; mcpToken?: string }>>({})
  const [revealed, setRevealed] = useState<Record<string, 'password' | 'mcp'>>({})
  const [copied, setCopied] = useState<Record<string, boolean>>({})
  const identities = request.value?.ok ? request.value.value.identities : []
  const identityKey = identities.map(identity => identity.id).join(',')
  useEffect(() => {
    if (identityKey === '') return
    let cancelled = false
    for (const id of identityKey.split(',')) {
      if (secrets[id] !== undefined) continue
      void doca.websiteLoginInfo({ id }, signal).then(result => {
        if (cancelled || !result.ok) return
        setSecrets(prev => ({ ...prev, [id]: { password: result.value.password, mcpToken: result.value.mcpToken } }))
      }).catch(() => {})
    }
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identityKey])
  const empty = !request.loading && request.value?.ok === true && identities.length === 0
  useEffect(() => { if (empty) onEmpty?.() }, [empty, onEmpty])
  if (request.loading) return <Loading text={t('doca.site.loading')} list />
  if (!request.value?.ok) return null
  const isActive = (identity: { id: string; serverUrl: string }): boolean =>
    currentSite !== undefined && currentSite !== ''
      ? identity.serverUrl === currentSite
      : identity.id === activeId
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
        area.value = value
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const ok = document.execCommand('copy')
        area.remove()
        return ok
      } catch { return false }
    }
  }
  // 胶囊三态循环：隐藏 → 揭示 → 复制（完整值，已复制反馈保持到下一次点击）
  // → 再点收回隐藏。
  const cycleSecret = (identity: { id: string }, kind: 'password' | 'mcp'): void => {
    if (revealed[identity.id] !== kind) {
      setRevealed(prev => ({ ...prev, [identity.id]: kind }))
      setCopied(prev => ({ ...prev, [identity.id]: false }))
      return
    }
    if (copied[identity.id] === true) {
      setRevealed(prev => { const next = { ...prev }; delete next[identity.id]; return next })
      setCopied(prev => { const next = { ...prev }; delete next[identity.id]; return next })
      return
    }
    const value = kind === 'password' ? secrets[identity.id]?.password : secrets[identity.id]?.mcpToken
    if (value === undefined || value === '') return
    void copyText(value).then(ok => {
      if (!ok) return
      setCopied(prev => ({ ...prev, [identity.id]: true }))
    })
  }
  const secretDisplay = (identity: { id: string }, kind: 'password' | 'mcp'): string => {
    if (revealed[identity.id] !== kind) return '••••••••'
    const value = kind === 'password' ? secrets[identity.id]?.password : secrets[identity.id]?.mcpToken
    if (value === undefined || value === '') return '—'
    return kind === 'mcp' ? `…${value.slice(-8)}` : value
  }
  const switchTo = (identity: { id: string; serverUrl: string }): void => {
    // 切换由宿主原子提交；传输错误可能与插件热重载竞态，按成功处理。
    void doca.identitiesSelect({ id: identity.id }, signal).catch(() => {})
    onSwitch(identity.serverUrl)
  }
  return <div className="doca-identities">
    <div className="doca-identity-head">
      <h3>{t('doca.identity.title')}</h3>
      <button type="button" className={formOpen === true ? 'doca-identity-add open' : 'doca-identity-add'}
        aria-label={t('doca.identity.add')} title={t('doca.identity.add')} onClick={onAdd}>
        <IconPlusOutlineRegular size={14} aria-hidden="true" />
      </button>
    </div>
    <div className="doca-identity-rows">
      {empty && <div className="doca-identity-empty">{t('doca.identity.empty')}</div>}
      {identities.map(identity => {
        const active = isActive(identity)
        return <div key={identity.id} className={active ? 'doca-identity-row active' : 'doca-identity-row switchable'}
          role={active ? undefined : 'button'}
          onClick={active ? undefined : () => switchTo(identity)}>
          <span className="doca-identity-avatar" aria-hidden="true">{(identity.username !== '' ? identity.username : 'D').slice(0, 1).toUpperCase()}</span>
          <span className="doca-identity-main" title={identity.serverUrl}>
            <span className="doca-identity-name">{identity.username !== '' ? identity.username : '—'}</span>
            <span className="doca-identity-host">{hostOf(identity.serverUrl)}</span>
          </span>
          <button type="button" className={copied[identity.id] === true && revealed[identity.id] === 'password' ? 'doca-secret-pill copied' : 'doca-secret-pill'}
            title={revealed[identity.id] === 'password' ? t('doca.identity.copy') : t('doca.connection.showPassword')}
            onClick={event => { event.stopPropagation(); cycleSecret(identity, 'password') }}>
            <span className="doca-secret-label">{copied[identity.id] === true && revealed[identity.id] === 'password' ? t('doca.identity.copied') : t('doca.connection.password')}</span>
            <span className="doca-secret-value">{secretDisplay(identity, 'password')}</span>
          </button>
          <button type="button" className="doca-secret-pill doca-secret-mcp"
            title={revealed[identity.id] === 'mcp' ? t('doca.identity.copy') : t('doca.identity.mcpKey')}
            onClick={event => { event.stopPropagation(); cycleSecret(identity, 'mcp') }}>
            <span className="doca-secret-label">{copied[identity.id] === true && revealed[identity.id] === 'mcp' ? t('doca.identity.copied') : t('doca.identity.mcpKey')}</span>
            <span className="doca-secret-value">{secretDisplay(identity, 'mcp')}</span>
          </button>
          {active
            ? <span className="doca-identity-current">{t('doca.identity.current')}</span>
            : <span className="doca-identity-actions">
              <button type="button" className="doca-identity-select" onClick={event => { event.stopPropagation(); switchTo(identity) }}>{t('doca.identity.select')}</button>
              <span className="doca-identity-del" role="button" title={t('doca.identity.delete')}
                onClick={event => {
                  event.stopPropagation()
                  void doca.identitiesRemove({ id: identity.id }, signal)
                    .catch(() => {})
                    .then(() => { onDelete(identity.id); request.reload() })
                }}>✕</span>
            </span>}
        </div>
      })}
    </div>
  </div>
}

/** 身份界面左侧的品牌区：借用 Docca 官网首屏的观感（渐变暖底、漂浮文档卡片、
 * 想法→方案→评审路径），纯插件自绘装饰，不依赖站点资源。 */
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

export function HomeTab({ useTabInfo, doca, sessionId, t, desktop, resolveWorkspaceFor, resolveUrl, noteUrl, initialUrl, currentSite, openInPanel }: DocaTabProps) {
  const { tab } = useTabInfo()
  const [section, setSection] = useState<'site' | 'activity'>('site')
  const [editing, setEditing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [phase, setPhase] = useState<SitePhase>('loading')
  const [authed, setAuthed] = useState<boolean | undefined>(undefined)
  const urlRef = useRef<string | undefined>(initialUrl?.())
  const urlGetterRef = useRef((): string => urlRef.current ?? '')
  const reloadRef = useRef((): void => {})
  const pendingSiteRef = useRef<string | undefined>(undefined)
  const resolveWorkspace = useCallback(
    (signal: AbortSignal) => resolveWorkspaceFor?.(sessionId, signal) ?? Promise.resolve(undefined),
    [sessionId, resolveWorkspaceFor],
  )
  const resolveUrlBase = resolveUrl ?? (async () => undefined)
  // 切换身份后连接状态有热重载窗口期，guest 直达选中站点，状态追上后交还。
  const resolveUrlWithOverride = useCallback(async (signal: AbortSignal) => {
    const pending = pendingSiteRef.current
    const resolved = await resolveUrlBase(signal).catch(() => undefined)
    if (resolved !== undefined && pending !== undefined) {
      try { if (new URL(resolved).origin === pending) pendingSiteRef.current = undefined } catch {}
    }
    if (pending !== undefined) return websiteUrl(pending)
    return resolved
  }, [resolveUrlBase])
  const recordIdentity = async (login: string, password: string): Promise<void> => {
    await doca.identitiesSave({ username: login, password }).catch(() => {})
  }
  const bump = (): void => setAttempt(value => value + 1)
  // 未配置连接或网页会话失效时回到身份界面；隐藏的 guest 在底下静默自动重连。
  const needSetup = (phase === 'failed' && urlRef.current === undefined) || authed === false
  const surface = section === 'site' && (needSetup || editing)
  return <div className="doca-home">
    <header className="doca-workbench-header">
      <div className="doca-identity"><DocaMark /><h2>{t('doca.tab.home.title')}</h2></div>
      <div className="doca-header-actions">
        <IconButton label={t('doca.site.showActivity')} onClick={() => setSection(value => value === 'site' ? 'activity' : 'site')}>
          <IconDeliverDocRegular size={15} />
        </IconButton>
        <IconButton label={t('doca.connection.edit')} onClick={() => setEditing(value => !value)}><IconSettingsOutlineRegular size={15} /></IconButton>
        {openInPanel && <IconButton label={t('doca.nav.openInPanel')} onClick={openInPanel}><IconPanelLeftOutlineRegular size={15} /></IconButton>}
      </div>
    </header>
    {!surface && section === 'activity' && <div className="doca-tab-scroll"><ActivityView doca={doca} t={t} sessionId={sessionId} signal={tab.signal}
      openDocument={id => tab.actions.openResource(`${DOCUMENT_ADDRESS}${encodeURIComponent(id)}`)} /></div>}
    {section === 'site' && <div className={surface ? 'doca-home-guest-collapsed' : 'doca-home-guest'}>
      <SiteGuest t={t} doca={doca} desktop={desktop} attempt={attempt} urlRef={urlRef} urlGetterRef={urlGetterRef}
        reloadRef={reloadRef} visible={!surface} onAuth={setAuthed}
        resolveWorkspace={resolveWorkspace} resolveUrl={resolveUrlWithOverride} initialUrl={initialUrl ?? (() => undefined)}
        noteUrl={noteUrl ?? (() => {})} onPhase={setPhase}>
        {phase === 'failed' && urlRef.current !== undefined && <div className="doca-site-status">
          <Notice t={t} title={t('doca.site.failed')} retry={bump} />
        </div>}
      </SiteGuest>
    </div>}
    {surface && <div className="doca-site-form doca-home-surface">
      <IdentityHero t={t} />
      <div className="doca-hero-content">
        <IdentityList t={t} doca={doca} signal={tab.signal} currentSite={currentSite?.()} formOpen={adding}
          onSwitch={site => { pendingSiteRef.current = site; setAdding(false); setAuthed(undefined); bump() }} onDelete={() => {}}
          onAdd={() => setAdding(value => !value)} onEmpty={() => setAdding(true)} />
        {adding && <ConnectionForm doca={doca} t={t} site={currentSite?.() ?? ''} connectedSite={currentSite?.()}
          onSignedIn={recordIdentity}
          onDone={() => { setAdding(false); bump() }}
          onCancel={() => setAdding(false)} />}
      </div>
    </div>}
  </div>
}

export function DocaSitePanel({ t, doca, backToConversation, desktop, resolveWorkspace, resolveUrl, initialUrl, hostInSidebar, noteUrl, currentSite }: {
  t: DocaTranslate
  doca: DocRemote
  backToConversation: () => void
  desktop?: PanelDesktopBridge
  resolveWorkspace: (signal: AbortSignal) => Promise<string | undefined>
  resolveUrl: (signal: AbortSignal) => Promise<string | undefined>
  initialUrl: () => string | undefined
  hostInSidebar: (url: string) => boolean
  noteUrl: (url: string) => void
  currentSite?: () => string
}) {
  const [attempt, setAttempt] = useState(0)
  const [phase, setPhase] = useState<SitePhase>('loading')
  const [editing, setEditing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [authed, setAuthed] = useState<boolean | undefined>(undefined)
  const urlRef = useRef<string | undefined>(initialUrl())
  const urlGetterRef = useRef((): string => urlRef.current ?? '')
  const reloadRef = useRef((): void => {})
  const pendingSiteRef = useRef<string | undefined>(undefined)
  // 切换身份后连接状态有热重载窗口期，guest 直达选中站点，状态追上后交还。
  const resolveUrlWithOverride = useCallback(async (signal: AbortSignal) => {
    const pending = pendingSiteRef.current
    const resolved = await resolveUrl(signal).catch(() => undefined)
    if (resolved !== undefined && pending !== undefined) {
      try { if (new URL(resolved).origin === pending) pendingSiteRef.current = undefined } catch {}
    }
    if (pending !== undefined) return websiteUrl(pending)
    return resolved
  }, [resolveUrl])
  const recordIdentity = async (login: string, password: string): Promise<void> => {
    await doca.identitiesSave({ username: login, password }).catch(() => {})
  }
  const bump = (): void => setAttempt(value => value + 1)
  // 未配置连接或网页会话失效时回到身份界面；隐藏的 guest 在底下静默自动重连。
  const needSetup = (phase === 'failed' && urlRef.current === undefined) || authed === false
  const surface = needSetup || editing
  const identityTable = <IdentityList t={t} doca={doca} currentSite={currentSite?.()} formOpen={adding}
    onSwitch={site => { pendingSiteRef.current = site; setAdding(false); setEditing(false); setAuthed(undefined); bump() }}
    onDelete={() => {}}
    onAdd={() => setAdding(value => !value)}
    onEmpty={() => setAdding(true)} />
  const connectForm = <ConnectionForm doca={doca} t={t} site={currentSite?.() ?? ''} connectedSite={currentSite?.()}
    onSignedIn={recordIdentity}
    onDone={() => { setAdding(false); setEditing(false); bump() }}
    onCancel={() => setAdding(false)} />
  return <section className="doca-site" aria-label={t('doca.tab.home.title')}>
    {/* currentSite comes from the parent's connection state and only feeds form prefill */}
    <header className="doca-site-header" data-window-drag="">
      <Button size="sm" onClick={backToConversation} icon={<IconChevronLeftOutlineRegular size={16} />}>{t('doca.nav.backToConversation')}</Button>
      <span className="doca-site-title"><DocaMark />{t('doca.tab.home.title')}</span>
      <Tooltip label={t('doca.connection.edit')} side="bottom" delayMs={500} portal>
        <Button size="sm" className="doca-icon-button" aria-label={t('doca.connection.edit')} onClick={() => setEditing(value => !value)} icon={<IconSettingsOutlineRegular size={15} />} />
      </Tooltip>
      <Button size="sm" onClick={() => hostInSidebar(urlGetterRef.current())}>{t('doca.site.openInSidebar')}</Button>
    </header>
    <div className="doca-site-main">
      <SiteGuest t={t} doca={doca} desktop={desktop} attempt={attempt} urlRef={urlRef} urlGetterRef={urlGetterRef}
        reloadRef={reloadRef} visible={!surface} onAuth={setAuthed}
        resolveWorkspace={resolveWorkspace} resolveUrl={resolveUrlWithOverride} initialUrl={initialUrl} noteUrl={noteUrl} onPhase={setPhase}>
        {phase === 'failed' && urlRef.current !== undefined && !surface && <div className="doca-site-status">
          <Notice t={t} title={t('doca.site.failed')} retry={bump} />
        </div>}
      </SiteGuest>
      {surface && <div className="doca-site-status doca-site-form">
        <IdentityHero t={t} />
        <div className="doca-hero-content">
          {identityTable}
          {adding && connectForm}
        </div>
      </div>}
    </div>
  </section>
}

export function DocumentTab({ useTabInfo, doca, t, canOpenSidebarBrowser }: DocaTabProps) {
  const { tab } = useTabInfo()
  const resourceId = tab.navigation.address.slice(DOCUMENT_ADDRESS.length)
  return <DocumentViewPanel key={resourceId} doca={doca} t={t} resourceId={resourceId} signal={tab.signal}
    openTab={canOpenSidebarBrowser ? tab.actions.openTab : undefined} bindCommands={tab.actions.bindCommands} />
}

function DocumentViewPanel({ doca, t, resourceId, signal, openTab, bindCommands }: {
  doca: DocRemote; t: DocaTranslate; resourceId: string; signal?: AbortSignal; openTab?: BrowserTab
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
    {data?.error.code === 'doca/not-found' && <WebsiteLink site={site} resourceId={resourceId} openTab={browse}>{t('doca.tab.document.requestAccess')}</WebsiteLink>}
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
    <footer className="doca-reader-actions"><WebsiteLink site={site} resourceId={resourceId} openTab={browse}>{t('doca.document.openFull')}</WebsiteLink></footer>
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

function RichBody({ t, blocks }: { t: DocaTranslate; blocks: unknown[] }) {
  return <div className="doca-rich">{blocks.map((value, i) => {
    const block = record(value)
    const text = richText(block.children ?? block.text ?? block.content)
    const heading = /^h[1-5]$/u.test(String(block.title)) ? `h${Number(String(block.title).slice(1)) + 1}` : undefined
    if (heading) { const Tag = heading as 'h2'; return <Tag key={i}>{text}</Tag> }
    if (block.type === 'code' || block.type === 'code-block') return <pre key={i}><code>{typeof block.code === 'string' ? block.code : text}</code></pre>
    if (block.type === 'table') return <div className="doca-table-scroll" key={i}><table><tbody>{array(block.children).map((row, j) =>
      <tr key={j}>{array(record(row).children).map((cell, k) => <td key={k}>{richText(record(cell).children)}</td>)}</tr>)}</tbody></table></div>
    if (['image', 'diagram', 'flowchart', 'mindmap'].includes(String(block.type))) return <p key={i} className="doca-meta">{t('doca.document.embeddedBlock')}</p>
    if (block.list === 'checkbox' || block.type === 'todo') return <p key={i} className="doca-todo"><input type="checkbox" checked={block.checked === true} readOnly disabled />{text}</p>
    if (block.list === 'ul') return <ul key={i}><li>{text}</li></ul>
    if (block.list === 'ol') return <ol key={i}><li>{text}</li></ol>
    return <p key={i}>{text}</p>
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
