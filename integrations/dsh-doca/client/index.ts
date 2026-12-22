import type { RemoteResult, TypertClientRemote } from '@deepseek-ai/dsh-typert-protocol'
import type { UiOutcome } from '../src/queries/service.js'
import { docaRemoteInfo } from './remote-info.js'
import { isSiteAddress, websiteUrl, withNarrowMarker } from './site-address.js'
import { DocaConversationAction, DocaPanelIcon, DocaSitePanel, DocumentTab, HomeTab, type DocRemote, type PanelDesktopBridge } from './tabs.js'
import en from '../locale/en.json' with { type: 'json' }
import zh from '../locale/zh.json' with { type: 'json' }

export const name = '@smartdoca/dsh-doca'

export const inject = ['remote', 'sidebarRightTabs', 'sidebarRight', 'slots', 'layout', 'locale', 'workspaces']

const DOCUMENT_TYPE_ID = '@smartdoca/dsh-doca/document'
const HOME_TYPE_ID = '@smartdoca/dsh-doca/home'
const HOME_KIND = 'doca-home'
const PANEL_ID = '@smartdoca/dsh-doca/panel'
const LOCALE = 'smartdoca'

type DocaNamespace = {
  [Method in keyof DocRemote]: (...args: Parameters<DocRemote[Method]>) =>
    Promise<RemoteResult<Awaited<ReturnType<DocRemote[Method]>>>>
}

/** Hand-written face of the workspace membership service the Browser page also consumes. */
interface WorkspaceSourceLike {
  getSnapshot(): { phase: string, items: readonly { path: string; sessionIds: readonly string[] }[] }
  subscribe(listener: () => void): () => void
}

/** Hand-written face of the layout's central-panel selection source. */
interface PanelInfoLike {
  getSnapshot(): { activePanelId: string | null }
  subscribe(listener: () => void): () => void
}

/** Hand-written structural face of the UI scope this client runs in. */
interface UiContext {
  remote: TypertClientRemote & { doca?: DocaNamespace }
  sidebarRightTabs: {
    register(definition: {
      id: string
      kind: string
      patterns?: readonly string[]
      canOpen?: (address: string) => boolean
      title?: (address: string) => string
      guide?: readonly { id: string; order: number; title: () => string; description: () => string; icon: unknown }[]
      keepMounted?: boolean
    }): () => void
  }
  sidebarRight: {
    openTab(kind: string, options?: { params: { url: string } }): void
    mounted: { getSnapshot(): string | undefined; subscribe(listener: () => void): () => void }
  }
  slots: {
    inject(name: string, setup: () => unknown): void
    register(definition: Record<string, unknown>, component: unknown): () => void
  }
  layout: {
    selectPanel(panelId: string | null): void
    panelInfo?: PanelInfoLike
  }
  locale: {
    register(namespace: string, dictionaries: Record<string, unknown>): () => void
    bind(namespace: string): (key: string, params?: Record<string, string | number>) => string
  }
  workspaces?: { list?: WorkspaceSourceLike }
  inject(services: readonly string[], setup: (ctx: UiContext) => void): Promise<void>
  effect(setup: () => unknown, label: string): unknown
}

function unwrap<T>(result: RemoteResult<UiOutcome<T>>): UiOutcome<T> {
  if (result.ok) return result.value
  return { ok: false, error: { code: result.error.code, message: 'Harness could not complete the Doca request.' } }
}

export async function apply(ctx: UiContext): Promise<void> {
  await ctx.remote.$mount(docaRemoteInfo)
  await ctx.inject(['remote.doca'], registerUi)
}

function registerUi(ctx: UiContext): void {
  const { doca: remote } = ctx.remote as TypertClientRemote & { doca: DocaNamespace }
  let panelSite = ''
  const doca: DocRemote = {
    status: async (signal) => {
      // The Web host reads status through the identity list and never mounts a guest.
      const result = unwrap(await remote.status(signal))
      if (result.ok && !signal?.aborted) panelSite = result.value.serverUrl
      return result
    },
    refresh: async (signal) => unwrap(await remote.refresh(signal)),
    search: async (args, signal) => unwrap(await remote.search(args, signal)),
    document: async (args, signal) => unwrap(await remote.document(args, signal)),
    canvasImage: async (args, signal) => unwrap(await remote.canvasImage(args, signal)),
    ledger: async (args, signal) => unwrap(await remote.ledger(args, signal)),
    signIn: async (args, signal) => unwrap(await remote.signIn(args, signal)),
    identitiesList: async (signal) => unwrap(await remote.identitiesList(signal)),
    identitiesSave: async (args, signal) => unwrap(await remote.identitiesSave(args, signal)),
    identitiesRemove: async (args, signal) => unwrap(await remote.identitiesRemove(args, signal)),
    identitiesSelect: async (args, signal) => unwrap(await remote.identitiesSelect(args, signal)),
    websiteLoginInfo: async (args, signal) => unwrap(await remote.websiteLoginInfo(args, signal)),
  }
  const desktopCarrier = (globalThis as { dshDesktop?: { protocolVersion: number; browser?: PanelDesktopBridge } }).dshDesktop
  const desktop = desktopCarrier?.protocolVersion === 1 ? desktopCarrier.browser : undefined
  const canOpenSidebarBrowser = desktop !== undefined
  // The last conversation surface that owned the sidebar, kept so the main site view
  // can share that workspace's browser storage (one website login for both surfaces).
  let lastSessionId: string | undefined = ctx.sidebarRight.mounted.getSnapshot()
  let panelUrl: string | undefined
  const layoutPanelInfo = (ctx as { layout?: { panelInfo?: PanelInfoLike } }).layout?.panelInfo
  // Where the website currently lives, persisted so the toggle survives plugin
  // reloads and app restarts (the sidebar tab restores its page after a restart).
  const siteLocationKey = 'doca.dsh-site-location'
  const siteLocation = (): 'panel' | 'sidebar' | undefined => {
    try {
      const value = localStorage.getItem(siteLocationKey)
      return value === 'sidebar' || value === 'panel' ? value : undefined
    } catch { return undefined }
  }
  const writeSiteLocation = (value: 'panel' | 'sidebar'): void => {
    try { localStorage.setItem(siteLocationKey, value) } catch {}
  }
  ctx.effect(() => layoutPanelInfo?.subscribe(() => {
    if (layoutPanelInfo.getSnapshot().activePanelId === PANEL_ID) writeSiteLocation('panel')
  }), 'doca site location memory')
  const resolveWorkspace = async (signal: AbortSignal): Promise<string | undefined> => {
    const source = (ctx as { workspaces?: { list?: WorkspaceSourceLike } }).workspaces?.list
    if (source === undefined) return undefined
    if (source.getSnapshot().phase !== 'ready') {
      await new Promise<void>((resolve, reject) => {
        const stop = source.subscribe(() => {
          if (source.getSnapshot().phase !== 'ready') return
          stop()
          signal.removeEventListener('abort', onAbort)
          resolve()
        })
        const onAbort = (): void => { stop(); reject(signal.reason) }
        signal.addEventListener('abort', onAbort, { once: true })
      })
    }
    signal.throwIfAborted()
    const items = source.getSnapshot().items
    if (lastSessionId !== undefined) {
      const found = items.find(item => item.sessionIds.some(id => id === lastSessionId))
      if (found !== undefined) return `cwd:${found.path}`
    }
    const first = items[0]
    if (first !== undefined) return `cwd:${first.path}`
    return lastSessionId !== undefined ? `session:${lastSessionId}` : undefined
  }
  /** The site's compact start page, `null` when the connection has settled without
   * one (unconfigured, or configured but unreachable), `undefined` while the answer
   * is still unknown (the status query itself failed, e.g. during a host reload). */
  const resolveUrl = async (signal: AbortSignal): Promise<string | null | undefined> => {
    // Re-read on every mount so a switched site takes effect at once. panelUrl is
    // owned by the surface hand-off and is not touched here.
    const status = await doca.status(signal)
    if (!status.ok) return undefined
    if (status.value.state !== 'ready') return null
    return websiteUrl(status.value.serverUrl) ?? null
  }
  // The sidebar tab stays mounted, so a hand-off cannot rely on a fresh mount to
  // read the page: the mounted view is told which page to show.
  let sidebarHandoff: ((url: string) => void) | undefined
  const onSidebarHandoff = (listener: (url: string) => void): (() => void) => {
    sidebarHandoff = listener
    return () => { if (sidebarHandoff === listener) sidebarHandoff = undefined }
  }
  // A URL the embedded site must not host goes outside the guest: another origin,
  // or a page of the site that is not one of its routes (the guest has no back
  // control). A page of the site itself needs the website session, which lives in
  // the dock's storage partition, so it opens in a Browser tab.
  const openInBrowser = (url: string): void => {
    // A link to another site, followed from the main-column view, must not close
    // that view: there is no conversation sidebar for a Browser tab while the site
    // fills the middle, and the reader wants the page back. DSH hands an http(s)
    // address the renderer opens this way to the system browser.
    if (layoutPanelInfo?.getSnapshot().activePanelId === PANEL_ID && !isSiteAddress(panelSite, url)) {
      window.open(url, '_blank', 'noopener,noreferrer')
      return
    }
    try {
      // A Browser tab lives in a conversation's sidebar. From the main-column view
      // there is none mounted, so the conversation comes back first.
      if (layoutPanelInfo?.getSnapshot().activePanelId === PANEL_ID) ctx.layout.selectPanel(null)
      ctx.sidebarRight.openTab('browser', { params: { url } })
    } catch { /* The host refused the tab; the guest stays where it is. */ }
  }
  // A reading tab sends the user here when the website session is gone, and has the
  // site view sign the partition in before it opens a Browser tab of its own.
  const showSiteView = (): void => {
    try { ctx.sidebarRight.openTab(HOME_KIND) } catch { /* No conversation sidebar is mounted; nothing to show. */ }
  }
  // Mirror of the Browser page's own workspace derivation for a known session, so the
  // sidebar site tab lands in the same storage partition as that session's tabs.
  let homeTabUrl: string | undefined
  const resolveWorkspaceFor = async (sessionId: string, signal: AbortSignal): Promise<string | undefined> => {
    const source = (ctx as { workspaces?: { list?: WorkspaceSourceLike } }).workspaces?.list
    if (source === undefined) return undefined
    if (source.getSnapshot().phase !== 'ready') {
      await new Promise<void>((resolve, reject) => {
        const stop = source.subscribe(() => {
          if (source.getSnapshot().phase !== 'ready') return
          stop()
          signal.removeEventListener('abort', onAbort)
          resolve()
        })
        const onAbort = (): void => { stop(); reject(signal.reason) }
        signal.addEventListener('abort', onAbort, { once: true })
      })
    }
    signal.throwIfAborted()
    const found = source.getSnapshot().items.find(item => item.sessionIds.some(id => id === sessionId))
    return found !== undefined ? `cwd:${found.path}` : `session:${sessionId}`
  }
  let opening = false
  const openDoca = async (): Promise<void> => {
    if (opening) return
    const sessionId = ctx.sidebarRight.mounted.getSnapshot()
    if (sessionId === undefined) return
    opening = true
    try {
      const status = await doca.status().catch(() => undefined)
      if (ctx.sidebarRight.mounted.getSnapshot() !== sessionId) return
      const site = status?.ok && status.value.state === 'ready' ? status.value.serverUrl : ''
      const url = site === '' ? undefined : websiteUrl(site)
      if (url !== undefined) panelUrl ??= url
      // The conversation action is a surface switch: the site view in the middle
      // goes to the sidebar, a site hosted in the sidebar comes back to the middle,
      // and with neither present it opens the sidebar view.
      if (layoutPanelInfo?.getSnapshot().activePanelId === PANEL_ID) {
        if (hostInSidebar(panelUrl ?? url ?? '')) return
        ctx.sidebarRight.openTab(HOME_KIND)
        return
      }
      if (siteLocation() === 'sidebar') {
        // The middle view resumes from the page the sidebar view is showing, as it does
        // for the tab header's own button; before this the page the sidebar had moved on
        // to was left behind and the column reopened on the page it last showed itself.
        if (homeTabUrl !== undefined) panelUrl = withNarrowMarker(panelSite, homeTabUrl)
        writeSiteLocation('panel')
        ctx.layout.selectPanel(PANEL_ID)
        return
      }
      ctx.sidebarRight.openTab(HOME_KIND)
      writeSiteLocation('sidebar')
    } catch {
      // The host may refuse a tab or panel while it is re-mounting; the next click retries.
    } finally {
      opening = false
    }
  }
  // Hand the website from the main site view to the sidebar Docca view (the
  // plugin tab: compact site, identity surface, and the back-to-panel button).
  // The retained conversation's raw Browser tab stays for document opens.
  const hostInSidebar = (url: string): boolean => {
    panelUrl = withNarrowMarker(panelSite, url)
    // The sidebar view shows the page the middle view was showing, whether it is
    // mounted already or mounts for this hand-off.
    homeTabUrl = url
    sidebarHandoff?.(url)
    writeSiteLocation('sidebar')
    ctx.layout.selectPanel(null)
    if (ctx.sidebarRight.mounted.getSnapshot() === undefined) {
      ctx.layout.selectPanel(PANEL_ID)
      writeSiteLocation('panel')
      return false
    }
    try {
      ctx.sidebarRight.openTab(HOME_KIND)
      return true
    } catch {
      ctx.layout.selectPanel(PANEL_ID)
      writeSiteLocation('panel')
      return false
    }
  }
  const openInPanel = (): void => {
    // The middle view resumes from the page the sidebar view was showing. The page
    // carries the marker again: the panel's webview starts without the tab's stored
    // layout choice, and the site keeps its compact presentation in the middle too.
    if (homeTabUrl !== undefined) panelUrl = withNarrowMarker(panelSite, homeTabUrl)
    writeSiteLocation('panel')
    ctx.layout.selectPanel(PANEL_ID)
  }
  ctx.effect(() => ctx.sidebarRight.mounted.subscribe(() => {
    const mounted = ctx.sidebarRight.mounted.getSnapshot()
    if (mounted !== undefined) lastSessionId = mounted
  }), 'doca last session memory')
  ctx.effect(installStyles, 'doca styles')
  ctx.effect(() => ctx.locale.register(LOCALE, { en, zh }), 'doca dictionaries')
  const t = ctx.locale.bind(LOCALE)
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: DOCUMENT_TYPE_ID,
    kind: 'doca-document',
    patterns: ['dsh-resource://doca-document/**'],
    canOpen: (address: string) => address.startsWith('dsh-resource://doca-document/'),
    title: (address: string) => `Doca · ${address.slice(address.lastIndexOf('/') + 1, address.lastIndexOf('/') + 12)}…`,
  }), 'doca document type')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: DOCUMENT_TYPE_ID, locale: LOCALE,
      inject: () => ({ doca, canOpenSidebarBrowser, openInPanel, openSiteView: showSiteView }) },
    DocumentTab,
  )), 'doca document body')
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: HOME_TYPE_ID,
    kind: HOME_KIND,
    // Keep the embedded site alive while another tab or a main panel is in front:
    // the open page, scroll and editor state survive, and the guest is not rebuilt.
    keepMounted: desktop !== undefined,
    title: () => t('doca.tab.home.title'),
    guide: [{
      id: HOME_KIND,
      order: 40,
      title: () => t('doca.nav.guideTitle'),
      description: () => t('doca.nav.guideDescription'),
      icon: DocaPanelIcon,
    }],
  }), 'doca home type')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: HOME_TYPE_ID, locale: LOCALE,
      inject: () => ({
        doca,
        canOpenSidebarBrowser,
        openInPanel,
        desktop,
        openInBrowser,
        onSidebarHandoff,
        resolveWorkspaceFor,
        resolveUrl,
        noteUrl: (url: string) => { homeTabUrl = url },
        initialUrl: () => homeTabUrl,
        currentSite: () => panelSite,
      }) },
    HomeTab,
  )), 'doca home body')
  ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: PANEL_ID, locale: LOCALE,
    inject: () => ({
      doca,
      backToConversation: () => ctx.layout.selectPanel(null),
      desktop,
      openInBrowser,
      resolveWorkspace,
      resolveUrl,
      initialUrl: () => panelUrl,
      hostInSidebar,
      noteUrl: (url: string) => { panelUrl = url },
      currentSite: () => panelSite,
    }),
  }, DocaSitePanel)), 'doca main panel')
  ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: PANEL_ID, order: 15, label: () => t('doca.tab.home.title'),
  }, DocaPanelIcon)), 'doca sidebar shortcut')
  ctx.effect(() => ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
    name: 'conversation.session.header.actions', id: name, order: 30, locale: LOCALE,
    inject: () => ({ openDoca }),
  }, DocaConversationAction)), 'doca conversation shortcut')
}

export type { RemoteResult }

function installStyles(): () => void {
  const tag = document.createElement('style')
  tag.dataset.owner = '@smartdoca/dsh-doca'
  tag.textContent = `
    button.doca-conversation-action { padding-inline: 6px; white-space: nowrap; }
    @container (max-width: 460px) {
      .doca-conversation-action > span:last-child { display: none; }
    }
    .doca-site {
      display: flex; flex-direction: column; height: 100%; min-width: 0;
      background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary);
    }
    .doca-site-header {
      display: flex; align-items: center; gap: 8px; flex: none;
      padding: calc(10px + var(--dsh-frame-top-clearance, 0px)) 12px 10px;
      border-bottom: 1px solid var(--dsw-alias-border-l3);
    }
    .doca-site-title { display: flex; align-items: center; gap: 6px; margin-inline: auto; font-weight: 500; }
    .doca-site-body { display: flex; flex: 1 1 auto; min-height: 0; position: relative; }
    .doca-site-viewport { display: flex; flex: 1 1 auto; min-width: 0; min-height: 0; }
    .doca-site-frame {
      display: flex; flex: 1 1 auto; min-width: 0; min-height: 0;
      border: 0; background: var(--dsw-alias-bg-base); -webkit-app-region: no-drag;
    }
    /* Opaque: it covers the guest until its first probe settles, so a page that
     * is not signed in yet, a foreign page being turned back, or a failed load is
     * never what the user sees under the notice. */
    .doca-site-status {
      position: absolute; inset: 0; display: grid; place-items: center; padding: 16px;
      background: var(--dsw-alias-bg-base);
    }
    .doca-site-main { position: relative; display: flex; flex: 1 1 auto; min-height: 0; container-type: inline-size; }

    /* Identity surface: a full view, not a popup. Wide containers add the Docca
     * landing look (brand column on the left, credentials column on the right);
     * narrow ones (the right sidebar) show the credentials column only. */
    .doca-site-form {
      background: var(--dsw-alias-bg-base);
      display: flex; flex-direction: column; align-items: center;
      gap: 12px; padding: clamp(8px, 3cqi, 20px); overflow: auto;
    }
    .doca-hero { display: none; pointer-events: none; }
    .doca-hero-content {
      display: flex; flex-direction: column; align-items: center; gap: 12px;
      width: 100%; max-width: 500px; margin: auto; min-width: 0; flex: none;
    }
    /* margin: auto centres the column while it fits and falls back to zero when it
     * overflows, so the top of an overflowing column stays reachable. */
    .doca-hero-content > * {
      width: 100%; flex: 0 0 auto; box-sizing: border-box;
      background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l2);
      border-radius: var(--dsw-radius-lg);
    }
    @container (min-width: 920px) {
      .doca-site-form {
        background: linear-gradient(160deg, #faf6ef 0%, #ece7f6 58%, #e4defa 100%);
        display: grid; grid-template-columns: minmax(0, 1fr) minmax(470px, 1.05fr); align-items: center;
        gap: 40px; padding: 36px 44px;
      }
      .doca-hero { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
    }
    .doca-hero h3 {
      margin: 0; font-size: 28px; line-height: 1.3; font-weight: 700; letter-spacing: 0.01em;
      color: #4c46b5;
    }
    .doca-hero p { margin: 0; font-size: 14px; color: #6d6a80; }
    .doca-hero-cards { position: relative; height: 168px; }
    .doca-hero-card {
      position: absolute; background: #fff; border-radius: 12px; padding: 12px 14px;
      box-shadow: 0 12px 32px rgba(48, 44, 92, 0.14); color: #3b3950; font-size: 12px;
      line-height: 1.7; white-space: pre-line; animation: doca-hero-float 7s ease-in-out infinite alternate;
    }
    .doca-hero-card::first-line { font-weight: 500; }
    .doca-hero-card-a { left: 0; top: 4px; width: 200px; transform: rotate(-3deg); }
    .doca-hero-card-b { right: 0; top: 58px; width: 178px; transform: rotate(2.4deg); animation-delay: -3.5s; }
    .doca-hero-path { font-size: 12px; color: #5d5a75; }
    @keyframes doca-hero-float { from { translate: 0 -5px; } to { translate: 0 6px; } }
    @media (prefers-reduced-motion: reduce) { .doca-hero-card { animation: none; } }
    /* Dark theme: the same wash and floating cards, on the host's dark base, so the
     * brand column belongs to the credentials column beside it. */
    @container (min-width: 920px) {
      body[data-ds-dark-theme] .doca-site-form {
        background: linear-gradient(160deg, var(--dsw-alias-bg-base) 0%,
          color-mix(in srgb, var(--dsw-static-violet-400) 8%, var(--dsw-alias-bg-base)) 58%,
          color-mix(in srgb, var(--dsw-static-violet-400) 14%, var(--dsw-alias-bg-base)) 100%);
      }
    }
    body[data-ds-dark-theme] .doca-hero h3 { color: var(--dsw-static-violet-400); }
    body[data-ds-dark-theme] .doca-hero p { color: var(--dsw-alias-label-secondary); }
    body[data-ds-dark-theme] .doca-hero-path { color: var(--dsw-alias-label-tertiary); }
    body[data-ds-dark-theme] .doca-hero-card {
      background: color-mix(in srgb, var(--dsw-alias-label-primary) 6%, var(--dsw-alias-bg-base));
      box-shadow: 0 0 0 1px var(--dsw-alias-border-l2), 0 12px 32px rgba(0, 0, 0, 0.45);
      color: var(--dsw-alias-label-primary);
    }
    /* The sidebar surface is an in-flow block: it fills the tab and scrolls inside itself. */
    .doca-home .doca-site-form.doca-home-surface { position: static; flex: 1 1 auto; min-height: 0; }

    .doca-password-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .doca-password-row > :first-child { flex: 1 1 auto; min-width: 0; }
    .doca-identity-head { display: flex; align-items: center; justify-content: space-between; }
    .doca-identity-head h3 { margin: 0; font-size: 13px; }
    /* Use the whole row for actions when the identity card is narrow. */
    .doca-identities {
      display: grid; gap: 10px; padding: 16px;
      container-type: inline-size; container-name: doca-card;
    }
    .doca-identities h3 { margin: 0; font-size: 13px; }
    .doca-identity-add {
      width: 28px; height: 28px; display: grid; place-items: center; padding: 0;
      border: 1px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-sm);
      background: transparent; color: var(--dsw-alias-label-primary); cursor: pointer;
      transition: transform 200ms ease, background 160ms ease;
    }
    @media (hover: hover) { .doca-identity-add:hover { background: var(--dsw-alias-interactive-bg-hover); } }
    /* About five two-line rows before the list scrolls inside the card. */
    .doca-identity-rows { display: grid; gap: 4px; max-height: 420px; overflow-y: auto; }
    /* Two lines: the name and the site address, then the pills and the actions under
     * them. The card is 540px at its widest, and on one line the controls of the
     * longer dictionary leave the name too little room to be read. The trail wraps
     * its own content where even that line is too narrow. */
    .doca-identity-row {
      display: grid; grid-template-columns: 30px minmax(0, 1fr); grid-template-rows: auto auto;
      align-items: center; gap: 4px 10px; padding: 9px 10px;
      border-radius: var(--dsw-radius-sm); font-size: 12px;
      transition: background 160ms ease;
    }
    .doca-identity-row.switchable { cursor: pointer; }
    @media (hover: hover) { .doca-identity-row.switchable:hover { background: var(--dsw-alias-interactive-bg-hover); } }
    .doca-identity-row.active { background: var(--dsw-alias-interactive-bg-hover); }
    .doca-identity-row.pending { opacity: 0.6; }
    .doca-identity-avatar {
      grid-column: 1; grid-row: 1;
      width: 30px; height: 30px; display: grid; place-items: center;
      border-radius: 999px; corner-shape: round;
      background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 16%, transparent);
      color: var(--dsw-alias-state-business-primary); font-weight: 500; font-size: 13px;
    }
    .doca-identity-main { grid-column: 2; grid-row: 1; display: grid; gap: 1px; min-width: 0; }
    .doca-identity-name { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .doca-identity-host {
      color: var(--dsw-alias-label-secondary); font-size: 11px;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .doca-secret-pill {
      display: inline-flex; align-items: center; gap: 6px; flex: none;
      padding: 4px 10px; border: 1px solid var(--dsw-alias-border-l2);
      border-radius: 999px; corner-shape: round;
      background: transparent; cursor: pointer; font-family: inherit; font-size: 11px; line-height: 1.4;
      color: var(--dsw-alias-label-secondary);
      transition: border-color 160ms ease, color 160ms ease;
    }
    @media (hover: hover) { .doca-secret-pill:hover { border-color: var(--dsw-alias-border-l3); color: var(--dsw-alias-label-primary); } }
    .doca-secret-value {
      color: var(--dsw-alias-label-primary); max-width: 132px;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .doca-secret-pill.copied, .doca-secret-pill.copied .doca-secret-value {
      border-color: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-state-business-primary);
    }
    .doca-credentials {
      grid-column: 1 / -1; display: flex; gap: 6px; flex-wrap: wrap;
      padding-top: 6px; border-top: 1px solid var(--dsw-alias-border-l2); cursor: default;
    }
    .doca-credentials .doca-secret-pill { max-width: 100%; min-height: 30px; }
    .doca-credentials-toggle {
      padding: 4px 0; color: var(--dsw-alias-label-secondary); cursor: pointer;
      background: none; border: none; font: inherit; min-height: 28px;
    }
    .doca-credentials-toggle:is(:hover, [aria-expanded=true]) { color: var(--dsw-alias-state-business-primary); }
    .doca-identity-connected { color: var(--dsw-alias-state-success-primary); }
    .doca-identity-trail {
      grid-column: 2; grid-row: 2; min-width: 0;
      display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px;
    }
    .doca-identity-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .doca-identity-select, .doca-identity-reconnect {
      padding: 3px 10px; font-family: inherit; font-size: 11px; cursor: pointer;
      border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm);
      background: transparent; color: var(--dsw-alias-label-primary); white-space: nowrap;
      transition: background 160ms ease, border-color 160ms ease;
    }
    @media (hover: hover) {
      .doca-identity-select:hover, .doca-identity-reconnect:hover { background: var(--dsw-alias-interactive-bg-hover); }
    }
    .doca-identity-reconnect { border-color: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-state-business-primary); }
    .doca-identity-del-confirm { color: var(--dsw-alias-state-error-primary); }
    .doca-identity-current { color: var(--dsw-alias-state-business-primary); font-weight: 500; flex: none; }
    .doca-identity-empty { padding: 16px 8px; text-align: center; color: var(--dsw-alias-label-secondary); font-size: 12px; }
    @container doca-card (max-width: 300px) {
      .doca-identity-trail { grid-column: 1 / -1; justify-content: space-between; }
    }

    .doca-home, .doca-doc {
      display: flex; flex-direction: column; gap: 12px; min-width: 0; padding: 12px;
      color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 1.5;
    }
    .doca-home { height: 100%; box-sizing: border-box; position: relative; container-type: inline-size; }
    /* The sidebar guest wrapper carries the flex height chain the guest relies on;
     * it collapses to zero while another section or the identity surface is shown. */
    .doca-home-guest { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }
    .doca-home-guest-collapsed { height: 0; flex: 0 0 auto; overflow: hidden; }
    .doca-tab-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; }
    .doca-home :is(h2, h3, p), .doca-doc :is(h2, h3, p) { margin: 0; }
    .doca-home :is(h2, h3), .doca-doc :is(h2, h3) { font-weight: 500; }
    .doca-workbench-header, .doca-doc-header {
      display: grid; align-items: center; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 8px;
    }
    .doca-workbench-header h2 { font-size: 14px; }
    .doca-identity, .doca-header-actions, .doca-doc-header > div {
      display: flex; align-items: center; gap: 6px; min-width: 0;
    }
    .doca-identity { flex-wrap: wrap; }
    .doca-mark, .doca-format-icon {
      display: inline-grid; place-items: center; width: 20px; height: 20px; flex: none;
      border-radius: var(--dsw-radius-sm); color: var(--dsw-static-blue-600);
    }
    .doca-mark { background: var(--dsw-static-blue-600); color: white; }
    .doca-format-icon { background: color-mix(in srgb, currentColor 12%, transparent); }
    .doca-format-icon[data-format=markdown] { color: var(--dsw-static-violet-600); }
    .doca-format-icon[data-format=spreadsheet] { color: var(--dsw-alias-state-success-primary); }
    .doca-format-icon[data-format=presentation] { color: var(--dsw-alias-state-error-primary); }
    .doca-format-icon[data-format=canvas] { color: var(--dsw-alias-state-warn-label); }
    body[data-ds-dark-theme] .doca-format-icon { color: var(--dsw-static-blue-400); }
    body[data-ds-dark-theme] .doca-format-icon[data-format=markdown] { color: var(--dsw-static-violet-400); }
    body[data-ds-dark-theme] .doca-format-icon[data-format=spreadsheet] { color: var(--dsw-static-green-400); }
    body[data-ds-dark-theme] .doca-format-icon[data-format=presentation] { color: var(--dsw-alias-state-error-primary); }
    body[data-ds-dark-theme] .doca-format-icon[data-format=canvas] { color: var(--dsw-static-amber-400); }
    .doca-meta, .doca-site { color: var(--dsw-alias-label-secondary); font-size: 12px; }
    .doca-home button.doca-icon-button, .doca-doc button.doca-icon-button, .doca-identities button.doca-icon-button { width: 28px; padding: 0; }
    .doca-setup {
      display: grid; gap: 16px; min-width: 0; padding: 16px;
      border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg);
    }
    .doca-site :is(.doca-setup h2, .doca-setup p) { margin: 0; }
    .doca-site-form .doca-meta { overflow-wrap: anywhere; }
    .doca-site-form .doca-setup { gap: 12px; font-size: 13px; }
    .doca-site-form .doca-signin input { box-sizing: border-box; width: 100%; }
    .doca-site-form .doca-form-actions button { min-height: 32px; }
    .doca-site-form .doca-setup-heading p, .doca-signin p { font-size: 12px; }
    @container (max-width: 400px) {
      .doca-site-form .doca-setup, .doca-site-form .doca-identities { padding: 12px; }
    }
    .doca-setup-heading { display: grid; grid-template-columns: auto 1fr; align-items: center; gap: 6px 8px; }
    .doca-setup-heading h2, .doca-doc-header h2 { font-size: 16px; overflow-wrap: anywhere; }
    .doca-setup-heading p { grid-column: 1 / -1; color: var(--dsw-alias-label-secondary); }
    .doca-signin { display: grid; gap: 5px; min-width: 0; }
    .doca-signin label:not(:first-child) { margin-block-start: 6px; }
    .doca-signin input { min-width: 0; }
    .doca-form-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-block-start: 6px; }
    .doca-form-error { color: var(--dsw-alias-state-error-primary); }
    .doca-home input::placeholder { color: var(--dsw-alias-label-secondary); }
    @media (pointer: coarse) { .doca-home input { font-size: max(16px, 1em); } }
    .doca-empty { display: grid; gap: 6px; justify-items: center; text-align: center; padding: 14px 12px 16px; overflow-wrap: anywhere; }
    .doca-empty h3 { font-size: 14px; }
    .doca-empty p { color: var(--dsw-alias-label-secondary); }
    .doca-results { list-style: none; margin: 0; padding: 0; }
    .doca-notice {
      display: grid; gap: 6px; justify-items: start; padding: 12px; overflow-wrap: anywhere;
      border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md);
    }
    .doca-notice p { color: var(--dsw-alias-label-secondary); }
    .doca-notice-actions { display: flex; flex-wrap: wrap; gap: 6px; }
    .doca-identity-note {
      margin: 0; padding: 8px 10px; border-radius: var(--dsw-radius-sm);
      background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary);
      font-size: 12px; overflow-wrap: anywhere;
    }
    .doca-loading { display: grid; place-items: center; min-height: 84px; }
    .doca-loading-list > div { width: 100%; display: grid; gap: 12px; padding: 8px; box-sizing: border-box; }
    .doca-loading-list span { height: 10px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-interactive-bg-hover); width: 75%; }
    .doca-loading-list span:nth-child(2) { width: 55%; }
    .doca-reader-actions { display: grid; gap: 5px; padding-block-start: 10px; border-top: 1px solid var(--dsw-alias-border-l2); }
    .doca-web-link {
      display: inline-flex; align-items: center; justify-self: start; gap: 5px; min-height: 28px; box-sizing: border-box;
      padding: 3px 8px; border: 1px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-sm);
      text-decoration: none; color: var(--dsw-alias-label-primary); font-weight: 500; overflow-wrap: anywhere;
    }
    .doca-web-link svg { flex: none; }
    .doca-activity-toolbar { display: flex; justify-content: end; }
    .doca-activity section { padding-block: 4px 8px; }
    .doca-activity-row { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px; padding: 4px; overflow-wrap: anywhere; }
    .doca-activity-title { max-width: 100%; overflow-wrap: anywhere; }
    .doca-doc-header > div { align-items: flex-start; }
    .doca-doc-header > p { grid-column: 1 / -1; }
    .doca-doc-body { overflow-wrap: anywhere; font-size: 14px; }
    .doca-doc-body p, .doca-doc-body h3 { margin-block: 8px; }
    .doca-doc-body :is(h2, h3, h4, h5, h6) { margin-block: 12px 4px; }
    .doca-doc-body blockquote { margin-block: 8px; padding-inline-start: 12px; border-inline-start: 2px solid var(--dsw-alias-border-l3); color: var(--dsw-alias-label-secondary); }
    .doca-doc-body pre { max-width: 100%; overflow: auto; white-space: pre-wrap; }
    .doca-doc-body :is(strong, b) { font-weight: 500; }
    .doca-canvas-image { max-width: 100%; height: auto; }
    .doca-table-scroll { overflow: auto; }
    .doca-doc-body td { border: 1px solid var(--dsw-alias-border-l3); padding: 4px 8px; }
    .doca-structure li > span { display: block; }
    .doca-todo { display: flex; gap: 6px; align-items: baseline; }
  `
  document.head.append(tag)
  return () => tag.remove()
}
