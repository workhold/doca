import { Client, SdkError, SdkHttpError, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import pkg from '../../package.json' with { type: 'json' }
import type { DocaWire, DocaWireError, WireCall, WireInitializeResult, WireResult } from './types.js'
import { mapHttpStatus } from './types.js'
import { ok } from './result.js'

/** Doca's externally visible meta tools; they are called directly, not via doca_call. */
const META_TOOLS = new Set(['doca_tools', 'doca_describe_tools', 'doca_call', 'doca_skills', 'doca_load_skill', 'doca_context_close'])

/** Connect handshake budget; independent of any caller's signal so one cancellation never fails a shared connect. */
const CONNECT_TIMEOUT_MS = 10_000
/** Per-request budget for tool calls (the SDK's own default, made explicit). */
const REQUEST_TIMEOUT_MS = 60_000
/** Longest response excerpt kept in a wire error message. */
const MESSAGE_EXCERPT_CHARS = 300

export interface HttpWireOptions {
  /** Normalized Doca origin (no trailing slash). */
  serverUrl: string
  /** Bearer token (doca_mcp_v1_…). Resolve credential references before construction. */
  token: string
  userId?: string
  clientName?: string
  clientVersion?: string
  /** Called whenever a call comes back `unauthorized`: the credential may have changed or been revoked. */
  onUnauthorized?: () => void
}

interface TextBlock {
  type: 'text'
  text: string
}

/**
 * One MCP client for a single site and credential generation.
 */
export class HttpDocaWire implements DocaWire {
  private client: Client | undefined
  private connecting: Promise<Client> | undefined
  private readonly endpoint: string
  private readonly lifetime = new AbortController()

  constructor(private readonly options: HttpWireOptions) {
    this.endpoint = `${options.serverUrl}/api/v1/mcp`
  }

  async initialize(signal?: AbortSignal): Promise<WireResult<WireInitializeResult>> {
    try {
      const client = await this.ensureClient(signal)
      const info = client.getServerVersion()
      return ok({ serverVersion: info?.version ?? '' })
    } catch (error) {
      return { ok: false, error: this.classify(error, signal) }
    }
  }

  async listTools(signal?: AbortSignal): Promise<WireResult<string[]>> {
    try {
      const client = await this.ensureClient(signal)
      const result = await client.listTools(undefined, { signal: this.signal(signal), timeout: CONNECT_TIMEOUT_MS, cacheMode: 'refresh' })
      return ok(result.tools.map((tool) => tool.name))
    } catch (error) {
      return { ok: false, error: this.classify(error, signal) }
    }
  }

  async call(request: WireCall, signal?: AbortSignal): Promise<WireResult> {
    try {
      const client = await this.ensureClient(signal)
      const direct = META_TOOLS.has(request.tool) && request.contextId === undefined
      const userId = request.userId ?? this.options.userId
      const toolPayload = direct
        ? { name: request.tool, arguments: { ...request.input, ...(userId === undefined ? {} : { userId }) } }
        : {
            name: 'doca_call',
            arguments: {
              contextId: request.contextId,
              requestId: request.requestId,
              tool: request.tool,
              input: request.input,
              ...(userId === undefined ? {} : { userId }),
            },
          }
      const result = await client.callTool(toolPayload, { signal: this.signal(signal), timeout: REQUEST_TIMEOUT_MS })
      if (result.isError === true) {
        const error = toolError(result.content as TextBlock[] | undefined)
        this.notifyUnauthorized(error)
        return { ok: false, error }
      }
      const text = (result.content as TextBlock[] | undefined)?.find((block) => block.type === 'text')?.text
      return ok(parsePayload(text))
    } catch (error) {
      const classified = this.classify(error, signal)
      this.notifyUnauthorized(classified)
      return { ok: false, error: classified }
    }
  }

  close(): void {
    this.lifetime.abort()
    if (this.client !== undefined) void this.client.close().catch(() => {})
  }

  private notifyUnauthorized(error: DocaWireError): void {
    if (error.kind === 'unauthorized') this.options.onUnauthorized?.()
  }

  private classify(error: unknown, caller?: AbortSignal): DocaWireError {
    return classifyTransportError(error, caller === undefined ? this.lifetime.signal : AbortSignal.any([caller, this.lifetime.signal]))
  }

  private signal(caller?: AbortSignal): AbortSignal {
    return caller === undefined ? this.lifetime.signal : AbortSignal.any([caller, this.lifetime.signal])
  }

  private async ensureClient(caller?: AbortSignal): Promise<Client> {
    const signal = this.signal(caller)
    signal.throwIfAborted()
    // The shared handshake runs under the wire's lifetime and its own deadline;
    // each caller re-checks its own signal below once the client exists.
    this.connecting ??= this.connect().catch(error => {
      this.connecting = undefined
      throw error
    })
    const client = await this.connecting
    signal.throwIfAborted()
    return client
  }

  private async connect(): Promise<Client> {
    const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(CONNECT_TIMEOUT_MS)])
    const client = new Client(
      { name: this.options.clientName ?? pkg.name, version: this.options.clientVersion ?? pkg.version },
      { capabilities: {}, versionNegotiation: { mode: 'auto' } },
    )
    const transport = new StreamableHTTPClientTransport(new URL(this.endpoint), {
      requestInit: { headers: { authorization: `Bearer ${this.options.token}` }, redirect: 'error' },
    })
    try {
      await client.connect(transport, { signal, timeout: CONNECT_TIMEOUT_MS })
      signal.throwIfAborted()
      this.client = client
      return client
    } catch (error) {
      await client.close().catch(() => {})
      throw error
    }
  }
}

/** Doca tool-level errors arrive as `isError` content `{error, status}`. */
function toolError(content: TextBlock[] | undefined): DocaWireError {
  const text = content?.find((block) => block.type === 'text')?.text
  try {
    const payload = typeof text === 'string' ? (JSON.parse(text) as Record<string, unknown>) : undefined
    const status = typeof payload?.['status'] === 'number' ? payload['status'] : undefined
    const message = typeof payload?.['error'] === 'string' ? payload['error'] : ''
    if (status !== undefined) return mapHttpStatus(status, message)
  } catch {
    // fall through to a generic rejected error
  }
  return { kind: 'rejected', message: text ?? 'Doca rejected the call' }
}

function parsePayload(text: string | undefined): unknown {
  if (text === undefined) return {}
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function excerpt(text: string): string {
  return text.length > MESSAGE_EXCERPT_CHARS ? `${text.slice(0, MESSAGE_EXCERPT_CHARS)}…` : text
}

/**
 * The message a non-OK HTTP response carries: Doca's error body (`{message}` or
 * `{code}`), else the raw response text, else the SDK's own summary.
 */
function responseMessage(error: SdkHttpError): string {
  const data = error.data as { text?: unknown } | undefined
  const text = typeof data?.text === 'string' ? data.text : ''
  if (text !== '') {
    try {
      const body = JSON.parse(text) as Record<string, unknown>
      if (typeof body?.['message'] === 'string' && body['message'] !== '') return excerpt(body['message'])
      if (typeof body?.['code'] === 'string' && body['code'] !== '') return excerpt(body['code'])
    } catch {
      // not JSON: fall through to the raw text
    }
    return excerpt(text)
  }
  return error.message
}

/**
 * Classify a transport failure structurally before any text matching:
 * the caller's aborted signal; the SDK's HTTP error (status first, the
 * response body as the message); the SDK's own error codes; and only then
 * the legacy message patterns.
 */
export function classifyTransportError(error: unknown, signal?: AbortSignal): DocaWireError {
  if (signal?.aborted) return { kind: 'aborted' }
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof SdkHttpError) {
    return mapHttpStatus(error.status, responseMessage(error))
  }
  if (error instanceof SdkError) {
    const code: string = error.code
    if (code === 'REQUEST_TIMEOUT' || code === 'NOT_CONNECTED' || code === 'CONNECTION_CLOSED' || code === 'SEND_FAILED'
      || code === 'ERA_NEGOTIATION_FAILED' || code.startsWith('CLIENT_HTTP_')) {
      return { kind: 'network', cause: error }
    }
    return { kind: 'protocol', message }
  }
  if (error instanceof Error && error.name === 'UnauthorizedError') return { kind: 'unauthorized', message }
  if (error instanceof Error && error.name === 'ProtocolError') return { kind: 'protocol', message }
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) return { kind: 'aborted' }
  if (/[(\s]401[\s):]|unauthorized/i.test(message)) return { kind: 'unauthorized', message }
  if (/[(\s]403[\s):]|forbidden/i.test(message)) return { kind: 'forbidden', message }
  if (/[(\s]429[\s):]|rate/i.test(message)) return { kind: 'busy', message }
  return { kind: 'network', cause: error }
}
