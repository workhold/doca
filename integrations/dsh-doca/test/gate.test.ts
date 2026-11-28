import { describe, expect, it } from 'vitest'
import { evaluate, describe as describeCard, type ConfirmationMode, type ConfirmationRequirement } from '../src/gate/gate.ts'
import type { OperationClass } from '../src/traits/classification.ts'

const MODES: ConfirmationMode[] = ['structural', 'write', 'none']

/** The decision table from design/LLD.md section 3.6, cell by cell. */
const EXPECTED: Record<OperationClass, Record<ConfirmationMode, ConfirmationRequirement | undefined>> = {
  read: { structural: undefined, write: undefined, none: undefined },
  internal: { structural: undefined, write: undefined, none: undefined },
  modify: { structural: undefined, write: 'modify', none: undefined },
  create: { structural: 'create', write: 'create', none: undefined },
  move: { structural: 'move', write: 'move', none: undefined },
  delete: { structural: 'delete', write: 'delete', none: undefined },
  access: { structural: 'access', write: 'access', none: 'access' },
  external: { structural: 'external', write: 'external', none: 'external' },
  unknown: { structural: 'unknown', write: 'unknown', none: 'unknown' },
}

describe('confirmation decision table', () => {
  for (const cls of Object.keys(EXPECTED) as OperationClass[]) {
    for (const mode of MODES) {
      it(`${cls} × ${mode} → ${EXPECTED[cls][mode] ?? 'pass'}`, () => {
        expect(evaluate(cls, mode)).toBe(EXPECTED[cls][mode])
      })
    }
  }
})

describe('card copy', () => {
  it('delete: counts files in both languages', () => {
    const d = describeCard('delete', { tool: 'file_manage', input: { action: 'delete', fileIds: ['a', 'b', 'c'] } })
    expect(d.displayReason.zh).toBe('Doca 要删除3 个文件')
    expect(d.displayReason.en).toBe('Doca wants to delete 3 files')
    expect(d.reason).toBe(d.displayReason.en)
  })

  it('create: uses the document title', () => {
    const d = describeCard('create', { tool: 'document_create', input: { title: '2026 预算' } })
    expect(d.displayReason.zh).toBe('Doca 要新建「2026 预算」')
    expect(d.displayReason.en).toBe('Doca wants to create “2026 预算”')
  })

  it('access: quotes the requested title', () => {
    const d = describeCard('access', { tool: 'document_request_access', input: { title: 'Secret plan' } })
    expect(d.displayReason.zh).toBe('Doca 要申请「Secret plan」的阅读权限')
    expect(d.displayReason.en).toBe('Doca wants to request access to “Secret plan”')
  })

  it('external: shows method and host', () => {
    const d = describeCard('external', { tool: 'http_request', input: { method: 'post', url: 'https://api.example.com/v1/x' } })
    expect(d.displayReason.zh).toBe('DSH 要通过 Doca 请求一个外部接口：POST api.example.com')
    expect(d.displayReason.en).toBe('DSH wants to call an external API through Doca: POST api.example.com')
  })

  it('unknown: names the tool', () => {
    const d = describeCard('unknown', { tool: 'mystery_tool', input: {} })
    expect(d.displayReason.zh).toContain('mystery_tool')
    expect(d.displayReason.en).toContain('mystery_tool')
  })

  it('modify: appears only under mode write', () => {
    const d = describeCard('modify', { tool: 'spreadsheet_edit', input: {} })
    expect(d.displayReason.zh).toBe('Doca 要修改spreadsheet_edit')
    expect(d.displayReason.en).toBe('Doca wants to modify spreadsheet_edit')
  })
})
