import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply } from '../client/index.js'

vi.mock('../client/tabs.js', () => ({
  DocaConversationAction: () => null,
  DocaPanelIcon: () => null,
  DocaSitePanel: () => null,
  DocumentTab: () => null,
  HomeTab: () => null,
}))

type Registration = {
  name: string
  id?: string
  key?: string
  order?: number
  label?: () => string
  inject?: () => {
    doca?: Pick<import('../client/tabs.js').DocRemote, 'status' | 'signIn' | 'ledger'>
    openDoca?: () => void
    backToConversation?: () => void
    openInPanel?: () => void
    hostInSidebar?: (url: string) => boolean
    openInBrowser?: (url: string) => void
    openSiteView?: () => void
    resolveWorkspace?: (signal: AbortSignal) => Promise<string | undefined>
    resolveUrl?: (signal: AbortSignal) => Promise<string | undefined>
    initialUrl?: () => string | undefined
    noteUrl?: (url: string) => void
  }
}

const PANEL_ID = '@smartdoca/dsh-doca/panel'
const COMPACT_URL = 'https://doca.example.test/#/documents?from=dsh&layout=compact'

afterEach(() => vi.unstubAllGlobals())

const stubStorage = (): void => {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
    removeItem: (key: string) => { store.delete(key) },
  })
}

/** The stylesheet the client installs, as one string. */
async function installedStyles(): Promise<string> {
  const styles: string[] = []
  vi.stubGlobal('document', {
    createElement: () => ({ dataset: {}, set textContent(value: string) { styles.push(value) }, remove() {} }),
    head: { append() {} },
  })
  stubStorage()
  const uiScope = {
    remote: { doca: {} },
    effect: (setup: () => unknown) => setup(),
    sidebarRightTabs: { register: () => () => {} },
    sidebarRight: { openTab: () => {}, mounted: { getSnapshot: () => undefined, subscribe: () => () => {} } },
    layout: { selectPanel: () => {} },
    locale: { register: () => () => {}, bind: () => () => 'Doca' },
    slots: { inject: (_name: string, setup: () => unknown) => setup(), register: () => () => {} },
    workspaces: { list: { getSnapshot: () => ({ phase: 'ready', items: [] }), subscribe: () => () => {} } },
  } as unknown as Parameters<typeof apply>[0]
  await apply({
    remote: { $mount: async () => async () => {} },
    inject: (_services: string[], setup: (ctx: typeof uiScope) => void) => setup(uiScope),
  } as unknown as Parameters<typeof apply>[0])
  return styles.join('')
}

describe('Doca sidebar tabs', () => {
  it('wires the left site panel and conversation action without changing the right-sidebar entry', async () => {
    const connection = { ok: true, value: { state: 'ready', serverUrl: 'https://doca.example.test', openInBrowserTab: true } }
    const outcome = { ok: false, error: { code: 'doca/unauthorized', message: 'The username or password was not accepted.' } }
    const doca = {
      status: vi.fn(async () => ({ ok: true, value: connection })),
      signIn: vi.fn(async () => ({ ok: true, value: outcome })),
      ledger: vi.fn(async () => ({ ok: false, error: { code: 'gateway/internal', message: 'transport details' } })),
    }
    const mount = vi.fn(async () => async () => {})
    const registerTab = vi.fn((_definition: { kind: string; title: (address: string) => string }) => () => {})
    const register = vi.fn((_definition: Registration) => () => {})
    const selectPanel = vi.fn()
    const openTab = vi.fn()
    let mountedSession: string | undefined = 'session-1'
    let panelActive = false
    const mounted = {
      getSnapshot: () => mountedSession,
      subscribe: (_listener: () => void) => () => {},
    }
    const workspaces = {
      list: {
        getSnapshot: () => ({ phase: 'ready', items: [{ path: '/ws/default', sessionIds: ['session-1'] }] }),
        subscribe: () => () => {},
      },
    }
    vi.stubGlobal('document', {
      createElement: () => ({ dataset: {} }),
      head: { append() {} },
    })
    vi.stubGlobal('dshDesktop', { protocolVersion: 1, browser: {} })
    stubStorage()
    const uiScope = {
      remote: { doca },
      effect: (setup: () => unknown) => setup(),
      sidebarRightTabs: { register: registerTab },
      sidebarRight: { openTab, mounted },
      layout: { selectPanel, panelInfo: { getSnapshot: () => ({ activePanelId: panelActive ? PANEL_ID : null }), subscribe: () => () => {} } },
      locale: { register: () => () => {}, bind: () => () => 'Doca' },
      slots: { inject: (_name: string, setup: () => unknown) => setup(), register },
      workspaces,
    } as unknown as Parameters<typeof apply>[0]
    await apply({
      remote: { $mount: mount },
      inject: (services: string[], setup: (ctx: typeof uiScope) => void) => {
        expect(mount).toHaveBeenCalledOnce()
        expect(services).toEqual(['remote.doca'])
        setup(uiScope)
      },
    } as unknown as Parameters<typeof apply>[0])
    const tabs = registerTab.mock.calls.map(([definition]) => definition)
    expect(tabs.find(tab => tab.kind === 'doca-home')?.title('sidebar://doca-home')).toBe('Doca')
    const slots = register.mock.calls.map(([definition]) => definition)
    const bodies = slots.filter(slot => slot.name === 'sidebar.right.pane.tab')
    expect(bodies.map(body => body.key)).toEqual(['@smartdoca/dsh-doca/document', '@smartdoca/dsh-doca/home'])
    const panel = slots.find(slot => slot.name === 'main')
    const shortcut = slots.find(slot => slot.name === 'sidebar.panellist')
    const action = slots.find(slot => slot.name === 'conversation.session.header.actions')
    expect(shortcut).toMatchObject({ id: PANEL_ID, order: 15 })
    expect(shortcut?.label?.()).toBe('Doca')
    expect(panel?.key).toBe(shortcut?.id)
    panel?.inject?.().backToConversation?.()
    expect(selectPanel).toHaveBeenCalledExactlyOnceWith(null)
    await action?.inject?.().openDoca?.()
    expect(openTab).toHaveBeenCalledExactlyOnceWith('doca-home')
    // No mounted conversation surface: the guarded action must stay silent.
    mountedSession = undefined
    await action?.inject?.().openDoca?.()
    expect(openTab).toHaveBeenCalledExactlyOnceWith('doca-home')
    mountedSession = 'session-1'
    // The sidebar view moved on to a document of its own. The conversation action must
    // bring that page back to the main column, not the page the column last showed.
    const DOC_IN_SIDEBAR = 'https://doca.example.test/#/r/sidebar-doc'
    bodies[1]?.inject?.().noteUrl?.(DOC_IN_SIDEBAR)
    // The column has shown the site before: mounting reads the connection, which is
    // what lets a hand-off put the narrow marker back on the page.
    await panel?.inject?.().resolveUrl?.(new AbortController().signal)
    // With the site hosted in the sidebar, the conversation action brings the site view back.
    panelActive = false
    await action?.inject?.().openDoca?.()
    expect(selectPanel).toHaveBeenLastCalledWith(PANEL_ID)
    expect(openTab).toHaveBeenCalledTimes(1)
    // The page comes along, with the narrow marker added again as the tab header's button adds it.
    expect(panel?.inject?.().initialUrl?.()).toBe(`${DOC_IN_SIDEBAR}?from=dsh&layout=compact`)
    // When the site view is the active panel, the action hands the page to the sidebar.
    panelActive = true
    await action?.inject?.().openDoca?.()
    expect(selectPanel).toHaveBeenLastCalledWith(null)
    expect(openTab).toHaveBeenLastCalledWith('doca-home')
    expect(openTab).toHaveBeenCalledTimes(2)
    panelActive = false
    expect(slots.some(slot => slot.name === 'conversation.session.header.corner')).toBe(false)
    // The site view hands its page over to the plugin's sidebar view; the sidebar
    // is told which page to show because its tab stays mounted.
    const panelClient = panel?.inject?.()
    expect(panelClient?.hostInSidebar?.(COMPACT_URL)).toBe(true)
    expect(selectPanel).toHaveBeenLastCalledWith(null)
    expect(openTab).toHaveBeenLastCalledWith('doca-home')
    // Without any conversation, the panel is restored instead of leaving a blank view.
    mountedSession = undefined
    selectPanel.mockClear()
    expect(panelClient?.hostInSidebar?.(COMPACT_URL)).toBe(false)
    expect(selectPanel).toHaveBeenCalledTimes(2)
    expect(selectPanel).toHaveBeenNthCalledWith(1, null)
    expect(selectPanel).toHaveBeenNthCalledWith(2, PANEL_ID)
    expect(openTab).toHaveBeenCalledTimes(3)
    // The right sidebar can pull the site view back into the main column.
    panelClient?.openInPanel?.()
    expect(selectPanel).toHaveBeenLastCalledWith(PANEL_ID)
    // Workspace memory: the retained session picks its workspace; strangers fall through.
    const signal = new AbortController().signal
    await expect(panelClient?.resolveWorkspace?.(signal)).resolves.toBe('cwd:/ws/default')
    workspaces.list.getSnapshot = () => ({ phase: 'ready', items: [{ path: '/ws/other', sessionIds: [] }] })
    await expect(panelClient?.resolveWorkspace?.(signal)).resolves.toBe('cwd:/ws/other')
    workspaces.list.getSnapshot = () => ({ phase: 'ready', items: [] })
    await expect(panelClient?.resolveWorkspace?.(signal)).resolves.toBe('session:session-1')
    // The site URL comes from the ready connection; a cached handoff wins.
    await expect(panelClient?.resolveUrl?.(signal)).resolves.toBe(COMPACT_URL)
    panelClient?.hostInSidebar?.('https://doca.example.test/#/r/abc')
    // The handoff adds the narrow marker again: the panel's webview starts without
    // the tab's stored layout choice, so the page keeps the compact presentation.
    expect(panelClient?.initialUrl?.()).toBe('https://doca.example.test/#/r/abc?from=dsh&layout=compact')
    // In-panel navigation feeds the live page back so handoffs carry it.
    panelClient?.noteUrl?.(COMPACT_URL)
    expect(panelClient?.initialUrl?.()).toBe(COMPACT_URL)
    // From the main-column view, a link to another site opens in the system browser and
    // the site view stays; a page of the site itself needs the dock's website session,
    // so the conversation comes back and a Browser tab opens.
    const SITE = 'https://doca.example.test'
    const external = vi.fn()
    vi.stubGlobal('window', { open: external })
    panelActive = true
    selectPanel.mockClear()
    openTab.mockClear()
    panelClient?.openInBrowser?.('https://elsewhere.example/page')
    expect(external).toHaveBeenCalledExactlyOnceWith('https://elsewhere.example/page', '_blank', 'noopener,noreferrer')
    expect(selectPanel).not.toHaveBeenCalled()
    expect(openTab).not.toHaveBeenCalled()
    panelClient?.openInBrowser?.(`${SITE}/api/v1/assets/abc/content`)
    expect(external).toHaveBeenCalledTimes(1)
    expect(selectPanel).toHaveBeenCalledExactlyOnceWith(null)
    expect(openTab).toHaveBeenCalledExactlyOnceWith('browser', { params: { url: `${SITE}/api/v1/assets/abc/content` } })
    // While the site is shown in the sidebar, both go to a Browser tab beside it.
    panelActive = false
    selectPanel.mockClear()
    openTab.mockClear()
    panelClient?.openInBrowser?.('https://elsewhere.example/page')
    expect(external).toHaveBeenCalledTimes(1)
    expect(selectPanel).not.toHaveBeenCalled()
    expect(openTab).toHaveBeenCalledExactlyOnceWith('browser', { params: { url: 'https://elsewhere.example/page' } })
    // The sidebar site view receives everything an open request from the site needs.
    expect(Object.keys(bodies[1]?.inject?.() ?? {}).sort()).toEqual(['canOpenSidebarBrowser', 'currentSite', 'desktop', 'doca', 'initialUrl', 'noteUrl', 'onSidebarHandoff', 'openInBrowser', 'openInPanel', 'resolveUrl', 'resolveWorkspaceFor'])
    // The main-column site view likewise.
    expect(Object.keys(panel?.inject?.() ?? {}).sort()).toEqual(['backToConversation', 'currentSite', 'desktop', 'doca', 'hostInSidebar', 'initialUrl', 'noteUrl', 'openInBrowser', 'resolveUrl', 'resolveWorkspace'])
    // A reading tab sends the user to the site view when the website session is gone.
    openTab.mockClear()
    bodies[0]?.inject?.().openSiteView?.()
    expect(openTab).toHaveBeenCalledExactlyOnceWith('doca-home')
    expect(bodies[1]?.inject?.().openSiteView).toBeUndefined()
    const args = { serverUrl: 'https://doca.example.test', login: 'test-user', password: 'test-password' }
    expect(panelClient?.doca).toBe(bodies[0]?.inject?.().doca)
    for (const body of bodies) {
      const client = body.inject?.().doca
      expect(client).toBeDefined()
      await expect(client!.status(signal)).resolves.toEqual(connection)
      await expect(client!.signIn(args, signal)).resolves.toEqual(outcome)
      await expect(client!.ledger({ sessionId: 'session-1' }, signal)).resolves.toMatchObject({ ok: false, error: { code: 'gateway/internal' } })
    }
    expect(doca.status).toHaveBeenCalledWith(signal)
    expect(doca.signIn).toHaveBeenCalledWith(args, signal)
  })

  it('keeps the left-panel handoff ordinary when Desktop exposes no Browser', async () => {
    const register = vi.fn((_definition: Registration) => () => {})
    vi.stubGlobal('document', {
      createElement: () => ({ dataset: {} }),
      head: { append() {} },
    })
    stubStorage()
    const uiScope = {
      remote: { doca: {} },
      effect: (setup: () => unknown) => setup(),
      sidebarRightTabs: { register: () => () => {} },
      sidebarRight: { openTab: () => {}, mounted: { getSnapshot: () => undefined, subscribe: () => () => {} } },
      layout: { selectPanel: () => {} },
      locale: { register: () => () => {}, bind: () => () => 'Doca' },
      slots: { inject: (_name: string, setup: () => unknown) => setup(), register },
      workspaces: { list: { getSnapshot: () => ({ phase: 'ready', items: [] }), subscribe: () => () => {} } },
    } as unknown as Parameters<typeof apply>[0]
    await apply({
      remote: { $mount: async () => async () => {} },
      inject: (_services: string[], setup: (ctx: typeof uiScope) => void) => setup(uiScope),
    } as unknown as Parameters<typeof apply>[0])
    const panel = register.mock.calls.map(([definition]) => definition).find(slot => slot.name === 'main')
    expect(panel?.inject?.().hostInSidebar?.(COMPACT_URL)).toBe(false)
  })

  it('covers the guest with an opaque status layer until its first probe settles', async () => {
    const css = await installedStyles()
    // The loading cover and the failure notice sit over the live page: without a
    // background the site's login page would show beneath the spinner.
    const status = /\.doca-site-status \{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(status).toMatch(/position: absolute; inset: 0;/)
    expect(status).toMatch(/background: var\(--dsw-alias-bg-base\)/)
    // The identity surface reuses the layer in the main view and keeps its own look.
    const form = /\.doca-site-form \{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(form).toMatch(/background: var\(--dsw-alias-bg-base\)/)
    expect(css.indexOf('.doca-site-form {')).toBeGreaterThan(css.indexOf('.doca-site-status {'))
  })

  it('lays each identity row out on two lines and gives the wide surface a dark palette', async () => {
    const css = await installedStyles()
    // The name and the address take the first line, the pills and the actions the
    // second: on one line the English controls left the name about 20px of the card.
    const row = /\.doca-identity-row \{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(row).toMatch(/display: grid; grid-template-columns: 30px minmax\(0, 1fr\); grid-template-rows: auto auto;/)
    expect(css).toMatch(/\.doca-identity-avatar \{\s*grid-column: 1; grid-row: 1;/u)
    expect(css).toMatch(/\.doca-identity-main \{ grid-column: 2; grid-row: 1;/u)
    const trail = /\.doca-identity-trail \{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(trail).toMatch(/grid-column: 2; grid-row: 2;/)
    expect(trail).toMatch(/flex-wrap: wrap/)
    // Only the wide surface carries the brand wash, and in the dark theme it is
    // drawn with the host's tokens, like the credentials column beside it.
    const wide = css.indexOf('@container (min-width: 700px) {')
    const dark = /@container \(min-width: 700px\) \{\s*body\[data-ds-dark-theme\] \.doca-site-form \{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(dark).toMatch(/background: linear-gradient\(160deg, var\(--dsw-alias-bg-base\) 0%,/)
    expect(dark).toMatch(/var\(--dsw-static-violet-400\)/)
    expect(css.indexOf(dark)).toBeGreaterThan(wide)
    for (const selector of ['.doca-hero h3', '.doca-hero p', '.doca-hero-path', '.doca-hero-card']) {
      expect(css).toContain(`body[data-ds-dark-theme] ${selector} {`)
    }
    // The narrow surface keeps the host's base colour in both themes.
    const narrow = /\.doca-site-form \{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(narrow).toMatch(/background: var\(--dsw-alias-bg-base\)/)
  })
})
