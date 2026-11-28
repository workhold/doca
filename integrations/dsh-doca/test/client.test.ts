import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply } from '../client/index.js'

vi.mock('../client/tabs.js', () => ({
  DocaConversationAction: () => null,
  DocaPanelIcon: () => null,
  DocaSitePanel: () => null,
  DocumentTab: () => null,
  HomeTab: () => null,
  websiteUrl: (site: string, resourceId?: string) =>
    site === '' ? undefined : resourceId === undefined ? `${site}/#/documents?from=dsh&layout=compact` : `${site}/#/r/${encodeURIComponent(resourceId)}`,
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

describe('Doca sidebar tabs', () => {
  it('wires the left site panel and conversation action without changing the right-sidebar entry', async () => {
    const connection = { ok: true, value: { state: 'ready', serverUrl: 'https://doca.example.test', openInBrowserTab: true } }
    const outcome = { ok: false, error: { code: 'doca/unauthorized', message: '账号或密码错误' } }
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
    expect(openTab).toHaveBeenCalledExactlyOnceWith('browser', { params: { url: COMPACT_URL } })
    // No mounted conversation surface: the guarded action must stay silent.
    mountedSession = undefined
    await action?.inject?.().openDoca?.()
    expect(openTab).toHaveBeenCalledExactlyOnceWith('browser', { params: { url: COMPACT_URL } })
    mountedSession = 'session-1'
    // With the site hosted in the sidebar, the conversation action brings the site view back.
    panelActive = false
    await action?.inject?.().openDoca?.()
    expect(selectPanel).toHaveBeenLastCalledWith(PANEL_ID)
    expect(openTab).toHaveBeenCalledTimes(1)
    // When the site view is the active panel, the action hands the page to the sidebar.
    panelActive = true
    await action?.inject?.().openDoca?.()
    expect(selectPanel).toHaveBeenLastCalledWith(null)
    expect(openTab).toHaveBeenLastCalledWith('browser', { params: { url: COMPACT_URL } })
    expect(openTab).toHaveBeenCalledTimes(2)
    panelActive = false
    expect(slots.some(slot => slot.name === 'conversation.session.header.corner')).toBe(false)
    // The site view hands its website to the retained conversation's Browser tab.
    const panelClient = panel?.inject?.()
    expect(panelClient?.hostInSidebar?.(COMPACT_URL)).toBe(true)
    expect(selectPanel).toHaveBeenLastCalledWith(null)
    expect(openTab).toHaveBeenLastCalledWith('browser', { params: { url: COMPACT_URL } })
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
    expect(panelClient?.initialUrl?.()).toBe('https://doca.example.test/#/r/abc')
    // In-panel navigation feeds the live page back so handoffs carry it.
    panelClient?.noteUrl?.(COMPACT_URL)
    expect(panelClient?.initialUrl?.()).toBe(COMPACT_URL)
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
})
