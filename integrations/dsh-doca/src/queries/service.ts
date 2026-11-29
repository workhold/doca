import type { Context } from '@deepseek-ai/cordis'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import type { SignInInput } from '../account/connection.js'
import { connectionFailure } from '../account/sign-in.js'
import { ContextOpenError } from '../contexts/contexts.js'
import type { Reading, DocumentView, ImageContent, SearchPage } from '../reading/reading.js'
import type { SessionLedger, LedgerEntry } from '../ledger/ledger.js'
import type { DocaWireError, WireResult } from '../wire/types.js'

export type UiOutcome<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } }

export interface UiConnectionState {
  state: 'unconfigured' | 'ready' | 'failed'
  serverUrl: string
  openInBrowserTab: boolean
  serverVersion?: string
  reason?: string
}

export interface UiIdentity {
  id: string
  name: string
  serverUrl: string
  username: string
  active?: boolean
}

export interface UiIdentityState {
  identities: UiIdentity[]
  activeId?: string
}

/** Stored website credentials of one identity, with the site they belong to. The
 * client sends them only to that site. */
export interface WebsiteLoginInfo {
  username: string
  password: string
  mcpToken: string
  /** Normalized address of the identity's site. */
  serverUrl: string
}

export interface IdentitiesBackend {
  list(signal: AbortSignal): Promise<UiOutcome<UiIdentityState>>
  save(args: { name?: string; username: string; password?: string }, signal: AbortSignal): Promise<UiOutcome<UiIdentityState>>
  remove(args: { id: string }, signal: AbortSignal): Promise<UiOutcome<UiIdentityState>>
  select(args: { id: string }, signal: AbortSignal): Promise<UiOutcome<{ connected: true }>>
  websiteLoginInfo(args: { id?: string }, signal: AbortSignal): Promise<UiOutcome<WebsiteLoginInfo>>
}

export interface DocaQueriesBackend {
  status(): Promise<UiConnectionState>
  refresh(): Promise<UiConnectionState>
  reading(): Reading | undefined
  ledger: SessionLedger
  signIn(input: SignInInput, signal: AbortSignal): Promise<UiOutcome<{ connected: true }>>
  identities?: IdentitiesBackend
}

function fromWireError(error: DocaWireError) {
  switch (error.kind) {
    case 'not-found':
    case 'forbidden': return connectionFailure('not-found', 'This document is not available.')
    case 'busy':
    case 'conflict': return connectionFailure('busy', 'Doca is busy. Try again later.')
    case 'aborted': return connectionFailure('cancelled', 'The request was cancelled.')
    case 'unauthorized': return connectionFailure('mcp-denied', 'Doca did not allow MCP access.')
    case 'protocol': return connectionFailure('unsupported', 'Doca returned an unsupported response.')
    default: return connectionFailure('unreachable', 'Could not complete the request to Doca.')
  }
}

export default class DocaQueriesService extends TypertRemoteService {
  constructor(ctx: Context, private readonly backend: DocaQueriesBackend) {
    super(ctx, 'doca', { namespace: 'doca' })
  }

  @Remote
  async status(signal: AbortSignal): Promise<UiOutcome<UiConnectionState>> {
    signal.throwIfAborted()
    return { ok: true, value: await this.backend.status() }
  }

  @Remote
  async refresh(signal: AbortSignal): Promise<UiOutcome<UiConnectionState>> {
    signal.throwIfAborted()
    if (!this.owner()) return connectionFailure('denied', 'Only the Harness owner can refresh the connection.')
    return { ok: true, value: await this.backend.refresh() }
  }

  @Remote
  async signIn(args: SignInInput, signal: AbortSignal): Promise<UiOutcome<{ connected: true }>> {
    if (!this.owner()) return connectionFailure('denied', 'Only the Harness owner can change the connection.')
    return await this.backend.signIn(args, signal)
  }

  @Remote
  async search(args: { query: string }, signal: AbortSignal): Promise<UiOutcome<SearchPage>> {
    return await this.read(reading => reading.search('ui', args.query, signal))
  }

  @Remote
  async document(args: { resourceId: string }, signal: AbortSignal): Promise<UiOutcome<DocumentView>> {
    return await this.read(reading => reading.document('ui', args.resourceId, signal))
  }

  @Remote
  async canvasImage(args: { resourceId: string }, signal: AbortSignal): Promise<UiOutcome<ImageContent>> {
    return await this.read(reading => reading.canvasImage('ui', args.resourceId, signal))
  }

  @Remote
  ledger(args: { sessionId: string }, signal: AbortSignal): UiOutcome<readonly LedgerEntry[]> {
    signal.throwIfAborted()
    if (!this.owner()) return connectionFailure('denied', 'Only the Harness owner can see Doca activity.')
    const entries = this.backend.ledger.entries(args.sessionId).map(({ detail, resourceId, title, ...entry }) => ({
      ...entry,
      ...(resourceId === undefined ? {} : { resourceId }),
      ...(title === undefined ? {} : { title }),
    }))
    return { ok: true, value: entries }
  }

  private identities(): IdentitiesBackend | undefined {
    if (!this.owner()) return undefined
    return this.backend.identities
  }

  @Remote
  async identitiesList(signal: AbortSignal): Promise<UiOutcome<UiIdentityState>> {
    signal.throwIfAborted()
    const backend = this.identities()
    if (backend === undefined) return connectionFailure('denied', 'Only the Harness owner can manage Doca identities.')
    return await backend.list(signal)
  }

  @Remote
  async identitiesSave(args: { name?: string; username: string; password?: string }, signal: AbortSignal): Promise<UiOutcome<UiIdentityState>> {
    signal.throwIfAborted()
    const backend = this.identities()
    if (backend === undefined) return connectionFailure('denied', 'Only the Harness owner can manage Doca identities.')
    return await backend.save(args, signal)
  }

  @Remote
  async identitiesRemove(args: { id: string }, signal: AbortSignal): Promise<UiOutcome<UiIdentityState>> {
    signal.throwIfAborted()
    const backend = this.identities()
    if (backend === undefined) return connectionFailure('denied', 'Only the Harness owner can manage Doca identities.')
    return await backend.remove(args, signal)
  }

  @Remote
  async identitiesSelect(args: { id: string }, signal: AbortSignal): Promise<UiOutcome<{ connected: true }>> {
    signal.throwIfAborted()
    const backend = this.identities()
    if (backend === undefined) return connectionFailure('denied', 'Only the Harness owner can manage Doca identities.')
    return await backend.select(args, signal)
  }

  @Remote
  async websiteLoginInfo(args: { id?: string }, signal: AbortSignal): Promise<UiOutcome<WebsiteLoginInfo>> {
    signal.throwIfAborted()
    const backend = this.identities()
    if (backend === undefined) return connectionFailure('denied', 'Only the Harness owner can manage Doca identities.')
    return await backend.websiteLoginInfo(args, signal)
  }

  private owner(): boolean {
    return this.ctx.invocation?.peer.principal.kind === 'owner'
  }

  private async read<T>(read: (reading: Reading) => Promise<WireResult<T>>): Promise<UiOutcome<T>> {
    const reading = this.backend.reading()
    if (reading === undefined) return connectionFailure('not-configured', 'Connect Doca before reading documents.')
    try {
      const result = await read(reading)
      return result.ok ? result : fromWireError(result.error)
    } catch (error) {
      if (error instanceof ContextOpenError) return fromWireError(error.cause2)
      if (error instanceof Error && error.name === 'AbortError') return fromWireError({ kind: 'aborted' })
      return connectionFailure('unreachable', 'Could not complete the request to Doca.')
    }
  }
}
