import { describe, expect, it } from 'vitest'
import { SessionLedger, classifyOutcome, envelopePayload, LEDGER_CAPACITY, LEDGER_SCOPE_IDLE_MS } from '../src/ledger/ledger.ts'
import type { ToolExecutionResult } from '../src/dsh-types.ts'

function okResult(value: unknown = {}): ToolExecutionResult {
  return { isError: false, value }
}

function errorResult(name: string | undefined, code: string | undefined, message = 'boom'): ToolExecutionResult {
  return {
    isError: true,
    error: { message, ...(name === undefined && code === undefined ? {} : { info: { name: name ?? '', code: code ?? '' } }) },
  }
}

describe('classifyOutcome', () => {
  it('success when no error', () => {
    expect(classifyOutcome(okResult()).status).toBe('succeeded')
  })

  it('ApprovalError identity means denied', () => {
    for (const code of ['APPROVAL_REJECTED', 'APPROVAL_CANCELLED', 'APPROVAL_UNAVAILABLE']) {
      expect(classifyOutcome(errorResult('ApprovalError', code)).status, code).toBe('denied')
    }
  })

  it('AbortError identity means cancelled', () => {
    for (const code of ['ABORTED', 'ABORTED_BEFORE_DISPATCH']) {
      expect(classifyOutcome(errorResult('AbortError', code)).status, code).toBe('cancelled')
    }
  })

  it('anything else failed, keeping the reason', () => {
    const outcome = classifyOutcome(errorResult(undefined, undefined, 'document not found'))
    expect(outcome.status).toBe('failed')
    expect(outcome.detail).toBe('document not found')
  })
})

/** DSH's MCP bridge wraps every Doca payload as `{content, structuredContent: {result}}`. */
function envelopeResult(result: unknown): ToolExecutionResult {
  return { isError: false, value: { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: { result } } }
}

describe('envelopePayload', () => {
  it('unwraps the MCP envelope and passes plain values through', () => {
    expect(envelopePayload({ content: [], structuredContent: { result: { id: 'd1' } } })).toEqual({ id: 'd1' })
    expect(envelopePayload({ kind: 'text', path: 'a.md' })).toEqual({ kind: 'text', path: 'a.md' })
    expect(envelopePayload('text')).toEqual({})
  })
})

describe('SessionLedger', () => {
  it('absorbs ids and titles from the real MCP envelope by explicit path', () => {
    const ledger = new SessionLedger()
    ledger.recordIntent('s', { tool: 'document_read', input: { resourceId: 'd1' } }, 'c1')
    ledger.recordOutcome('s', 'c1', { status: 'succeeded' }, envelopeResult({ exists: true, resource: { id: 'd1', title: '年度计划' }, outline: { id: 'node-40', blocks: 2 } }))
    const read = ledger.entries('s')[0]!
    expect(read.title).toBe('年度计划')
    expect(read.resourceId).toBe('d1')

    ledger.recordIntent('s', { tool: 'document_create', input: { title: '草稿' } }, 'c2')
    ledger.recordOutcome('s', 'c2', { status: 'succeeded' }, envelopeResult({ id: 'new-1', title: '草稿', node: { id: 'not-the-document' } }))
    expect(ledger.entries('s')[1]!.resourceId).toBe('new-1')

    ledger.recordIntent('s', { tool: 'rich_text_edit', input: { resourceId: 'd9' } }, 'c3')
    ledger.recordOutcome('s', 'c3', { status: 'succeeded' }, envelopeResult({ resourceId: 'd9', title: '编辑后的标题' }))
    expect(ledger.entries('s')[2]!.title).toBe('编辑后的标题')
  })

  it('does not pick up an unrelated nested id', () => {
    const ledger = new SessionLedger()
    ledger.recordIntent('s', { tool: 'document_read', input: { resourceId: 'd1' } }, 'c1')
    ledger.recordOutcome('s', 'c1', { status: 'succeeded' }, envelopeResult({ resource: { title: 'Only a title' }, outline: { id: 'node-7' } }))
    const entry = ledger.entries('s')[0]!
    expect(entry.resourceId).toBe('d1')
    expect(entry.title).toBe('Only a title')
  })

  it('records downloads as file targets and absorbs the saved file name', () => {
    const ledger = new SessionLedger()
    ledger.recordIntent('s', { tool: 'doca_get_file', input: { fileId: 'f-1', path: 'notes.md' } }, 'c1')
    ledger.recordIntent('s', { tool: 'doca_put_files', input: { paths: ['a.txt'] } }, 'c2')
    expect(ledger.entries('s').map(entry => [entry.target, entry.class])).toEqual([['file', 'create'], ['file', 'create']])
    ledger.recordOutcome('s', 'c1', { status: 'succeeded' }, okResult({ kind: 'text', path: 'notes.md', name: 'notes.md', size: 3, sha256: 'ab' }))
    expect(ledger.entries('s')[0]!.title).toBe('notes.md')
    expect(ledger.entries('s')[0]!.resourceId).toBe('f-1')
  })

  it('records intent then lands the outcome', () => {
    const ledger = new SessionLedger()
    ledger.recordIntent('s1', { tool: 'document_read', input: { resourceId: 'd1' } }, 'c1')
    expect(ledger.entries('s1')).toHaveLength(1)
    expect(ledger.entries('s1')[0]!.status).toBe('requested')

    ledger.recordOutcome('s1', 'c1', { status: 'succeeded' }, okResult({ resource: { id: 'd1', title: '年度计划' } }))
    const entry = ledger.entries('s1')[0]!
    expect(entry.status).toBe('succeeded')
    expect(entry.resourceId).toBe('d1')
    expect(entry.title).toBe('年度计划')
    expect(entry.target).toBe('document')
  })

  it('internal calls are not recorded', () => {
    const ledger = new SessionLedger()
    ledger.recordIntent('s1', { tool: 'web_search', input: { query: 'x' } }, 'c1')
    expect(ledger.entries('s1')).toHaveLength(0)
  })

  it('scopes are isolated', () => {
    const ledger = new SessionLedger()
    ledger.recordIntent('a', { tool: 'document_read', input: {} }, 'c1')
    ledger.recordIntent('b', { tool: 'document_read', input: {} }, 'c2')
    expect(ledger.entries('a')).toHaveLength(1)
    expect(ledger.entries('b')).toHaveLength(1)
    ledger.recordOutcome('a', 'c1', { status: 'succeeded' })
    expect(ledger.entries('b')[0]!.status).toBe('requested')
  })

  it('drops the oldest beyond capacity', () => {
    const ledger = new SessionLedger()
    for (let i = 0; i < LEDGER_CAPACITY + 10; i++) {
      ledger.recordIntent('s', { tool: 'document_read', input: {} }, `c${i}`)
    }
    const entries = ledger.entries('s')
    expect(entries).toHaveLength(LEDGER_CAPACITY)
    expect(entries[0]!.callId).toBe('c10')
    expect(entries.at(-1)!.callId).toBe(`c${LEDGER_CAPACITY + 9}`)
  })

  it('denied calls keep the denial reason', () => {
    const ledger = new SessionLedger()
    ledger.recordIntent('s', { tool: 'file_manage', input: { action: 'delete', fileIds: ['f1'] } }, 'c1')
    ledger.recordOutcome('s', 'c1', classifyOutcome(errorResult('ApprovalError', 'APPROVAL_REJECTED', 'the user rejected tool "x"')))
    const entry = ledger.entries('s')[0]!
    expect(entry.status).toBe('denied')
    expect(entry.detail).toContain('rejected')
    expect(entry.target).toBe('file')
  })

  it('edit tools pick up the resourceId from the result', () => {
    const ledger = new SessionLedger()
    ledger.recordIntent('s', { tool: 'rich_text_edit', input: { edit: [] } }, 'c1')
    ledger.recordOutcome('s', 'c1', { status: 'succeeded' }, okResult({ resourceId: 'd9', title: '编辑后的标题' }))
    const entry = ledger.entries('s')[0]!
    expect(entry.resourceId).toBe('d9')
    expect(entry.title).toBe('编辑后的标题')
  })

  it('drops scopes that stayed idle for hours and keeps the per-scope cap', () => {
    let now = 1_000_000
    const ledger = new SessionLedger({ now: () => now })
    ledger.recordIntent('old', { tool: 'document_read', input: {} }, 'c1')
    for (let i = 0; i < LEDGER_CAPACITY + 5; i++) ledger.recordIntent('busy', { tool: 'document_read', input: {} }, `b${i}`)
    expect(ledger.entries('busy')).toHaveLength(LEDGER_CAPACITY)
    now += LEDGER_SCOPE_IDLE_MS - 1
    ledger.recordIntent('other', { tool: 'document_read', input: {} }, 'c2')
    expect(ledger.entries('old')).toHaveLength(1) // not idle long enough yet
    now += 2
    ledger.recordIntent('other', { tool: 'document_read', input: {} }, 'c3')
    expect(ledger.entries('old')).toEqual([])
    expect(ledger.entries('busy')).toEqual([]) // busy was not touched either
    expect(ledger.entries('other')).toHaveLength(2)
    // A touched scope survives: recording an outcome counts as activity.
    ledger.recordIntent('kept', { tool: 'document_read', input: {} }, 'k1')
    now += LEDGER_SCOPE_IDLE_MS / 2
    ledger.recordOutcome('kept', 'k1', { status: 'succeeded' })
    now += LEDGER_SCOPE_IDLE_MS / 2 + 1
    ledger.recordIntent('other', { tool: 'document_read', input: {} }, 'c4')
    expect(ledger.entries('kept')).toHaveLength(1)
  })

  it('folders classify as folders', () => {
    const ledger = new SessionLedger()
    ledger.recordIntent('s', { tool: 'file_folder_manage', input: { action: 'create', name: '归档' } }, 'c1')
    expect(ledger.entries('s')[0]!.target).toBe('folder')
    expect(ledger.entries('s')[0]!.class).toBe('create')
  })
})
