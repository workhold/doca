import { describe, expect, it } from 'vitest'
import { Reading } from '../src/reading/reading.js'
import { ContextPool } from '../src/contexts/contexts.js'
import { MemoryDocaWire } from '../src/wire/memory-adapter.js'
import { ok } from '../src/wire/result.js'
import type { WireCall } from '../src/wire/types.js'

const RESOURCE = {
  id: 'd-1',
  kind: 'document',
  format: 'rich_text',
  title: '年度计划',
  owner_id: 'u',
  library_id: null,
  parent_id: null,
  access_mode: 'write',
  visibility: 'personal',
  version: 3,
  deleted_at: null,
  delete_batch: null,
}

function docaWireScript(pagesByOffset: Record<number, Record<string, unknown>>, outline: Record<string, unknown> = { blockCount: 0 }) {
  const wire = new MemoryDocaWire({
    onCall: (call: WireCall) => {
      if (call.tool === 'doca_tools') return ok({ contextId: 'ctx-1' })
      if (call.tool === 'document_read') {
        const input = call.input
        if (input['view'] === 'outline') return ok({ resource: RESOURCE, outline })
        const offset = typeof input['offset'] === 'number' ? input['offset'] : 0
        const page = pagesByOffset[offset] ?? { content: '', nextOffset: null }
        return ok(page)
      }
      if (call.tool === 'knowledge_search') {
        return ok({
          intent: { focus: 'docs' },
          items: [
            { id: 'd-1', title: '年度计划', format: 'rich_text', url: '#/r/d-1', snippet: '明年的计划', seq: 0 },
            { id: 'd-2', title: '散件', format: 'markdown', url: '#/r/d-2', snippet: '笔记', seq: 1 },
          ],
          engine: 'database',
          mode: call.input['mode'] === 'ai' ? 'ai' : 'keyword',
          notice: '未启用 AI 搜索，已使用关键词搜索',
        })
      }
      if (call.tool === 'canvas_view') {
        return ok({ image: { mimeType: 'image/png', data: 'aGk=' }, version: 1 })
      }
      return ok({})
    },
  })
  return wire
}

function readingWith(wire: MemoryDocaWire, opts?: { maxChars?: number }): Reading {
  return new Reading(wire, new ContextPool(wire, { now: () => 1_000_000 }), opts)
}

describe('Reading.document', () => {
  it('stitches all content pages and maps resource metadata', async () => {
    const wire = docaWireScript({
      0: { content: '第一页', nextOffset: 3 },
      3: { content: '第二页', nextOffset: null },
    })
    const result = await readingWith(wire).document('s1', 'd-1')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.content).toBe('第一页第二页')
      expect(result.value.characterCount).toBe(6)
      expect(result.value.truncated).toBe(false)
      expect(result.value.resourceId).toBe('d-1')
      expect(result.value.title).toBe('年度计划')
      expect(result.value.format).toBe('rich_text')
      expect(result.value.visibility).toBe('personal')
      expect(result.value.version).toBe(3)
      expect(result.value.outline.raw).toEqual({ blockCount: 0 })
    }
    const contentCalls = wire.calls.filter((call) => call.tool === 'document_read' && call.input['view'] === 'content')
    expect(contentCalls).toHaveLength(2)
    expect(contentCalls.every((call) => typeof call.requestId === 'string')).toBe(true)
  })

  it('marks truncated when content exceeds the cap', async () => {
    const wire = docaWireScript({
      0: { content: 'aaaaaaaaaa', nextOffset: 10 },
      10: { content: 'bbbbbbbbbb', nextOffset: null },
    })
    const result = await readingWith(wire, { maxChars: 12 }).document('s1', 'd-1')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.content).toBe('aaaaaaaaaa')
      expect(result.value.truncated).toBe(true)
    }
  })

  it('surfaces a single-page document with null nextOffset', async () => {
    const wire = docaWireScript({ 0: { content: '全文', nextOffset: null } })
    const result = await readingWith(wire).document('s1', 'd-1')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value.content).toBe('全文')
  })
})

describe('Reading.search', () => {
  it('maps items and reports keyword fallback with notice', async () => {
    const wire = docaWireScript([])
    const result = await readingWith(wire).search('s1', '计划')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.engine).toBe('keyword')
      expect(result.value.notice).toBe('未启用 AI 搜索，已使用关键词搜索')
      expect(result.value.hits).toHaveLength(2)
      expect(result.value.hits[0]).toEqual({ resourceId: 'd-1', title: '年度计划', format: 'rich_text', snippet: '明年的计划' })
    }
    const call = wire.calls.find((c) => c.tool === 'knowledge_search')
    expect(call?.input).toEqual({ query: '计划', mode: 'auto', offset: 0 })
  })
})

describe('Reading.canvasImage', () => {
  it('extracts the image block', async () => {
    const wire = docaWireScript([])
    const result = await readingWith(wire).canvasImage('s1', 'd-1')
    expect(result).toEqual({ ok: true, value: { mimeType: 'image/png', base64: 'aGk=' } })
  })

  it('reports a protocol error when no image comes back', async () => {
    const wire = new MemoryDocaWire({
      onCall: (call: WireCall) => (call.tool === 'doca_tools' ? ok({ contextId: 'c' }) : ok({ text: 'no image' })),
    })
    const result = await readingWith(wire).canvasImage('s1', 'd-1')
    expect(result).toEqual({ ok: false, error: { kind: 'protocol', message: 'canvas_view returned no image block' } })
  })
})
