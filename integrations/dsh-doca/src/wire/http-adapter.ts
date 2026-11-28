import { Client } from '@modelcontextprotocol/client'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { DocaWire, DocaWireError, WireCall, WireInitializeResult, WireResult } from './types.js'
import { mapHttpStatus } from './types.js'
import { ok } from './result.js'

/** Doca's externally visible meta tools; they are called directly, not via doca_call. */
const META_TOOLS = new Set(['doca_tools', 'doca_describe_tools', 'doca_call', 'doca_skills', 'doca_load_skill', 'doca_context_close'])

export interface HttpWireOptions {
  /** Normalized Doca origin (no trailing slash). */
  serverUrl: string
  /** Bearer token (doca_mcp_v1_…). Resolve credential references before construction. */
  token: string
  userId?: string
  clientName?: string
  clientVersion?: string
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
      return { ok: false, error: classifyTransportError(error) }
    }
  }

  async listTools(signal?: AbortSignal): Promise<WireResult<string[]>> {
    try {
      const client = await this.ensureClient(signal)
      const result = await client.listTools(undefined, { signal: this.signal(signal), timeout: 10_000, cacheMode: 'refresh' })
      return ok(result.tools.map((tool) => tool.name))
    } catch (error) {
      return { ok: false, error: classifyTransportError(error) }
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
      const result = await client.callTool(toolPayload, { signal: this.signal(signal) })
      if (result.isError === true) {
        return { ok: false, error: toolError(result.content as TextBlock[] | undefined) }
      }
      const text = (result.content as TextBlock[] | undefined)?.find((block) => block.type === 'text')?.text
      return ok(parsePayload(text))
    } catch (error) {
      return { ok: false, error: classifyTransportError(error) }
    }
  }

  close(): void {
    this.lifetime.abort()
    if (this.client !== undefined) void this.client.close().catch(() => {})
  }

  private signal(caller?: AbortSignal): AbortSignal {
    return caller === undefined ? this.lifetime.signal : AbortSignal.any([caller, this.lifetime.signal])
  }

  private async ensureClient(caller?: AbortSignal): Promise<Client> {
    const signal = this.signal(caller)
    signal.throwIfAborted()
    this.connecting ??= this.connect(signal).catch(error => {
      this.connecting = undefined
      throw error
    })
    const client = await this.connecting
    signal.throwIfAborted()
    return client
  }

  private async connect(signal: AbortSignal): Promise<Client> {
    const client = new Client(
      { name: this.options.clientName ?? '@smartdoca/dsh-doca', version: this.options.clientVersion ?? '0.1.0' },
      { capabilities: {}, versionNegotiation: { mode: 'auto' } },
    )
    const transport = new StreamableHTTPClientTransport(new URL(this.endpoint), {
      requestInit: { headers: { authorization: `Bearer ${this.options.token}` }, redirect: 'error' },
    })
    try {
      await client.connect(transport, { signal, timeout: 10_000 })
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

function classifyTransportError(error: unknown): DocaWireError {
  const message = error instanceof Error ? error.message : String(error)
  if (/401|unauthorized/i.test(message)) return { kind: 'unauthorized', message }
  if (/403|forbidden/i.test(message)) return { kind: 'forbidden', message }
  if (/429|rate/i.test(message)) return { kind: 'busy', message }
  if (error instanceof Error && error.name === 'AbortError') return { kind: 'aborted' }
  // The SDK signals protocol violations with McpError (a `code` property).
  if (typeof error === 'object' && error !== null && 'code' in error) return { kind: 'protocol', message }
  return { kind: 'network', cause: error }
}
