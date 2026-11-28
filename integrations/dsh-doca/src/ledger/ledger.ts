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
 * Classify a final DSH tool result. Verified against DSH 0.2.2-rc.2's
 * pipeline: `tools/result` fires for every terminal outcome, denials carry
 * `ApprovalError` identity codes, cancellations carry `AbortError` codes
 * (packages/core/tools/src/pipeline.ts). Design/LLD section 3.8.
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
])
const FILE_TOOLS = new Set([
  'file_browse', 'file_read', 'file_search', 'file_content', 'file_manage',
  'file_create', 'file_download', 'file_upload_begin', 'file_upload_chunk',
  'file_upload_complete', 'file_upload_abort',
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

function resultIdOf(value: unknown, keys: string[]): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  for (const key of keys) {
    const entry = record[key]
    if (typeof entry === 'string' && entry !== '') return entry
    if (typeof entry === 'object' && entry !== null) {
      const nested = resultIdOf(entry, keys)
      if (nested !== undefined) return nested
    }
  }
  return undefined
}

function targetOf(tool: string): LedgerTarget {
  if (DOCUMENT_TOOLS.has(tool)) return 'document'
  if (FOLDER_TOOLS.has(tool)) return 'folder'
  if (FILE_TOOLS.has(tool)) return 'file'
  return 'other'
}

/** Max retained entries per DSH session scope; oldest dropped first. */
export const LEDGER_CAPACITY = 200

/**
 * Per-session record of assistant operations on Doca, in memory only.
 * One scope per DSH session; scopes are isolated and never share state.
 */
export class SessionLedger {
  private readonly scopes = new Map<string, LedgerEntry[]>()
  private seq = 0

  /** Record intent before the call runs (from the pre-execute listener). */
  recordIntent(scope: string, call: DocaCall, callId: string): void {
    const cls = classifyCall(call.tool, call.input)
    if (cls === 'internal') return
    const list = this.scopes.get(scope) ?? []
    const entry: LedgerEntry = {
      id: `dsh-doca-${++this.seq}`,
      callId,
      tool: call.tool,
      class: cls,
      target: targetOf(call.tool),
      resourceId: idOf(call.input, ['resourceId', 'fileId', 'folderId']),
      title: nameOf(call.input),
      status: 'requested',
      at: Date.now(),
    }
    list.push(entry)
    if (list.length > LEDGER_CAPACITY) list.splice(0, list.length - LEDGER_CAPACITY)
    this.scopes.set(scope, list)
  }

  /** Attach the terminal outcome (from the tools/result listener). */
  recordOutcome(scope: string, callId: string, outcome: Outcome, result?: ToolExecutionResult): void {
    const list = this.scopes.get(scope)
    if (list === undefined) return
    for (let i = list.length - 1; i >= 0; i--) {
      const entry = list[i]!
      if (entry.callId !== callId || entry.status !== 'requested') continue
      entry.status = outcome.status
      if (outcome.detail !== undefined) entry.detail = outcome.detail
      this.absorbResult(entry, result)
      return
    }
  }

  /** Fold document ids and titles out of a successful result into the entry. */
  private absorbResult(entry: LedgerEntry, result?: ToolExecutionResult): void {
    if (result === undefined || result.isError) return
    const value = result.value
    if (entry.tool === 'document_read') {
      entry.resourceId = resultIdOf(value, ['id']) ?? entry.resourceId
      entry.title = this.resultTitle(value) ?? entry.title
    } else if (entry.tool === 'document_create') {
      entry.resourceId = resultIdOf(value, ['id']) ?? entry.resourceId
    } else if (EDIT_TOOLS.has(entry.tool) || entry.tool === 'resource_manage') {
      entry.resourceId = resultIdOf(value, ['resourceId']) ?? entry.resourceId
      entry.title = this.resultTitle(value) ?? entry.title
    }
  }

  private resultTitle(value: unknown): string | undefined {
    if (typeof value !== 'object' || value === null) return undefined
    const resource = (value as Record<string, unknown>)['resource']
    if (typeof resource === 'object' && resource !== null) {
      const title = (resource as Record<string, unknown>)['title']
      if (typeof title === 'string' && title !== '') return title
    }
    const title = (value as Record<string, unknown>)['title']
    return typeof title === 'string' && title !== '' ? title : undefined
  }

  entries(scope: string): readonly LedgerEntry[] {
    return this.scopes.get(scope) ?? []
  }
}
