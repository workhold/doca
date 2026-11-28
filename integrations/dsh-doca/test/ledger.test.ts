import { describe, expect, it } from 'vitest'
import { SessionLedger, classifyOutcome, LEDGER_CAPACITY } from '../src/ledger/ledger.ts'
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

describe('SessionLedger', () => {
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

  it('folders classify as folders', () => {
    const ledger = new SessionLedger()
    ledger.recordIntent('s', { tool: 'file_folder_manage', input: { action: 'create', name: '归档' } }, 'c1')
    expect(ledger.entries('s')[0]!.target).toBe('folder')
    expect(ledger.entries('s')[0]!.class).toBe('create')
  })
})
