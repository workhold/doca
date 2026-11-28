import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  Button, Input, SegmentedTabs, StateDot, Tooltip,
  IconChevronLeftOutlineRegular, IconDeliverDocRegular, IconGlobeOutlineRegular,
  IconPanelLeftOutlineRegular, IconRefreshOutlineRegular, IconSearchOutlineRegular, IconSettingsOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type en from '../locale/en.json'
import type { SignInInput } from '../src/account/connection.js'
import type { LedgerEntry } from '../src/ledger/ledger.js'
import type { UiConnectionState, UiOutcome } from '../src/queries/service.js'
import type { DocumentView, ImageContent, SearchPage } from '../src/reading/reading.js'

const DOCUMENT_ADDRESS = 'dsh-resource://doca-document/'
const SUGGESTIONS = [
  'doca.search.suggestion.collaboration', 'doca.search.suggestion.budget', 'doca.search.suggestion.notes',
] as const
const FORMATS = {
  rich_text: 'doca.format.rich_text', markdown: 'doca.format.markdown', spreadsheet: 'doca.format.spreadsheet',
  presentation: 'doca.format.presentation', canvas: 'doca.format.canvas',
} as const
type DocaKey = keyof typeof en
type DocaTranslate = (key: DocaKey, params?: Record<string, string | number>) => string
type QuerySelection = { site: string; text: string }
export type BrowserTab = (kind: 'browser', options: { params: { url: string } }) => void

/** Hand-written shape of the desktop browser lease bridge exposed on `dshDesktop`. */
export interface PanelDesktopBridge {
  acquire: (workspace: string) => Promise<{ lease: string; partition: string }>
  release: (lease: string) => Promise<void>
  onOpenRequested: (lease: string, listener: (url: string) => void) => () => void
}

interface PanelWebviewElement extends HTMLElement {
  loadURL(url: string): Promise<void>
  getURL(): string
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
}

export interface DocRemote {
  status: (signal?: AbortSignal) => Promise<UiOutcome<UiConnectionState>>
  refresh: (signal?: AbortSignal) => Promise<UiOutcome<UiConnectionState>>
  search: (args: { query: string }, signal?: AbortSignal) => Promise<UiOutcome<SearchPage>>
  document: (args: { resourceId: string }, signal?: AbortSignal) => Promise<UiOutcome<DocumentView>>
  canvasImage: (args: { resourceId: string }, signal?: AbortSignal) => Promise<UiOutcome<ImageContent>>
  ledger: (args: { sessionId: string }, signal?: AbortSignal) => Promise<UiOutcome<readonly LedgerEntry[]>>
  signIn: (args: SignInInput, signal?: AbortSignal) => Promise<UiOutcome<{ connected: true }>>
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

function IconButton({ label, children, onClick, disabled }: { label: string; children: ReactNode; onClick: () => void; disabled?: boolean }) {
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
    try {
      openTab('browser', { params: { url: href } })
      event.preventDefault()
    } catch { /* Keep the ordinary link if Browser is unavailable. */ }
  }}><IconGlobeOutlineRegular size={15} />{children}</a>
}

const CONNECTION_KEYS = {
  unconfigured: 'doca.onboarding.notConnected', connecting: 'doca.connection.connecting',
  ready: 'doca.connection.ready', failed: 'doca.connection.failed',
} as const
const DOTS = { unconfigured: 'idle', connecting: 'ongoing', ready: 'done', failed: 'error' } as const

function ConnectionForm({ doca, t, site, signal, onDone, onCancel }: {
  doca: DocRemote; t: DocaTranslate; site: string; signal?: AbortSignal; onDone: () => void; onCancel?: () => void
}) {
  const uid = useId()
  const pending = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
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
      if (result.ok) onDone()
      else setError(result.error.code)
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
    </div>
    <form className="doca-signin" onSubmit={event => void submit(event)} aria-busy={busy}>
      <label htmlFor={`${uid}-site`}>{t('doca.connection.address')}</label>
      <Input id={`${uid}-site`} name="serverUrl" defaultValue={site} placeholder="https://docs.example.com" inputMode="url" autoCapitalize="off" spellCheck={false} maxLength={2048} required disabled={busy} aria-describedby={`${uid}-hint`} />
      <p id={`${uid}-hint`} className="doca-meta">{t('doca.connection.addressHint')}</p>
      <label htmlFor={`${uid}-login`}>{t('doca.connection.username')}</label>
      <Input id={`${uid}-login`} name="login" autoComplete="username" autoCapitalize="off" maxLength={254} required disabled={busy} />
      <label htmlFor={`${uid}-password`}>{t('doca.connection.password')}</label>
      <Input id={`${uid}-password`} name="password" type="password" autoComplete="current-password" maxLength={1024} required disabled={busy} />
      {error && <p className="doca-form-error" role="alert">{errorText(t, error)}</p>}
      <div className="doca-form-actions">
        <Button size="sm" variant="primary" type="submit" disabled={busy}>{t('doca.connection.submit')}</Button>
        {onCancel && <Button size="sm" onClick={onCancel} disabled={busy}>{t('doca.connection.cancel')}</Button>}
        {busy && <span role="status" className="doca-meta">{t('doca.connection.progress')}</span>}
      </div>
    </form>
  </section>
}

function Workbench({ doca, t, selection, onQuery, openDocument, openTab, sessionId, signal, onOpenPanel }: {
  doca: DocRemote; t: DocaTranslate; selection?: QuerySelection; onQuery: (query: QuerySelection) => void
  openDocument: (id: string) => void; openTab?: BrowserTab; sessionId?: string; signal?: AbortSignal
  onOpenPanel?: () => void
}) {
  const uid = useId()
  const [section, setSection] = useState<'search' | 'activity'>('search')
  const [editing, setEditing] = useState(false)
  const checkNext = useRef(false)
  const request = useRequest(inner => {
    const refresh = checkNext.current
    checkNext.current = false
    return refresh ? doca.refresh(inner) : doca.status(inner)
  }, doca, signal)
  const connection = request.value?.ok ? request.value.value : undefined
  const status = request.loading ? 'connecting' : connection?.state ?? 'failed'
  const site = connection?.serverUrl ?? ''
  const ready = status === 'ready'
  const setQuery = (text: string) => onQuery({ site, text })
  const refresh = () => { checkNext.current = true; request.reload() }
  const showSetup = editing || status === 'unconfigured' || (status === 'failed' && Boolean(site))
  const browse = connection?.openInBrowserTab ? openTab : undefined
  const activeSection = sessionId ? section : 'search'
  const searchId = `${uid}-search`
  const activityId = `${uid}-activity`
  return <div className="doca-home">
    <header className="doca-workbench-header">
      <div className="doca-identity"><DocaMark /><h2>{t('doca.tab.home.title')}</h2>
        <span className="doca-connection-status" role="status"><StateDot state={DOTS[status]} size={status === 'connecting' ? 13 : 7} />{t(CONNECTION_KEYS[status])}</span>
      </div>
      <div className="doca-header-actions">
        {onOpenPanel && <IconButton label={t('doca.nav.openInPanel')} onClick={onOpenPanel}><IconPanelLeftOutlineRegular size={15} /></IconButton>}
        {site && <IconButton label={t('doca.connection.edit')} onClick={() => setEditing(value => !value)} disabled={request.loading || !ready}><IconSettingsOutlineRegular size={15} /></IconButton>}
        <IconButton label={t('doca.connection.retry')} onClick={refresh} disabled={request.loading || editing}><IconRefreshOutlineRegular size={15} /></IconButton>
      </div>
      {site && <div className="doca-site" title={site}>{site}</div>}
    </header>
    {status === 'connecting' && <Loading text={t(CONNECTION_KEYS.connecting)} />}
    {status === 'failed' && <Notice t={t} title={t(CONNECTION_KEYS.failed)} code={connection?.reason} retry={refresh} />}
    {showSetup && <ConnectionForm key={`${site}:${editing}`} doca={doca} t={t} site={site} signal={signal}
      onDone={() => { onQuery({ site: '', text: '' }); setEditing(false); setSection('search'); request.reload() }}
      onCancel={editing && ready ? () => setEditing(false) : undefined} />}
    {ready && !editing && <>
      {sessionId && <SegmentedTabs size="sm" label={t('doca.nav.sections')} value={activeSection} onChange={setSection} items={[
        { value: 'search', id: searchId, panelId: `${searchId}-panel`, label: t('doca.nav.search') },
        { value: 'activity', id: activityId, panelId: `${activityId}-panel`, label: t('doca.tab.home.session.title') },
      ]} />}
      <section id={`${searchId}-panel`} role={sessionId ? 'tabpanel' : undefined} aria-labelledby={sessionId ? searchId : undefined} hidden={activeSection !== 'search'}>
        {activeSection === 'search' && <SearchView key={site} doca={doca} t={t} signal={signal} query={selection?.site === site ? selection.text : ''} onQuery={setQuery} openDocument={openDocument} />}
      </section>
      {sessionId && <section id={`${activityId}-panel`} role="tabpanel" aria-labelledby={activityId} hidden={activeSection !== 'activity'}>
        {activeSection === 'activity' && <ActivityView doca={doca} t={t} sessionId={sessionId} signal={signal} openDocument={openDocument} />}
      </section>}
    </>}
    {site && <footer className="doca-browse">
      <div><span>{t('doca.browser.browseHint')}</span><WebsiteLink site={site} openTab={browse}>{t('doca.browser.openDoca')}</WebsiteLink></div>
      <p>{t('doca.browser.homeHint')}</p>
    </footer>}
  </div>
}

function SearchView({ doca, t, signal, query, onQuery, openDocument }: {
  doca: DocRemote; t: DocaTranslate; signal?: AbortSignal; query: string; onQuery: (text: string) => void; openDocument: (id: string) => void
}) {
  const term = query.trim()
  const search = useRequest(inner => term ? doca.search({ query: term }, inner) : Promise.resolve(undefined), term, signal, 180)
  const label = t('doca.tab.home.search.placeholder')
  const page = search.value?.ok ? search.value.value : undefined
  return <div className="doca-search">
    <Input type="search" aria-label={label} placeholder={label} value={query} maxLength={500} icon={<IconSearchOutlineRegular size={16} />} onChange={event => onQuery(event.currentTarget.value)} />
    {!term && <div className="doca-empty"><h3>{label}</h3><p>{t('doca.search.startHelp')}</p>
      <div className="doca-suggestions">{SUGGESTIONS.map(key => <Button key={key} size="sm" variant="outline" onClick={() => onQuery(t(key))}>{t(key)}</Button>)}</div>
    </div>}
    {term && search.loading && <Loading text={t('doca.search.loading')} list />}
    {term && !search.loading && page === undefined && <Notice t={t} title={t('doca.search.failed')} code={search.value?.ok === false ? search.value.error.code : undefined} retry={search.reload} />}
    {page && <>
      <div className="doca-results-meta" role="status"><span>{t(page.hits.length === 1 ? 'doca.search.count.one' : 'doca.search.count.other', { count: page.hits.length })}</span>
        <span>{t(page.engine === 'ai' ? 'doca.search.semantic' : 'doca.search.keyword')}</span></div>
      {page.hits.length === 0 ? <div className="doca-empty"><h3>{t('doca.tab.home.search.empty')}</h3><p>{t('doca.search.emptyHelp')}</p></div> :
        <ul className="doca-results">{page.hits.map(hit => <li key={hit.resourceId}>
          <button type="button" className="doca-hit" onClick={() => openDocument(hit.resourceId)}>
            <FormatIcon format={hit.format} t={t} />
            <span className="doca-hit-text"><span>{hit.title || t('doca.document.untitled')}</span>{hit.snippet && <span className="doca-hit-snippet">{hit.snippet}</span>}</span>
          </button>
        </li>)}</ul>}
      {page.engine === 'keyword' && <p className="doca-meta">{t('doca.search.keywordHelp')}</p>}
    </>}
  </div>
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

export function HomeTab({ useTabInfo, doca, sessionId, t, canOpenSidebarBrowser, openInPanel }: DocaTabProps) {
  const { tab } = useTabInfo()
  const [selection, onQuery] = useState<QuerySelection>()
  return <Workbench doca={doca} t={t} selection={selection} onQuery={onQuery} signal={tab.signal} sessionId={sessionId}
    openDocument={id => tab.actions.openResource(`${DOCUMENT_ADDRESS}${encodeURIComponent(id)}`)}
    openTab={canOpenSidebarBrowser ? tab.actions.openTab : undefined}
    onOpenPanel={openInPanel} />
}

export function DocaSitePanel({ t, doca, backToConversation, desktop, resolveWorkspace, resolveUrl, initialUrl, hostInSidebar }: {
  t: DocaTranslate
  doca: DocRemote
  backToConversation: () => void
  desktop?: PanelDesktopBridge
  resolveWorkspace: (signal: AbortSignal) => Promise<string | undefined>
  resolveUrl: (signal: AbortSignal) => Promise<string | undefined>
  initialUrl: () => string | undefined
  hostInSidebar: (url: string) => boolean
}) {
  const [attempt, setAttempt] = useState(0)
  const [phase, setPhase] = useState<'loading' | 'live' | 'failed'>('loading')
  const hostRef = useRef<HTMLDivElement | null>(null)
  const urlRef = useRef<string | undefined>(initialUrl())
  const targetRef = useRef<string | undefined>(undefined)
  const elementRef = useRef<PanelWebviewElement | null>(null)
  useEffect(() => {
    const run = new AbortController()
    let lease: string | undefined
    let released = false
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
      setPhase('loading')
      try {
        const [workspace, url] = [await resolveWorkspace(run.signal), await resolveUrl(run.signal)]
        if (run.signal.aborted) return
        if (desktop === undefined || workspace === undefined || url === undefined) {
          urlRef.current = url
          setPhase('failed')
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
          if (current && !current.startsWith('about:blank#')) urlRef.current = current
        }
        element.addEventListener('did-navigate', observe, { signal: run.signal })
        element.addEventListener('did-navigate-in-page', observe, { signal: run.signal })
        element.addEventListener('destroyed', () => { if (!run.signal.aborted) setPhase('failed') }, { signal: run.signal })
        elementRef.current = element
        container.replaceChildren(element)
        setPhase('live')
      } catch {
        if (!run.signal.aborted) setPhase('failed')
      }
    }
    void mount()
    return () => {
      run.abort()
      teardown()
    }
  }, [attempt, desktop, resolveWorkspace, resolveUrl])
  const currentUrl = (): string => elementRef.current?.getURL() ?? urlRef.current ?? ''
  return <section className="doca-site" aria-label={t('doca.tab.home.title')}>
    <header className="doca-site-header" data-window-drag="">
      <Button size="sm" onClick={backToConversation} icon={<IconChevronLeftOutlineRegular size={16} />}>{t('doca.nav.backToConversation')}</Button>
      <span className="doca-site-title"><DocaMark />{t('doca.tab.home.title')}</span>
      <Button size="sm" onClick={() => hostInSidebar(currentUrl())}>{t('doca.site.openInSidebar')}</Button>
    </header>
    <div className="doca-site-body">
      <div className="doca-site-viewport" ref={hostRef} aria-hidden={phase !== 'live'} />
      {phase === 'loading' && <div className="doca-site-status"><Loading text={t('doca.site.loading')} /></div>}
      {phase === 'failed' && <div className="doca-site-status">
        <Notice t={t} title={t('doca.site.failed')} code={urlRef.current === undefined ? 'doca/not-configured' : undefined}
          retry={() => setAttempt(value => value + 1)} />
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
