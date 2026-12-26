import { describe, expect, it } from 'vitest'
import { evaluate, evaluateCall, describe as describeCard, type ConfirmationMode, type ConfirmationRequirement } from '../src/gate/gate.js'
import type { OperationClass } from '../src/traits/classification.js'

const MODES: ConfirmationMode[] = ['structural', 'write', 'none']

/** The gate's decision table, cell by cell. */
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
  it.each([
    ['resource_list', 'read'],
    ['library_children', 'read'],
    ['comment_list', 'read'],
    ['comment_thread', 'read'],
    ['notification_list', 'read'],
    ['comment_create', 'create'],
    ['comment_reply', 'create'],
    ['comment_resolve', 'modify'],
    ['comment_reopen', 'modify'],
    ['notification_mark_read', 'modify'],
    ['comment_future', 'unknown'],
  ] as const)('applies the %s policy in every confirmation mode', (tool, cls) => {
    for (const mode of MODES) {
      expect(evaluateCall({ tool, input: {} }, mode), mode).toBe(EXPECTED[cls][mode])
    }
  })

  for (const cls of Object.keys(EXPECTED) as OperationClass[]) {
    for (const mode of MODES) {
      it(`${cls} × ${mode} → ${EXPECTED[cls][mode] ?? 'pass'}`, () => {
        expect(evaluate(cls, mode)).toBe(EXPECTED[cls][mode])
      })
    }
  }
})

describe('card copy', () => {
  it.each([
    ['comment_create', 'create', 'comment', '评论', 'resourceId'],
    ['comment_reply', 'create', 'reply', '回复', 'rootId'],
    ['comment_resolve', 'modify', 'resolve', '解决', 'rootId'],
    ['comment_reopen', 'modify', 'reopen', '重新打开', 'rootId'],
    ['notification_mark_read', 'modify', 'read', '已读', 'notificationId'],
  ] as const)('identifies %s without copying private text to the approval card', (tool, requirement, en, zh, key) => {
    const id = '76b24629-7ed2-499d-9169-f48e7cb3b5ac'
    const card = describeCard(requirement, { tool, input: { [key]: id, text: 'private comment', threadStamp: 'private stamp' } })
    expect(card.reason).toBe(card.displayReason.en)
    expect(card.displayReason.en).toContain(en)
    expect(card.displayReason.zh).toContain(zh)
    for (const line of Object.values(card.displayReason)) {
      expect(line).toContain(id)
      expect(line).not.toContain('private')
    }
    if (requirement === 'create') {
      expect(card.displayReason.en).toContain('notify')
      expect(card.displayReason.zh).toContain('通知')
    }
  })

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

  it('upload: names the local files that will leave the machine', () => {
    const d = describeCard('create', { tool: 'doca_put_files', input: { paths: ['a.txt', 'b.txt'] } })
    expect(d.displayReason.en).toBe('Doca wants to upload 2 local files to Doca: a.txt, b.txt')
    expect(d.displayReason.zh).toBe('Doca 要把 2 个本地文件上传到 Doca：a.txt、b.txt')
    expect(d.reason).toBe(d.displayReason.en)
    const one = describeCard('create', { tool: 'doca_put_files', input: { paths: ['only.txt'] } })
    expect(one.displayReason.en).toBe('Doca wants to upload 1 local file to Doca: only.txt')
  })

  it('upload: elides the list after three paths and shortens long ones', () => {
    const paths = ['one.txt', 'two.txt', 'three.txt', 'four.txt', 'five.txt']
    const d = describeCard('create', { tool: 'doca_put_files', input: { paths } })
    expect(d.displayReason.en).toBe('Doca wants to upload 5 local files to Doca: one.txt, two.txt, three.txt, … (+2 more)')
    expect(d.displayReason.zh).toBe('Doca 要把 5 个本地文件上传到 Doca：one.txt、two.txt、three.txt……（还有 2 个）')
    const long = describeCard('create', { tool: 'doca_put_files', input: { paths: ['x'.repeat(120)] } })
    expect(long.reason.length).toBeLessThan(200)
    expect(long.reason).toContain('x'.repeat(79) + '…')
    const none = describeCard('create', { tool: 'doca_put_files', input: { paths: 'not-an-array' } })
    expect(none.displayReason.en).toBe('Doca wants to upload local files to Doca')
  })

  it('download: names the destination inside the workspace', () => {
    const withPath = describeCard('create', { tool: 'doca_get_file', input: { fileId: 'f1', path: 'notes/plan.md' } })
    expect(withPath.displayReason.en).toBe('Doca wants to save a file from Doca into the workspace: notes/plan.md')
    expect(withPath.displayReason.zh).toBe('Doca 要把一个 Doca 文件保存到工作区：notes/plan.md')
    const byDefault = describeCard('create', { tool: 'doca_get_file', input: { fileId: 'f1' } })
    expect(byDefault.displayReason.en).toBe('Doca wants to save a file from Doca into the workspace')
    expect(byDefault.displayReason.zh).toBe('Doca 要把一个 Doca 文件保存到工作区')
  })

  it('asks before a download in the structural mode because it creates a local file', () => {
    expect(evaluateCall({ tool: 'doca_get_file', input: {} }, 'structural')).toBe('create')
    expect(evaluateCall({ tool: 'doca_get_file', input: {} }, 'write')).toBe('create')
    expect(evaluateCall({ tool: 'doca_get_file', input: {} }, 'none')).toBeUndefined()
  })

  it('copy: uses the copy verb rather than rename or move', () => {
    const d = describeCard('move', { tool: 'file_manage', input: { action: 'copy', fileIds: ['a', 'b'] } })
    expect(d.displayReason.en).toBe('Doca wants to copy 2 files')
    expect(d.displayReason.zh).toBe('Doca 要复制2 个文件')
    const rename = describeCard('move', { tool: 'file_manage', input: { action: 'rename', fileIds: ['a'] } })
    expect(rename.displayReason.en).toBe('Doca wants to rename or move 1 file')
  })

  it('modify: appears only under mode write', () => {
    const d = describeCard('modify', { tool: 'spreadsheet_edit', input: {} })
    expect(d.displayReason.zh).toBe('Doca 要修改spreadsheet_edit')
    expect(d.displayReason.en).toBe('Doca wants to modify spreadsheet_edit')
  })
})
