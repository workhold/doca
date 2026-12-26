import type { ToolExecutionResult } from '../dsh-types.js'
import type { DocaCall } from '../wire/types.js'
import { classifyCall, type OperationClass } from '../traits/classification.js'

export type LedgerStatus = 'requested' | 'succeeded' | 'failed' | 'denied' | 'cancelled'
export type LedgerTarget = 'document' | 'file' | 'folder' | 'other'

export interface LedgerEntry {
  id: string
  callId: string
  tool: string
  class: OperationClass
  target: LedgerTarget
  resourceId?: string
  title?: string
  status: LedgerStatus
  at: number
  detail?: string
}

export interface Outcome {
  status: Exclude<LedgerStatus, 'requested'>
  detail?: string
}

/**
 * Classify a final DSH tool result. Verified against DSH 0.3.0-rc.4's
 * pipeline: `tools/result` fires for every terminal outcome, denials carry
 * `ApprovalError` identity codes, cancellations carry `AbortError` codes
 * (packages/core/tools/src/pipeline.ts).
 */
export function classifyOutcome(result: ToolExecutionResult): Outcome {
  if (!result.isError) return { status: 'succeeded' }
  const info = result.error.info
  if (info?.name === 'ApprovalError') return { status: 'denied', detail: result.error.message }
  if (info?.name === 'AbortError') return { status: 'cancelled', detail: result.error.message }
  const reason = info?.reason ?? result.error.message
  return { status: 'failed', detail: reason }
}

const EDIT_TOOLS = new Set(['rich_text_edit', 'markdown_edit', 'canvas_edit', 'presentation_edit', 'spreadsheet_edit'])
const DOCUMENT_TOOLS = new Set([
  'document_read', 'document_exists', 'canvas_view', 'document_request_access',
  'document_create', 'resource_manage', ...EDIT_TOOLS,
  'comment_list', 'comment_thread', 'comment_create', 'comment_reply', 'comment_resolve', 'comment_reopen',
])
/** Doca file tools plus the plugin's own transfer tools: both move files. */
const FILE_TOOLS = new Set([
  'file_browse', 'file_read', 'file_search', 'file_content', 'file_manage',
  'file_create', 'file_download', 'file_upload_begin', 'file_upload_chunk',
  'file_upload_complete', 'file_upload_abort', 'doca_put_files', 'doca_get_file',
])
const FOLDER_TOOLS = new Set(['file_folder_manage'])

function idOf(input: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = input[key]
    if (typeof value === 'string' && value !== '') return value
  }
  return undefined
}

function nameOf(input: Record<string, unknown>): string | undefined {
  for (const key of ['title', 'name']) {
    const value = input[key]
    if (typeof value === 'string' && value !== '') return value
  }
  return undefined
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * DSH's MCP bridge hands `tools/result` the envelope `{content,
 * structuredContent}`; Doca's payload sits under `structuredContent.result`.
 * The plugin's own tools return their value directly.
 */
export function envelopePayload(value: unknown): Record<string, unknown> {
  const envelope = asRecord(value)
  const structured = asRecord(envelope?.['structuredContent'])
  const inner = asRecord(structured?.['result'])
  return inner ?? envelope ?? {}
}

function targetOf(tool: string): LedgerTarget {
  if (DOCUMENT_TOOLS.has(tool)) return 'document'
  if (FOLDER_TOOLS.has(tool)) return 'folder'
  if (FILE_TOOLS.has(tool)) return 'file'
  return 'other'
}

/** Max retained entries per DSH session scope; oldest dropped first. */
export const LEDGER_CAPACITY = 200
/** Scopes untouched for this long are dropped together with their entries. */
export const LEDGER_SCOPE_IDLE_MS = 4 * 60 * 60 * 1000

interface Scope {
  entries: LedgerEntry[]
  touchedAt: number
}

/**
 * Per-session record of assistant operations on Doca, in memory only.
 * One scope per DSH session; scopes are isolated and never share state, and
 * a scope nobody touched for hours is forgotten.
 */
export class SessionLedger {
  private readonly scopes = new Map<string, Scope>()
  private seq = 0
  private readonly now: () => number

  constructor(opts: { now?: () => number } = {}) {
    this.now = opts.now ?? Date.now
  }

  /** Record intent before the call runs (from the pre-execute listener). */
  recordIntent(scope: string, call: DocaCall, callId: string): void {
    const cls = classifyCall(call.tool, call.input)
    if (cls === 'internal') return
    const now = this.now()
    this.pruneIdle(now)
    const record = this.scope(scope, now)
    const entry: LedgerEntry = {
      id: `dsh-doca-${++this.seq}`,
      callId,
      tool: call.tool,
      class: cls,
      target: targetOf(call.tool),
      resourceId: idOf(call.input, ['resourceId', 'fileId', 'folderId']),
      title: nameOf(call.input),
      status: 'requested',
      at: now,
    }
    record.entries.push(entry)
    if (record.entries.length > LEDGER_CAPACITY) record.entries.splice(0, record.entries.length - LEDGER_CAPACITY)
  }

  /** Attach the terminal outcome (from the tools/result listener). */
  recordOutcome(scope: string, callId: string, outcome: Outcome, result?: ToolExecutionResult): void {
    const now = this.now()
    this.pruneIdle(now)
    const record = this.scopes.get(scope)
    if (record === undefined) return
    record.touchedAt = now
    for (let i = record.entries.length - 1; i >= 0; i--) {
      const entry = record.entries[i]!
      if (entry.callId !== callId || entry.status !== 'requested') continue
      entry.status = outcome.status
      if (outcome.detail !== undefined) entry.detail = outcome.detail
      this.absorbResult(entry, result)
      return
    }
  }

  entries(scope: string): readonly LedgerEntry[] {
    return this.scopes.get(scope)?.entries ?? []
  }

  private scope(key: string, now: number): Scope {
    let record = this.scopes.get(key)
    if (record === undefined) {
      record = { entries: [], touchedAt: now }
      this.scopes.set(key, record)
    }
    record.touchedAt = now
    return record
  }

  private pruneIdle(now: number): void {
    for (const [key, record] of this.scopes) {
      if (now - record.touchedAt > LEDGER_SCOPE_IDLE_MS) this.scopes.delete(key)
    }
  }

  /** Fold document ids and titles out of a successful result into the entry, reading explicit paths only. */
  private absorbResult(entry: LedgerEntry, result?: ToolExecutionResult): void {
    if (result === undefined || result.isError) return
    const payload = envelopePayload(result.value)
    const resource = asRecord(payload['resource'])
    const id = nonEmpty(payload['id'])
    const resourceId = nonEmpty(payload['resourceId']) ?? nonEmpty(resource?.['id'])
    const title = nonEmpty(resource?.['title']) ?? nonEmpty(payload['title'])
    switch (entry.tool) {
      case 'document_read':
        entry.resourceId = resourceId ?? entry.resourceId
        entry.title = title ?? entry.title
        break
      case 'document_create':
        entry.resourceId = id ?? resourceId ?? entry.resourceId
        entry.title = title ?? entry.title
        break
      case 'doca_get_file':
        entry.title = nonEmpty(payload['name']) ?? entry.title
        break
      default:
        if (EDIT_TOOLS.has(entry.tool) || entry.tool === 'resource_manage') {
          entry.resourceId = resourceId ?? entry.resourceId
          entry.title = title ?? entry.title
        }
    }
  }
}
