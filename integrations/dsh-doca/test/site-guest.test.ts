// @vitest-environment jsdom
/**
 * Mounts the real sidebar site view (HomeTab and its SiteGuest) with a fake
 * <webview>. The guest's rules are timing and credential rules, so they are
 * verified against the component itself: which page the guest is on when it
 * reads or posts credentials, when the loading cover lifts, and what an open
 * request from the site does. Timers are fake so the 1.5 s probe windows are
 * exact. react, react-dom and jsdom are development dependencies of this package.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DocaSitePanel, DocumentTab, ensureWebsiteSession, HomeTab, type DocRemote, type PanelDesktopBridge, type WebsiteSession } from '../client/tabs.js'
import { websiteUrl } from '../client/site-address.js'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} disconnect() {} unobserve() {} }

const BOOTSTRAP_PROBE = '/api/v1/bootstrap'
const LOGIN = '/api/v1/auth/login'
const EVIL = 'https://evil.example'
let B = ''
const PROBE_WINDOW = 1500
/** After a committed page; in-page moves wait for the whole window. */
const COMMIT_PROBE_DELAY = 300
/** How often a visible site is asked about its session. */
const SESSION_WATCH = 5_000
const DOC = '11111111-2222-4333-8444-555555555555'

let siteIndex = 0
let A = ''
let A_URL = ''

interface Deferred { promise: Promise<void>; resolve: () => void }
function deferred(): Deferred {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

/** What the embedded site and the lease bridge answer. Reset before every test. */
const world = {
  /** Per origin: the partition holds a signed-in website session. */
  sessions: {} as Record<string, boolean>,
  loginStatus: 200,
  /** Each login POST waits for the next gate before it answers. */
  loginGates: [] as Deferred[],
  /** The site's API answers non-OK although the page loaded. */
  apiDown: false,
  /** loadURL never commits: the site is slow to commit. */
  slowCommit: false,
  /** What every load commits to instead of the requested URL. */
  redirectTo: undefined as string | undefined,
  /** acquire() waits for this before granting the lease. */
  acquireGate: undefined as Deferred | undefined,
  loads: [] as string[],
  /** Pages the bootstrap probe ran on. */
  probes: [] as string[],
  logins: [] as { origin: string; body: { login: string; password: string } }[],
  webviews: [] as FakeWebview[],
  openListeners: [] as ((url: string) => void)[],
  handoff: undefined as ((url: string) => void) | undefined,
}

interface FakeWebview extends Element {
  __url: string
  getURL(): string
  loadURL(url: string): Promise<void>
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>
}

function emit(el: Element, type: string, init?: { isMainFrame?: boolean; errorCode?: number }): void {
  const event = Object.assign(new Event(type), { isMainFrame: init?.isMainFrame ?? true, errorCode: init?.errorCode })
  el.dispatchEvent(event)
}

function originOf(url: string): string {
  try { return new URL(url).origin } catch { return 'null' }
}

function commit(el: FakeWebview, url: string): Promise<void> {
  el.__url = world.redirectTo ?? url
  return new Promise<void>(resolve => {
    setTimeout(() => { emit(el, 'did-navigate'); emit(el, 'dom-ready'); resolve() }, 0)
  })
}

/** A navigation that was pending (slowCommit) commits to `url` right now. */
async function settle(el: FakeWebview, url: string): Promise<void> {
  await act(async () => {
    el.__url = world.redirectTo ?? url
    emit(el, 'did-navigate')
    emit(el, 'dom-ready')
  })
}

async function execute(el: FakeWebview, code: string): Promise<unknown> {
  if (code.includes(BOOTSTRAP_PROBE)) {
    world.probes.push(el.__url)
    // A relative fetch needs an http(s) base document; anywhere else it throws and the probe answers null.
    if (!/^https?:/u.test(el.__url)) return null
    return world.apiDown ? null : world.sessions[originOf(el.__url)] === true
  }
  if (code.includes(LOGIN)) {
    const literal = /body: ("(?:[^"\\]|\\.)*")/u.exec(code)![1]!
    const body = JSON.parse(JSON.parse(literal) as string) as { login: string; password: string }
    world.logins.push({ origin: originOf(el.__url), body })
    const gate = world.loginGates.shift()
    if (gate !== undefined) await gate.promise
    if (world.loginStatus !== 200) return world.loginStatus
    world.sessions[originOf(el.__url)] = true
    return 200
  }
  if (code.includes('location.reload()')) {
    setTimeout(() => { emit(el, 'did-navigate'); emit(el, 'dom-ready') }, 0)
    return undefined
  }
  throw new Error(`unexpected script: ${code}`)
}

// The fake <webview> factory: the lease bootstrap commits and is ready right after its src is set.
{
  const create = document.createElement.bind(document)
  ;(document as unknown as { createElement: unknown }).createElement = (tag: string, options?: ElementCreationOptions) => {
    const el = create(tag as keyof HTMLElementTagNameMap, options)
    if (String(tag).toLowerCase() !== 'webview') return el
    const view: FakeWebview = Object.assign(el, {
      __url: '',
      getURL: () => view.__url,
      loadURL: (url: string) => {
        world.loads.push(url)
        return world.slowCommit ? new Promise<void>(() => {}) : commit(view, url)
      },
      executeJavaScript: (code: string) => execute(view, code),
    })
    const setAttribute = view.setAttribute.bind(view)
    view.setAttribute = (name: string, value: string) => {
      setAttribute(name, value)
      if (name !== 'src') return
      view.__url = value
      setTimeout(() => { emit(view, 'did-navigate'); emit(view, 'dom-ready') }, 0)
    }
    world.webviews.push(view)
    return view
  }
}

async function advance(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}
const flush = (): Promise<void> => advance(0)

const text = (): string => document.body.textContent ?? ''
/** The loading cover: the spinner the guest shows until its first probe settles. */
const covered = (): boolean => document.querySelector('.doca-site-status [role="status"]') !== null
const identities = (): boolean => text().includes('[doca.identity.title]')

async function click(el: Element | null | undefined, what: string): Promise<void> {
  if (el === null || el === undefined) throw new Error(`no element to click: ${what}`)
  await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  await flush()
}

function button(label: string): HTMLElement | undefined {
  return [...document.querySelectorAll('button')].find(node =>
    (node.getAttribute('aria-label') ?? '').includes(label) || (node.textContent ?? '').includes(label)) as HTMLElement | undefined
}

function row(host: string): Element {
  const found = [...document.querySelectorAll('.doca-identity-row')].find(node => node.textContent?.includes(host))
  if (found === undefined) throw new Error(`no identity row for ${host}`)
  return found
}
const hostA = (): string => new URL(A).host
const hostB = (): string => new URL(B).host

async function type(input: Element | null, value: string): Promise<void> {
  if (input === null) throw new Error('no input to type into')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const documentView = () => vi.fn(async () => ({
  ok: true,
  value: { resourceId: DOC, title: 'Plan', format: 'markdown', visibility: 'private', outline: { raw: {} }, content: '# Plan', characterCount: 6, truncated: false },
}))
const creds = (site: string, username: string, password: string) =>
  vi.fn(async () => ({ ok: true, value: { username, password, mcpToken: `tok-${username}`, serverUrl: site } }))
const noCreds = vi.fn(async () => ({ ok: false, error: { code: 'doca/not-configured', message: '' } }))
const listed = (items: unknown[], activeId?: string) => vi.fn(async () => ({ ok: true, value: { identities: items, activeId } }))
const identity = (id: string, site: string, username: string) => ({ id, name: username, serverUrl: site, username })
const connection = (state: 'ready' | 'failed', serverUrl: string) =>
  vi.fn(async () => ({ ok: true, value: { state, serverUrl, openInBrowserTab: true } }))

function docaMock(overrides: Partial<Record<keyof DocRemote, unknown>> = {}): DocRemote {
  return {
    status: connection('ready', A), refresh: connection('ready', A),
    search: noCreds, document: noCreds, canvasImage: noCreds,
    ledger: vi.fn(async () => ({ ok: true, value: [] })),
    signIn: vi.fn(async () => ({ ok: true, value: { connected: true as const } })),
    identitiesList: listed([]), identitiesSave: listed([]), identitiesRemove: listed([]),
    identitiesSelect: vi.fn(async () => ({ ok: true, value: { connected: true as const } })),
    websiteLoginInfo: noCreds,
    ...overrides,
  } as unknown as DocRemote
}

interface Mounted { unmount: () => Promise<void> }
/** Every root of the running test, unmounted after it however it ended: a guest left registered would answer later session probes. */
const mounted: Array<() => Promise<void>> = []

async function mountHome(doca: DocRemote, extra: Record<string, unknown> = {}, surface: 'sidebar' | 'panel' = 'sidebar'): Promise<Mounted> {
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  const unmount = async (): Promise<void> => { await act(async () => { root.unmount() }); host.remove() }
  mounted.push(unmount)
  const signal = new AbortController().signal
  // Mirrors the entry: the page the guest shows is recorded and is what the next
  // mount starts from; a hand-off records the page first, then tells the guest.
  const state = { handed: undefined as string | undefined }
  const desktop: PanelDesktopBridge = {
    acquire: async () => {
      if (world.acquireGate !== undefined) await world.acquireGate.promise
      return { lease: `L${world.webviews.length + 1}`, partition: 'P' }
    },
    release: async () => {},
    onOpenRequested: (_lease, listener) => { world.openListeners.push(listener); return () => {} },
  }
  const props = {
    useTabInfo: () => ({
      tab: {
        navigation: { address: 'sidebar://doca-home' }, signal,
        actions: { openResource: () => {}, openTab: () => {}, bindCommands: () => () => {} },
      },
    }),
    doca, sessionId: 's1', t: (key: string) => `[${key}]`, canOpenSidebarBrowser: true, desktop,
    noteUrl: (url: string) => { state.handed = url },
    resolveWorkspaceFor: async () => 'cwd:/ws', resolveUrl: async () => A_URL,
    initialUrl: () => state.handed, currentSite: () => A,
    onSidebarHandoff: (listener: (url: string) => void) => {
      world.handoff = (url) => { state.handed = url; listener(url) }
      return () => {}
    },
    ...extra,
  }
  await act(async () => {
    root.render(surface === 'panel'
      ? createElement(DocaSitePanel, { ...props, backToConversation: () => {}, hostInSidebar: () => false, resolveWorkspace: props.resolveWorkspaceFor })
      : createElement(HomeTab, props))
  })
  await flush()
  return { unmount }
}

/** A reading tab of the same session, with the actions the entry injects into it. */
async function mountDocument(doca: DocRemote, openTab: () => void, openSiteView?: () => void): Promise<Mounted> {
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  const unmount = async (): Promise<void> => { await act(async () => { root.unmount() }); host.remove() }
  mounted.push(unmount)
  const signal = new AbortController().signal
  const props = {
    useTabInfo: () => ({
      tab: {
        navigation: { address: `dsh-resource://doca-document/${DOC}` }, signal,
        actions: { openResource: () => {}, openTab, bindCommands: () => () => {} },
      },
    }),
    doca, sessionId: 's1', t: (key: string) => `[${key}]`, canOpenSidebarBrowser: true, openSiteView,
  }
  await act(async () => { root.render(createElement(DocumentTab, props)) })
  await flush()
  return { unmount }
}

/** Mounts a fresh guest on the configured site and lets its first probe settle (signed in). */
async function mountSignedIn(doca: DocRemote, extra: Record<string, unknown> = {}): Promise<Mounted> {
  world.sessions[A] = true
  const view = await mountHome(doca, extra)
  await advance(PROBE_WINDOW + 1)
  return view
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  siteIndex += 1
  A = `https://a${siteIndex}.example`
  B = `https://b${siteIndex}.example`
  A_URL = websiteUrl(A)!
  Object.assign(world, {
    sessions: {}, loginStatus: 200, loginGates: [], apiDown: false, slowCommit: false, redirectTo: undefined,
    acquireGate: undefined, loads: [], probes: [], logins: [], webviews: [], openListeners: [], handoff: undefined,
  })
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
    removeItem: (key: string) => { store.delete(key) },
  })
})

afterEach(async () => {
  // One root that cannot be unmounted must not leave the timers, the globals or the next test in a wrong state.
  try {
    for (const unmount of mounted.splice(0)) {
      try { await unmount() } catch (error) { console.error('a mounted view could not be unmounted', error) }
    }
  } finally {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  }
})

describe('the Web host without a desktop browser bridge', () => {
  it.each(['panel', 'sidebar'] as const)('shows a connected identity in the %s without a failed guest', async surface => {
    const doca = docaMock({ identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') })
    await mountHome(doca, { desktop: undefined, canOpenSidebarBrowser: false }, surface)
    expect(text()).not.toContain('[doca.site.failed]')
    expect(row(hostA()).classList.contains('active')).toBe(true)
    expect(button('[doca.site.refresh]')).toBeUndefined()
    if (surface === 'sidebar') {
      await click(button('[doca.site.showActivity]'), 'show activity')
      expect(text()).toContain('[doca.activity.empty]')
      await click(button('[doca.site.showActivity]'), 'return to identities')
      expect(identities()).toBe(true)
    }
  })
})

describe('the loading cover', () => {
  it('C-12: stays up while the guest still shows the lease bootstrap, and lifts only after the site\'s own probe', async () => {
    world.slowCommit = true
    const loginInfo = creds(A, 'ua', 'secret-a')
    const view = await mountHome(docaMock({ websiteLoginInfo: loginInfo }))
    expect(world.webviews[0]!.__url).toMatch(/^about:blank#/)
    // The bootstrap committed and fired did-navigate long ago: nothing was probed, read or posted.
    await advance(PROBE_WINDOW * 2 + 1)
    expect(world.webviews[0]!.__url).toMatch(/^about:blank#/)
    expect(covered()).toBe(true)
    expect(world.probes).toEqual([])
    expect(world.logins).toEqual([])
    expect(loginInfo).not.toHaveBeenCalled()
    // The site commits: it gets its own full window, then the probe signs it in and the cover lifts.
    world.slowCommit = false
    await settle(world.webviews[0]!, A_URL)
    expect(covered()).toBe(true)
    await advance(COMMIT_PROBE_DELAY + 1)
    expect(world.probes).toEqual([A_URL])
    expect(world.logins.map(entry => entry.origin)).toEqual([A])
    expect(covered()).toBe(true)
    // The reload that follows the sign-in is probed too; that probe lifts the cover.
    await advance(COMMIT_PROBE_DELAY + 1)
    expect(covered()).toBe(false)
    await view.unmount()
  })

  it('C-12: shows again for a rebuilt guest (an identity switch) until that guest\'s own probe settles', async () => {
    const doca = docaMock({ websiteLoginInfo: creds(B, 'ub', 'secret-b'), identitiesList: listed([identity('id-a', A, 'ua'), identity('id-b', B, 'ub')], 'id-a') })
    const view = await mountSignedIn(doca)
    expect(covered()).toBe(false)
    await click(button('[doca.connection.edit]'), 'open the identity surface')
    await click(row(hostB()).querySelector('.doca-identity-select'), 'select B')
    expect(world.webviews).toHaveLength(2)
    // The new guest has not probed B yet: its page is covered, whatever the previous guest settled.
    expect(covered()).toBe(true)
    await advance(PROBE_WINDOW + 1)
    // B's probe signed it in and reloaded; the cover lifts on the probe that follows the reload.
    expect(world.logins.map(entry => entry.origin)).toEqual([B])
    await advance(PROBE_WINDOW + 1)
    expect(covered()).toBe(false)
    expect(identities()).toBe(false)
    await view.unmount()
  })

  it('is up in the very commit that takes the identity surface away', async () => {
    // React commits outside act() here, as it does after an awaited click handler; the
    // sample is taken after that commit and before passive effects run.
    const environment = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
    const tick = (): Promise<void> => new Promise<void>(done => { const channel = new MessageChannel(); channel.port1.onmessage = () => done(); channel.port2.postMessage(0) })
    world.loginStatus = 401
    const doca = docaMock({ websiteLoginInfo: creds(A, 'ua', 'stale'), identitiesList: listed([identity('id-a', A, 'ua'), identity('id-b', B, 'ub')], 'id-a') })
    const view = await mountHome(doca)
    try {
      await advance(PROBE_WINDOW * 3)
      // The site is signed out behind the identity surface; nothing of it shows.
      expect(identities()).toBe(true)
      expect(covered()).toBe(false)
      environment.IS_REACT_ACT_ENVIRONMENT = false
      row(hostB()).querySelector('.doca-identity-select')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      // Let the switch commit: its promise resolves and React renders a task later.
      // The first commit without the identity surface is the one that matters.
      let firstCommit: { surface: boolean; covered: boolean } | undefined
      for (let step = 0; step < 8 && firstCommit === undefined; step += 1) {
        await Promise.resolve()
        await tick()
        if (!identities()) firstCommit = { surface: identities(), covered: covered() }
      }
      expect(firstCommit).toEqual({ surface: false, covered: true })
    } finally {
      environment.IS_REACT_ACT_ENVIRONMENT = true
    }
    await view.unmount()
  })

  it('probes a committed page soon, before the window that debounces in-page moves', async () => {
    const view = await mountHome(docaMock())
    await advance(COMMIT_PROBE_DELAY - 50)
    expect(world.probes).toEqual([])
    await advance(60)
    expect(world.probes.length).toBeGreaterThan(0)
    await view.unmount()
  })

  it('stays up while a page that left the site is turned back, whatever a probe due in between finds', async () => {
    const loginInfo = creds(A, 'ua', 'secret-a')
    const view = await mountHome(docaMock({ websiteLoginInfo: loginInfo }))
    const el = world.webviews[0]!
    // The site commits and schedules its probe; before it fires the page is redirected off-site.
    world.slowCommit = true
    await settle(el, A_URL)
    await advance(100)
    await act(async () => { el.__url = `${EVIL}/page`; emit(el, 'did-navigate') })
    await advance(PROBE_WINDOW)
    // The probe that was due finds a foreign page: nothing is probed, read or posted, and the page stays covered.
    expect(world.probes).toEqual([])
    expect(world.logins).toEqual([])
    expect(loginInfo).not.toHaveBeenCalled()
    expect(covered()).toBe(true)
    // Turned back: the site commits and is signed in under the cover.
    world.slowCommit = false
    await settle(el, A_URL)
    await advance(COMMIT_PROBE_DELAY + 1)
    expect(world.logins.map(entry => entry.origin)).toEqual([A])
    await advance(COMMIT_PROBE_DELAY + 1)
    expect(covered()).toBe(false)
    await view.unmount()
  })
})

describe('why the site is not signed in', () => {
  it('is named when nothing is stored that could sign the site in, without a Connect that could not work', async () => {
    const doca = docaMock({
      websiteLoginInfo: vi.fn(async () => ({ ok: true, value: { username: 'ua', password: '', mcpToken: 'tok', serverUrl: A } })),
      identitiesList: listed([identity('id-a', A, 'ua')], 'id-a'),
    })
    const view = await mountHome(doca)
    // Nothing to wait for: the surface is up within the first probe window.
    await advance(COMMIT_PROBE_DELAY + 10)
    expect(covered()).toBe(false)
    expect(identities()).toBe(true)
    expect(text()).toContain('[doca.identity.noPassword]')
    expect(button('[doca.identity.reconnect]')).toBeUndefined()
    expect(world.logins).toEqual([])
    // The hint has done its job once the connection form is open.
    await click(button('[doca.identity.add]'), 'add an identity')
    expect(text()).toContain('[doca.connection.connectTitle]')
    expect(text()).not.toContain('[doca.identity.noPassword]')
    await view.unmount()
  })

  it('is named when the site refused the stored login; Connect stays for an explicit retry', async () => {
    world.loginStatus = 401
    const view = await mountHome(docaMock({ websiteLoginInfo: creds(A, 'ua', 'stale'), identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') }))
    await advance(COMMIT_PROBE_DELAY + 10)
    expect(identities()).toBe(true)
    expect(text()).toContain('[doca.identity.loginRefused]')
    expect(button('[doca.identity.reconnect]')).toBeDefined()
    await view.unmount()
  })

  it('says that a company-service profile does not sign the website in, offers no Connect, and opens no form by itself', async () => {
    const refused = vi.fn(async () => ({ ok: false, error: { code: 'doca/company-connection', message: '' } }))
    // Such a profile cannot save a site, so its list is empty: the note has to show
    // over it, not a form that could only be refused.
    const withEmptyList = await mountHome(docaMock({ websiteLoginInfo: refused, identitiesList: listed([]) }))
    await advance(COMMIT_PROBE_DELAY + 10)
    expect(identities()).toBe(true)
    expect(text()).toContain('[doca.error.company-connection]')
    expect(text()).toContain('[doca.identity.empty]')
    expect(document.querySelector('form.doca-signin')).toBeNull()
    expect(button('[doca.identity.reconnect]')).toBeUndefined()
    expect(world.logins).toEqual([])
    // ＋ still opens the form when the user asks for it.
    await click(button('[doca.identity.add]'), 'add an identity')
    expect(text()).toContain('[doca.connection.connectTitle]')
    await withEmptyList.unmount()
    const withOneIdentity = await mountHome(docaMock({ websiteLoginInfo: refused, identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') }))
    await advance(COMMIT_PROBE_DELAY + 10)
    expect(text()).toContain('[doca.error.company-connection]')
    expect(button('[doca.identity.reconnect]')).toBeUndefined()
    expect(document.querySelector('form.doca-signin')).toBeNull()
    await withOneIdentity.unmount()
  })

  it('is raised for a sign-out that changes no address', async () => {
    // One of the site's own account pages signs out without navigating.
    const view = await mountSignedIn(docaMock({ websiteLoginInfo: creds(A, 'ua', 'secret-a'), identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') }))
    world.sessions[A] = false
    await advance(SESSION_WATCH + COMMIT_PROBE_DELAY + 10)
    expect(identities()).toBe(true)
    expect(world.logins).toEqual([])
    await view.unmount()
  })

  it('is raised when the user comes back to a site whose session ended meanwhile', async () => {
    const view = await mountSignedIn(docaMock({ websiteLoginInfo: creds(A, 'ua', 'secret-a'), identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') }))
    // The session activity is in front; the session ends without the page moving.
    await click(button('[doca.site.showActivity]'), 'activity')
    world.sessions[A] = false
    await click(button('[doca.site.showActivity]'), 'back to the site')
    await advance(COMMIT_PROBE_DELAY + 10)
    expect(identities()).toBe(true)
    expect(world.logins).toEqual([])
    await view.unmount()
  })

  it('closes the connection form again when the surface finds a company-service profile', async () => {
    const refused = vi.fn(async () => ({ ok: false, error: { code: 'doca/company-connection', message: '' } }))
    const view = await mountHome(docaMock({ websiteLoginInfo: refused, identitiesList: listed([]) }))
    // The identity surface is opened before the guest has looked at the session: the
    // empty list opens the form, as it does on first use.
    await click(button('[doca.connection.edit]'), 'open the identity surface')
    expect(text()).toContain('[doca.connection.connectTitle]')
    await advance(COMMIT_PROBE_DELAY + 10)
    // The answer arrives: the form goes, the note stays.
    expect(document.querySelector('form.doca-signin')).toBeNull()
    expect(text()).toContain('[doca.error.company-connection]')
    expect(world.logins).toEqual([])
    await view.unmount()
  })

  it('is not raised after a logout inside the site', async () => {
    const view = await mountSignedIn(docaMock({ websiteLoginInfo: creds(A, 'ua', 'secret-a'), identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') }))
    world.sessions[A] = false
    await act(async () => { world.webviews[0]!.__url = `${A}/#/home`; emit(world.webviews[0]!, 'did-navigate-in-page') })
    await advance(PROBE_WINDOW + 1)
    expect(identities()).toBe(true)
    expect(text()).not.toContain('[doca.identity.noPassword]')
    expect(text()).not.toContain('[doca.identity.loginRefused]')
    expect(button('[doca.identity.reconnect]')).toBeDefined()
    await view.unmount()
  })
  it('shows the surface promptly after the logout, while the site still shows its own login form', async () => {
    const view = await mountSignedIn(docaMock({ websiteLoginInfo: creds(A, 'ua', 'secret-a'), identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') }))
    world.sessions[A] = false
    await act(async () => { world.webviews[0]!.__url = `${A}/#/home`; emit(world.webviews[0]!, 'did-navigate-in-page') })
    await advance(COMMIT_PROBE_DELAY + 10)
    expect(identities()).toBe(true)
    await view.unmount()
  })

  it('Connect enters the narrow document list, not the page the site showed while signed out', async () => {
    const view = await mountSignedIn(docaMock({ websiteLoginInfo: creds(A, 'ua', 'secret-a'), identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') }))
    world.sessions[A] = false
    await act(async () => { world.webviews[0]!.__url = `${A}/#/home`; emit(world.webviews[0]!, 'did-navigate-in-page') })
    await advance(PROBE_WINDOW + 1)
    expect(identities()).toBe(true)
    await click(button('[doca.identity.reconnect]'), 'connect')
    // The rebuilt guest starts on the list in the narrow layout, whatever page the signed-out site was on.
    expect(world.loads.at(-1)).toBe(A_URL)
    await advance(PROBE_WINDOW * 2)
    expect(identities()).toBe(false)
    expect(covered()).toBe(false)
    await view.unmount()
  })
})

describe('a refused stored password', () => {
  it('AC-004 / C-21: is sent once per run: no retries, nothing from in-page navigations, document links or remounts, until the user connects', async () => {
    world.loginStatus = 401
    const loginInfo = creds(A, 'ua', 'stale')
    const doca = docaMock({ websiteLoginInfo: loginInfo, identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') })
    const view = await mountHome(doca)
    await advance(PROBE_WINDOW * 3 + 1)
    expect(world.logins.map(entry => entry.body)).toEqual([{ login: 'ua', password: 'stale' }])
    expect(identities()).toBe(true)
    expect(covered()).toBe(false)
    // A document link: the session is ensured, the refused password is not sent again.
    expect(await ensureWebsiteSession()).toBe('out')
    expect(world.logins).toHaveLength(1)
    // An in-page navigation of the hidden guest.
    await act(async () => { world.webviews[0]!.__url = `${A}/#/home`; emit(world.webviews[0]!, 'did-navigate-in-page') })
    await advance(PROBE_WINDOW + 1)
    expect(world.logins).toHaveLength(1)
    expect(loginInfo).toHaveBeenCalledTimes(1)
    // A remount (hand-off to the main view, a retry): the refusal is remembered for the run.
    await view.unmount()
    const again = await mountHome(doca)
    await advance(PROBE_WINDOW * 3 + 1)
    expect(world.logins).toHaveLength(1)
    expect(identities()).toBe(true)
    // Connect is explicit intent: exactly one new attempt.
    await click(button('[doca.identity.reconnect]'), 'connect')
    await advance(PROBE_WINDOW + 1)
    expect(world.logins).toHaveLength(2)
    await again.unmount()
  })

  it('is sent once whatever the refusal: a login the site rate-limits (429) too', async () => {
    world.loginStatus = 429
    const doca = () => docaMock({ websiteLoginInfo: creds(A, 'ua', 'stale'), identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') })
    const view = await mountHome(doca())
    await advance(PROBE_WINDOW * 3 + 1)
    expect(world.logins).toHaveLength(1)
    expect(text()).toContain('[doca.identity.loginRefused]')
    expect(await ensureWebsiteSession()).toBe('out')
    await view.unmount()
    const again = await mountHome(doca())
    await advance(PROBE_WINDOW * 3 + 1)
    expect(world.logins).toHaveLength(1)
    await again.unmount()
  })

  it('sends nothing of another identity when the user switches to a site that holds no password', async () => {
    let followed = false
    // The host answers for the chosen identity, and for B by default once it has followed the switch.
    const loginInfo = vi.fn(async (args: { id?: string }) => args.id === 'id-b' || followed
      ? { ok: true, value: { username: 'ub', password: '', mcpToken: 'tok-b', serverUrl: B } }
      : { ok: true, value: { username: 'ua', password: 'secret-a', mcpToken: 'tok-a', serverUrl: A } })
    const doca = docaMock({
      websiteLoginInfo: loginInfo,
      status: vi.fn(async () => ({ ok: true, value: { state: 'ready', serverUrl: followed ? B : A, openInBrowserTab: true } })),
      identitiesList: listed([identity('id-a', A, 'ua'), identity('id-b', B, 'ub')], 'id-a'),
      identitiesSelect: vi.fn(async () => { followed = true; return { ok: true, value: { connected: true as const } } }),
    })
    const view = await mountSignedIn(doca, { resolveUrl: async () => (followed ? websiteUrl(B) : A_URL) })
    await click(button('[doca.connection.edit]'), 'open the identity surface')
    await click(row(hostB()).querySelector('.doca-identity-select'), 'select B')
    await advance(PROBE_WINDOW * 3)
    // B holds no password: the surface says so, and the login stored for A is not posted to B.
    expect(world.logins).toEqual([])
    expect(text()).toContain('[doca.identity.noPassword]')
    // The host has followed the switch by now; a later move of B's page changes nothing.
    const guest = world.webviews.at(-1)!
    await act(async () => { guest.__url = `${B}/#/home`; emit(guest, 'did-navigate-in-page') })
    await advance(PROBE_WINDOW + 1)
    expect(world.logins).toEqual([])
    await view.unmount()
  })
})

describe('document links of a reading tab', () => {
  it('go to the site view, not to a Browser tab, while the site is signed out', async () => {
    const view = await mountHome(docaMock({ identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') }))
    await advance(PROBE_WINDOW)
    expect(identities()).toBe(true)
    const openTab = vi.fn()
    const show = vi.fn()
    const reading = await mountDocument(docaMock({ document: documentView() }), openTab, show)
    // The link carries no narrow-layout marker: the site picks the layout itself (the marker, a
    // phone-sized viewport, or the ordinary window) and the tab keeps it while browsing.
    const link = document.querySelector('a.doca-web-link')
    expect(link?.getAttribute('href')).toBe(`${A}/#/r/${DOC}`)
    await click(link, 'open the full document')
    await advance(10)
    // The site view is where the user signs in again; a Browser tab would show the site's own login form.
    expect(show).toHaveBeenCalledTimes(1)
    expect(openTab).not.toHaveBeenCalled()
    await reading.unmount()
    await view.unmount()
  })

  it('show the site view first when no site is mounted, then open the tab once the site is signed in, even when its page is slow to arrive', async () => {
    const openTab = vi.fn()
    // The host shows the view when asked; the view itself is mounted here, outside the click.
    let shown!: () => void
    const showing = new Promise<void>(done => { shown = done })
    const show = vi.fn(() => { shown() })
    const doca = docaMock({ websiteLoginInfo: creds(A, 'ua', 'secret-a'), document: documentView() })
    const reading = await mountDocument(doca, openTab, show)
    await click(document.querySelector('a.doca-web-link'), 'open the full document')
    // Nobody is mounted to vouch for the session: the link asked for the site view and waits for it.
    expect(show).toHaveBeenCalledTimes(1)
    expect(openTab).not.toHaveBeenCalled()
    expect(document.querySelector('a.doca-web-link')?.getAttribute('aria-busy')).toBe('true')
    await showing
    // The site page takes a while to commit; the guest is mounted and registered before that.
    world.slowCommit = true
    await act(async () => { await mountHome(doca) })
    await advance(300)
    // Registered, but still on its lease document: it has no answer, which is not a signed-out session.
    expect(show).toHaveBeenCalledTimes(1)
    expect(openTab).not.toHaveBeenCalled()
    world.slowCommit = false
    await settle(world.webviews[0]!, A_URL)
    await advance(PROBE_WINDOW * 2)
    // The view's own probe and the check before the tab both ask for the stored login: one request.
    expect(world.logins.map(entry => [entry.origin, entry.body])).toEqual([[A, { login: 'ua', password: 'secret-a' }]])
    expect(openTab).toHaveBeenCalledExactlyOnceWith('browser', { params: { url: `${A}/#/r/${DOC}?from=dsh&layout=compact` } })
    expect(show).toHaveBeenCalledTimes(1)
    expect(document.querySelector('a.doca-web-link')?.getAttribute('aria-busy')).toBeNull()
    await reading.unmount()
  })

  it('show the site view when the sign-in fails, instead of a Browser tab on the login page', async () => {
    world.loginStatus = 500
    const view = await mountHome(docaMock({ websiteLoginInfo: creds(A, 'ua', 'secret-a') }))
    await advance(PROBE_WINDOW * 3 + 1)
    expect(world.logins.length).toBeGreaterThan(0)
    expect(document.querySelector('form.doca-signin')).not.toBeNull()
    const openTab = vi.fn()
    const show = vi.fn()
    const reading = await mountDocument(docaMock({ document: documentView() }), openTab, show)
    await click(document.querySelector('a.doca-web-link'), 'open the full document')
    await advance(PROBE_WINDOW)
    expect(show).toHaveBeenCalledTimes(1)
    expect(openTab).not.toHaveBeenCalled()
    await reading.unmount()
    await view.unmount()
  })
})

describe('the session check before a Browser tab', () => {
  it('shares a silent sign-in that is already in flight instead of posting the login twice', async () => {
    const gate = deferred()
    world.loginGates.push(gate)
    const view = await mountHome(docaMock({ websiteLoginInfo: creds(A, 'ua', 'secret-a') }))
    // The guest's own probe has sent the login and is waiting for the answer.
    await advance(COMMIT_PROBE_DELAY + 1)
    expect(world.logins).toHaveLength(1)
    let check: Promise<WebsiteSession> | undefined
    await act(async () => { check = ensureWebsiteSession() })
    await advance(10)
    expect(world.logins).toHaveLength(1)
    await act(async () => { gate.resolve() })
    await advance(10)
    await expect(check).resolves.toBe('in')
    expect(world.logins).toHaveLength(1)
    await view.unmount()
  })
})

describe('open requests from the site', () => {
  it('C-07: only the site\'s own routes are hosted by the guest; any other address goes to a Browser tab', async () => {
    const openInBrowser = vi.fn()
    const view = await mountHome(docaMock(), { openInBrowser })
    expect(world.openListeners).toHaveLength(1)
    const open = async (url: string): Promise<void> => { await act(async () => { world.openListeners[0]!(url) }) }
    const route = `${A}/#/r/11111111-2222-4333-8444-555555555555?from=dsh&layout=compact`
    await open(route)
    expect(world.loads).toEqual([A_URL, route])
    // An inline attachment, the site root and another origin: the guest has no back control, so none of them navigates it.
    await open(`${A}/api/v1/assets/11111111-2222-4333-8444-555555555555/content`)
    await open(`${A}/`)
    await open(`${EVIL}/x`)
    expect(world.loads).toEqual([A_URL, route])
    expect(openInBrowser.mock.calls.map(([url]) => url)).toEqual([`${A}/api/v1/assets/11111111-2222-4333-8444-555555555555/content`, `${A}/`, `${EVIL}/x`])
    await view.unmount()
  })
})

describe('credential rules of the guest', () => {
  it('C-01(a): never reads or posts credentials while the guest shows another origin, and signs in once the site commits', async () => {
    world.slowCommit = true
    const loginInfo = creds(A, 'ua', 'secret-a')
    const view = await mountHome(docaMock({ websiteLoginInfo: loginInfo }))
    await flush()
    // The site has not committed; the guest is on a foreign page meanwhile.
    const el = world.webviews[0]!
    await act(async () => { el.__url = `${EVIL}/page`; emit(el, 'did-navigate') })
    await advance(PROBE_WINDOW + 1)
    expect(world.loads.every(url => url === A_URL)).toBe(true)
    expect(world.logins).toEqual([])
    expect(loginInfo).not.toHaveBeenCalled()
    // A guest that is not on its site has no answer; that is not a signed-out session.
    expect(await ensureWebsiteSession()).toBe('unknown')
    expect(world.logins).toEqual([])
    expect(loginInfo).not.toHaveBeenCalled()
    world.slowCommit = false
    await settle(el, A_URL)
    await advance(PROBE_WINDOW + 1)
    expect(world.logins.map(entry => [entry.origin, entry.body])).toEqual([[A, { login: 'ua', password: 'secret-a' }]])
    expect(loginInfo).toHaveBeenCalledWith({}, expect.any(AbortSignal))
    await view.unmount()
  })

  it('C-01(b) / C-08: a refused switch keeps the current site; a committed switch reads the chosen identity by id', async () => {
    const select = vi.fn<DocRemote['identitiesSelect']>().mockResolvedValue({ ok: false, error: { code: 'doca/select-failed', message: 'refused' } })
    const loginInfo = vi.fn(async (args: { id?: string }) => args.id === 'id-b'
      ? { ok: true, value: { username: 'ub', password: 'secret-b', mcpToken: 'tok-b', serverUrl: B } }
      : { ok: false, error: { code: 'doca/not-configured', message: '' } })
    const view = await mountHome(docaMock({ websiteLoginInfo: loginInfo, identitiesSelect: select, identitiesList: listed([identity('id-a', A, 'ua'), identity('id-b', B, 'ub')], 'id-a') }))
    await advance(PROBE_WINDOW * 3 + 1)
    expect(identities()).toBe(true)
    expect(world.logins).toEqual([])
    await click(row(hostB()).querySelector('.doca-identity-select'), 'select B')
    expect(select).toHaveBeenCalledWith({ id: 'id-b' }, expect.any(AbortSignal))
    expect(text()).toContain('[doca.error.select-failed]')
    expect(world.loads.some(url => url.startsWith(B))).toBe(false)
    expect(world.webviews).toHaveLength(1)
    select.mockResolvedValueOnce({ ok: true, value: { connected: true } })
    await flush()
    const beforeSwitch = loginInfo.mock.calls.length
    await click(row(hostB()).querySelector('.doca-identity-select'), 'select B again')
    await advance(PROBE_WINDOW + 1)
    expect(world.loads.some(url => url.startsWith(B))).toBe(true)
    expect(loginInfo).toHaveBeenCalledWith({ id: 'id-b' }, expect.any(AbortSignal))
    expect(world.logins.map(entry => [entry.origin, entry.body])).toEqual([[B, { login: 'ub', password: 'secret-b' }]])
    // Every credential read after the switch names the chosen identity, whatever the host still answers.
    const afterSwitch = loginInfo.mock.calls.slice(beforeSwitch)
    expect(afterSwitch.length).toBeGreaterThan(0)
    expect(afterSwitch.every(([args]) => args.id === 'id-b')).toBe(true)
    await view.unmount()
  })

  it('accepts no stored login of another site for the site it shows', async () => {
    const loginInfo = creds(B, 'ub', 'secret-b')
    const view = await mountHome(docaMock({ websiteLoginInfo: loginInfo }))
    await advance(PROBE_WINDOW * 3 + 1)
    expect(loginInfo).toHaveBeenCalled()
    expect(world.logins).toEqual([])
    expect(document.querySelector('form.doca-signin')).not.toBeNull()
    await view.unmount()
  })

  it('posts nothing when the page leaves the site while the stored login is being read', async () => {
    const answer = deferred()
    const loginInfo = vi.fn(async () => {
      await answer.promise
      return { ok: true, value: { username: 'ua', password: 'secret-a', mcpToken: 'tok', serverUrl: A } }
    })
    const view = await mountHome(docaMock({ websiteLoginInfo: loginInfo }))
    // The probe found the site signed out and is waiting for the host's answer.
    await advance(COMMIT_PROBE_DELAY + 1)
    expect(world.probes.length).toBeGreaterThan(0)
    world.slowCommit = true
    const el = world.webviews[0]!
    await act(async () => { el.__url = `${EVIL}/page`; emit(el, 'did-navigate') })
    await act(async () => { answer.resolve() })
    await advance(PROBE_WINDOW)
    expect(world.logins).toEqual([])
    await view.unmount()
  })

  it('sends one request for two guests of the same site, so a refused password is refused once', async () => {
    world.loginStatus = 401
    const gate = deferred()
    world.loginGates.push(gate)
    const doca = docaMock({ websiteLoginInfo: creds(A, 'ua', 'stale') })
    // The sidebar tab stays mounted under the main view: both guests are on one cold session.
    const first = await mountHome(doca)
    const second = await mountHome(doca)
    await advance(COMMIT_PROBE_DELAY + 5)
    expect(world.logins).toHaveLength(1)
    await act(async () => { gate.resolve() })
    await advance(PROBE_WINDOW * 2)
    expect(world.logins).toHaveLength(1)
    await first.unmount()
    await second.unmount()
  })

  it('sends no second request when the guest is rebuilt while its sign-in is in flight, and shows the page once the answer arrives', async () => {
    const gate = deferred()
    world.loginGates.push(gate)
    const doca = docaMock({ websiteLoginInfo: creds(A, 'ua', 'secret-a') })
    const view = await mountHome(doca)
    await advance(COMMIT_PROBE_DELAY + 1)
    expect(world.logins).toHaveLength(1)
    // The load fails while the request is pending: Retry rebuilds the guest.
    await act(async () => { emit(world.webviews[0]!, 'did-fail-load', { errorCode: -102 }) })
    await click(button('[doca.tab.document.retry]'), 'retry')
    await advance(PROBE_WINDOW + 1)
    expect(world.webviews).toHaveLength(2)
    expect(world.logins).toHaveLength(1)
    await act(async () => { gate.resolve() })
    // The new guest's own page is reloaded, and its next probe finds the session.
    await advance(COMMIT_PROBE_DELAY * 2 + 10)
    expect(world.logins).toHaveLength(1)
    expect(covered()).toBe(false)
    expect(identities()).toBe(false)
    await view.unmount()
  })

  it('leaves a refused password refused when another site is signed in', async () => {
    world.loginStatus = 401
    const doca = docaMock({ websiteLoginInfo: creds(A, 'ua', 'stale'), identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') })
    const view = await mountHome(doca)
    await advance(PROBE_WINDOW)
    expect(world.logins).toHaveLength(1)
    expect(identities()).toBe(true)
    await click(button('[doca.identity.add]'), 'add an identity')
    await type(document.querySelector('input[name="serverUrl"]'), B)
    await type(document.querySelector('input[name="login"]'), 'ub')
    await type(document.querySelector('input[name="password"]'), 'secret-b')
    await act(async () => { document.querySelector('form.doca-signin')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    await advance(PROBE_WINDOW * 3)
    // The host still shows A here: the password A refused is not sent again for it.
    expect(world.logins).toHaveLength(1)
    expect(identities()).toBe(true)
    expect(text()).toContain('[doca.identity.loginRefused]')
    await view.unmount()
  })

  it('ignores the website login that earlier builds of the plugin kept in the browser, on a site without a saved login and on one without any saved site', async () => {
    // Such an entry cannot say which site it belonged to: it is neither used nor removed.
    localStorage.setItem('doca.dsh-web-login', JSON.stringify({ login: 'legacy', password: 'legacy-pw' }))
    const withoutLogin = vi.fn(async () => ({ ok: true, value: { username: '', password: '', mcpToken: 'tok', serverUrl: A } }))
    const view = await mountHome(docaMock({ websiteLoginInfo: withoutLogin, identitiesList: listed([identity('id-a', A, '')], 'id-a') }))
    await advance(COMMIT_PROBE_DELAY + 10)
    expect(world.logins).toEqual([])
    expect(text()).toContain('[doca.identity.noPassword]')
    await view.unmount()
    // The shape of a connection in the plugin's config row that never saved its site.
    const stranger = await mountHome(docaMock({ websiteLoginInfo: noCreds, identitiesList: listed([]) }))
    await advance(COMMIT_PROBE_DELAY + 10)
    expect(world.logins).toEqual([])
    expect(text()).toContain('[doca.connection.connectTitle]')
    expect(localStorage.getItem('doca.dsh-web-login')).not.toBeNull()
    await stranger.unmount()
  })

  it('C-04: a logout inside the site is not undone by the Activity toggle or a document link, only by Connect', async () => {
    const view = await mountSignedIn(docaMock({ websiteLoginInfo: creds(A, 'ua', 'secret-a'), identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') }))
    expect(world.logins).toEqual([])
    world.sessions[A] = false
    await act(async () => { world.webviews[0]!.__url = `${A}/#/home`; emit(world.webviews[0]!, 'did-navigate-in-page') })
    await advance(PROBE_WINDOW + 1)
    expect(world.logins).toEqual([])
    expect(identities()).toBe(true)
    await click(button('[doca.site.showActivity]'), 'activity')
    await click(button('[doca.site.showActivity]'), 'back')
    expect(await ensureWebsiteSession()).toBe('out')
    expect(world.logins).toEqual([])
    await click(button('[doca.identity.reconnect]'), 'connect')
    await advance(PROBE_WINDOW + 1)
    expect(world.logins.map(entry => entry.body)).toEqual([{ login: 'ua', password: 'secret-a' }])
    await view.unmount()
  })

  it('C-13: a failed main-frame load ends in the failure notice with Retry and is not reloaded in a loop', async () => {
    const view = await mountHome(docaMock())
    const loads = world.loads.length
    await act(async () => {
      world.webviews[0]!.__url = 'chrome-error://chromewebdata/'
      emit(world.webviews[0]!, 'did-fail-load', { errorCode: -102 })
      emit(world.webviews[0]!, 'did-navigate')
    })
    await advance(1000)
    expect(text()).toContain('[doca.site.failed]')
    expect(button('[doca.tab.document.retry]')).toBeDefined()
    expect(world.loads).toHaveLength(loads)
    await view.unmount()
  })
})

describe('a connection that never saved its site', () => {
  it('shows the connection form alone on first use, prefills the address and saves the site', async () => {
    let saved = false
    const loginInfo = vi.fn(async () => saved
      ? { ok: true, value: { username: 'ua', password: 'secret-a', mcpToken: 'tok', serverUrl: A } }
      : { ok: false, error: { code: 'doca/not-configured', message: '' } })
    const save = vi.fn(async () => { saved = true; return { ok: true, value: { identities: [], activeId: undefined } } })
    const view = await mountHome(docaMock({ websiteLoginInfo: loginInfo, identitiesList: listed([]), identitiesSave: save }))
    // At once: nothing is stored that could sign the site in, so nothing is waited for.
    await advance(COMMIT_PROBE_DELAY + 10)
    expect(identities()).toBe(false)
    expect(text()).not.toContain('[doca.identity.empty]')
    expect(text()).toContain('[doca.connection.connectTitle]')
    expect(text()).toContain('[doca.connection.connectHint]')
    expect(text()).not.toContain('[doca.identity.noPassword]')
    expect((document.querySelector('input[name="serverUrl"]') as HTMLInputElement).value).toBe(A)
    expect(button('[doca.identity.reconnect]')).toBeUndefined()
    expect(world.logins).toEqual([])
    await type(document.querySelector('input[name="login"]'), 'ua')
    await type(document.querySelector('input[name="password"]'), 'secret-a')
    await act(async () => { document.querySelector('form.doca-signin')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    await advance(PROBE_WINDOW * 3)
    expect(save).toHaveBeenCalledWith({ username: 'ua', password: 'secret-a' })
    // The rebuilt guest finds the saved login and signs the site in.
    expect(world.logins.map(entry => entry.body)).toEqual([{ login: 'ua', password: 'secret-a' }])
    expect(identities()).toBe(false)
    expect(covered()).toBe(false)
    await view.unmount()
  })
})

describe('guest lifecycle', () => {
  it('ignores the outcome of a sign-in that was still in flight when the guest was rebuilt', async () => {
    const answer = deferred()
    world.loginGates.push(answer)
    world.loginStatus = 401
    const view = await mountHome(docaMock({ websiteLoginInfo: creds(A, 'ua', 'stale') }))
    await advance(PROBE_WINDOW + 1)
    expect(world.logins).toHaveLength(1)
    // The load fails while the sign-in is in flight: Retry rebuilds the guest.
    await act(async () => { emit(world.webviews[0]!, 'did-fail-load', { errorCode: -102 }) })
    await click(button('[doca.tab.document.retry]'), 'retry')
    await advance(PROBE_WINDOW + 1)
    expect(world.webviews).toHaveLength(2)
    // The rebuilt guest joins the request in flight; it does not send the password again.
    expect(world.logins).toHaveLength(1)
    expect(covered()).toBe(true)
    // The answer arrives: it settles the new guest only.
    await act(async () => { answer.resolve() })
    await advance(10)
    expect(covered()).toBe(false)
    expect(document.querySelector('form.doca-signin')).not.toBeNull()
    expect(world.logins).toHaveLength(1)
    await view.unmount()
  })

  it('follows a committed identity switch even when the list is closed while the commit is in flight', async () => {
    const select = deferred()
    const doca = docaMock({
      identitiesList: listed([identity('id-a', A, 'ua'), identity('id-b', B, 'ub')], 'id-a'),
      identitiesSelect: vi.fn(async () => { await select.promise; return { ok: true, value: { connected: true as const } } }),
      websiteLoginInfo: creds(B, 'ub', 'secret-b'),
    })
    const view = await mountSignedIn(doca)
    await click(button('[doca.connection.edit]'), 'open the identity surface')
    await click(row(hostB()).querySelector('.doca-identity-select'), 'select B')
    expect(identities()).toBe(true)
    // The user closes the surface before the host answers.
    await click(button('[doca.connection.edit]'), 'close the identity surface')
    expect(identities()).toBe(false)
    await act(async () => { select.resolve() })
    await advance(PROBE_WINDOW + 1)
    expect(world.webviews).toHaveLength(2)
    expect(world.loads.some(url => url.startsWith(B))).toBe(true)
    expect(world.logins.map(entry => entry.origin)).toEqual([B])
    await view.unmount()
  })

  it('gives up on an address that keeps redirecting off-site, and stops reloading', async () => {
    world.redirectTo = `${EVIL}/`
    const view = await mountHome(docaMock())
    await advance(5000)
    const loads = world.loads.length
    expect(loads).toBeGreaterThan(1)
    expect(loads).toBeLessThanOrEqual(6)
    expect(text()).toContain('[doca.site.failed]')
    await advance(5000)
    expect(world.loads).toHaveLength(loads)
    await view.unmount()
  })

  it('takes a page handed over while the guest was still waiting for its lease', async () => {
    world.acquireGate = deferred()
    world.sessions[A] = true
    const docUrl = `${A}/#/r/11111111-2222-4333-8444-555555555555?from=dsh&layout=compact`
    const view = await mountHome(docaMock())
    expect(world.webviews).toHaveLength(0)
    // The main view hands its page over now: the mounted listener is not there yet.
    await act(async () => { world.handoff?.(docUrl) })
    await act(async () => { world.acquireGate!.resolve() })
    await advance(PROBE_WINDOW + 1)
    expect(world.loads[0]).toBe(docUrl)
    await view.unmount()
  })

  it('lifts the cover when the page loaded but the site API does not answer, without raising the identity surface', async () => {
    world.apiDown = true
    const view = await mountHome(docaMock())
    await advance(PROBE_WINDOW * 3 + 1)
    expect(world.probes.length).toBeGreaterThanOrEqual(2)
    expect(covered()).toBe(false)
    expect(identities()).toBe(false)
    await view.unmount()
  })

  it('does not prefill one site\'s credentials under an address edited meanwhile', async () => {
    const answer = deferred()
    const loginInfo = vi.fn(async () => { await answer.promise; return { ok: true, value: { username: 'ua', password: 'secret-a', mcpToken: 'tok', serverUrl: A } } })
    const view = await mountSignedIn(docaMock({ websiteLoginInfo: loginInfo, identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') }))
    await click(button('[doca.connection.edit]'), 'open the identity surface')
    await click(button('[doca.identity.add]'), 'add an identity')
    expect(loginInfo).toHaveBeenCalledTimes(1)
    await type(document.querySelector('input[name="serverUrl"]'), B)
    await act(async () => { answer.resolve() })
    await advance(10)
    expect((document.querySelector('input[name="login"]') as HTMLInputElement).value).toBe('')
    expect((document.querySelector('input[name="password"]') as HTMLInputElement).value).toBe('')
    await view.unmount()
  })

  it('offers the identity surface from the failure notice of a site that cannot be reached', async () => {
    const doca = docaMock({ identitiesList: listed([identity('id-a', A, 'ua'), identity('id-b', B, 'ub')], 'id-a') })
    const view = await mountHome(doca)
    await act(async () => { emit(world.webviews[0]!, 'did-fail-load', { errorCode: -102 }) })
    await flush()
    expect(text()).toContain('[doca.site.failed]')
    expect(identities()).toBe(false)
    await click(button('[doca.identity.chooseOther]'), 'choose another identity')
    expect(identities()).toBe(true)
    await view.unmount()
  })

  it('reports an identity that could not be stored once the site was connected, and keeps the form', async () => {
    const save = vi.fn(async () => ({ ok: false, error: { code: 'doca/identity-save-failed', message: '' } }))
    const view = await mountHome(docaMock({ identitiesSave: save }))
    // First use: the form is open over the empty list.
    await advance(PROBE_WINDOW)
    expect(text()).toContain('[doca.connection.connectTitle]')
    await type(document.querySelector('input[name="serverUrl"]'), A)
    await type(document.querySelector('input[name="login"]'), 'ua')
    await type(document.querySelector('input[name="password"]'), 'secret-a')
    await act(async () => { document.querySelector('form.doca-signin')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    await advance(10)
    expect(save).toHaveBeenCalledWith({ username: 'ua', password: 'secret-a' })
    expect(text()).toContain('[doca.error.identity-save-failed]')
    expect(text()).toContain('[doca.connection.connectTitle]')
    await view.unmount()
  })

  it('names the reason when the host cannot connect, and offers the connection form instead of Connect', async () => {
    // The saved token reference holds nothing: the host reports the site as not configured.
    const tokenGone = { state: 'unconfigured', serverUrl: A, openInBrowserTab: true }
    const view = await mountHome(docaMock({ status: vi.fn(async () => ({ ok: true, value: tokenGone })), identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') }), { resolveUrl: async () => null })
    await advance(100)
    expect(identities()).toBe(true)
    expect(text()).toContain('[doca.connection.inactive]')
    expect(text()).toContain('[doca.error.token-missing]')
    // Connect signs the website in again; it cannot do anything about the connection itself.
    expect(button('[doca.identity.reconnect]')).toBeUndefined()
    await click(button('[doca.identity.connectAgain]'), 'connect again')
    expect(text()).toContain('[doca.connection.connectTitle]')
    expect(text()).not.toContain('[doca.connection.inactive]')
    await view.unmount()
    // A probe failure names its own reason.
    const unreachable = await mountHome(docaMock({ status: connection('failed', A), identitiesList: listed([identity('id-a', A, 'ua')], 'id-a') }), { resolveUrl: async () => null })
    await advance(100)
    // The default failed state carries no reason in the mock: the notice names the unreachable site.
    expect(text()).toContain('[doca.connection.inactive]')
    await unreachable.unmount()
  })

  it('marks the configured identity current even while its site is unreachable', async () => {
    const doca = docaMock({ status: connection('failed', A), identitiesList: listed([identity('id-a', A, 'ua'), identity('id-b', B, 'ub')], 'id-a') })
    const view = await mountHome(doca, { resolveUrl: async () => null })
    await advance(100)
    expect(identities()).toBe(true)
    expect(row(hostA()).textContent).toContain('[doca.identity.current]')
    expect(row(hostA()).querySelector('.doca-identity-select')).toBeNull()
    expect(row(hostB()).querySelector('.doca-identity-select')).not.toBeNull()
    await view.unmount()
  })

  it('discloses credentials on demand without selecting that identity, and hides them again on close', async () => {
    const info = creds(B, 'ub', 'fixture-value')
    const select = vi.fn()
    const doca = docaMock({ websiteLoginInfo: info, identitiesSelect: select, identitiesList: listed([identity('id-a', A, 'ua'), identity('id-b', B, 'ub')], 'id-a') })
    await mountHome(doca, { desktop: undefined })
    expect(row(hostA()).textContent).toContain('[doca.identity.connected]')
    expect(row(hostB()).querySelector('.doca-secret-pill')).toBeNull()
    const toggle = () => row(hostB()).querySelector('.doca-credentials-toggle')
    await click(toggle(), 'manage credentials')
    expect(toggle()?.getAttribute('aria-expanded')).toBe('true')
    expect(info).not.toHaveBeenCalled()
    expect(row(hostB()).querySelectorAll('.doca-secret-pill')).toHaveLength(2)
    await click(row(hostB()).querySelector('.doca-secret-pill'), 'reveal')
    expect(row(hostB()).textContent).toContain('fixture-value')
    await click(toggle(), 'close credentials')
    await click(toggle(), 'reopen credentials')
    expect(row(hostB()).textContent).not.toContain('fixture-value')
    expect(select).not.toHaveBeenCalled()
    await click(button('[doca.identity.add]'), 'add identity')
    expect(document.querySelector('.doca-signin')).not.toBeNull()
    expect(document.querySelector('.doca-identity-row')).toBeNull()
    await click(button('[doca.connection.cancel]'), 'cancel')
    expect(row(hostB()).querySelector('.doca-secret-pill')).toBeNull()
  })
})
