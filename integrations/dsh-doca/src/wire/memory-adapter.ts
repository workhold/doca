import type { DocaWire, WireCall, WireResult, WireInitializeResult } from './types.js'
import { ok, err } from './result.js'

export interface MemoryWireScript {
  /** initialize() result; defaults to a mock version string. */
  serverVersion?: string
  /** initialize() error override (e.g. unauthorized to simulate a rejected token). */
  initializeError?: Parameters<typeof err>[0]
  /** listTools() result; defaults to Doca's six meta tools. */
  tools?: string[]
  /** listTools() error override (e.g. busy). */
  listToolsError?: Parameters<typeof err>[0]
  /**
   * Handler for every call(). Tests close over their own fixtures here;
   * returning an error simulates Doca rejecting the operation.
   */
  onCall?: (call: WireCall) => WireResult | Promise<WireResult>
}

export const MOCK_META_TOOLS = ['doca_tools', 'doca_describe_tools', 'doca_call', 'doca_skills', 'doca_load_skill', 'doca_context_close']

/**
 * In-memory DocaWire replaying recorded real-Doca behavior for unit tests.
 * No network. Assertions can inspect `calls` to verify what crossed the seam.
 */
export class MemoryDocaWire implements DocaWire {
  readonly calls: WireCall[] = []
  private nextRequestId = 0
  closed = false

  constructor(private readonly script: MemoryWireScript = {}) {}

  async initialize(): Promise<WireResult<WireInitializeResult>> {
    if (this.script.initializeError !== undefined) return err(this.script.initializeError)
    return ok({ serverVersion: this.script.serverVersion ?? '0.2.45-mock' })
  }

  async listTools(): Promise<WireResult<string[]>> {
    if (this.script.listToolsError !== undefined) return err(this.script.listToolsError)
    return ok(this.script.tools ?? [...MOCK_META_TOOLS])
  }

  async call(request: WireCall): Promise<WireResult> {
    this.calls.push({ ...request, requestId: request.requestId ?? `req-${this.nextRequestId++}` })
    if (this.script.onCall === undefined) return ok({})
    return await this.script.onCall(request)
  }

  close(): void {
    this.closed = true
  }
}
