/**
 * The Doca wire: the seam that owns every detail of Doca's MCP protocol.
 * Everything on the plugin side sees structured results or typed errors —
 * never HTTP, never MCP envelopes. See design/LLD.md section 3.3.
 */

/** One assistant-operation request as the plugin reasons about it. */
export interface DocaCall {
  /** Doca assistant tool name (`document_read`, `file_manage`, …). */
  tool: string
  input: Record<string, unknown>
  /** Company service: Doca user to act as. */
  userId?: string
}

export interface WireCall extends DocaCall {
  /** Doca execution context to run the call in. */
  contextId?: string
  /** Unique per attempt; Doca deduplicates repeats. */
  requestId?: string
}

export type DocaWireError =
  | { kind: 'unauthorized'; message: string }
  | { kind: 'forbidden'; message: string }
  | { kind: 'not-found'; message: string }
  | { kind: 'conflict'; message: string }
  | { kind: 'too-large' }
  | { kind: 'busy'; message: string }
  | { kind: 'rejected'; message: string }
  | { kind: 'server'; message: string }
  | { kind: 'network'; cause: unknown }
  | { kind: 'aborted' }
  | { kind: 'protocol'; message: string }

export type WireResult<T = unknown> = { ok: true; value: T } | { ok: false; error: DocaWireError }

export interface WireInitializeResult {
  serverVersion: string
}

export interface DocaWire {
  /** Handshake; returns the Doca version and refreshes connection state. */
  initialize(signal?: AbortSignal): Promise<WireResult<WireInitializeResult>>
  /** Names of Doca's externally visible tools (the 6 meta tools). */
  listTools(signal?: AbortSignal): Promise<WireResult<string[]>>
  /** Invoke one externally visible tool, usually `doca_call`. */
  call(request: WireCall, signal?: AbortSignal): Promise<WireResult>
  close(): void
}

/** Map an HTTP status (transport level or Doca's tool-level `{error, status}` body) to a wire error. */
export function mapHttpStatus(status: number, message = ''): DocaWireError {
  if (status === 401) return { kind: 'unauthorized', message }
  if (status === 403) return { kind: 'forbidden', message }
  if (status === 404) return { kind: 'not-found', message }
  if (status === 409) return { kind: 'conflict', message }
  if (status === 413) return { kind: 'too-large' }
  if (status === 429) return { kind: 'busy', message }
  if (status === 400 || status === 422) return { kind: 'rejected', message }
  return { kind: 'server', message }
}

/** Every DocaWireError variant has a printable form; `message` is optional. */
export function wireErrorMessage(error: DocaWireError): string {
  return 'message' in error && typeof error.message === 'string' && error.message !== ''
    ? error.message
    : error.kind
}
