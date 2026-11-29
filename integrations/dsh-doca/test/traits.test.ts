import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { classifyCall, classifiedDocaTools } from '../src/traits/classification.ts'

// The table must cover every tool recorded from real catalogs:
// the 0.2.45 snapshot (63 tools) and the live 0.2.46 catalog (72; nine new
// image tools). Unknown-to-the-table tools classify as `unknown` and
// therefore confirm by default — the contract test fails when a catalog
// grows a tool this table does not know.
describe('classification table', () => {
  const live = JSON.parse(readFileSync(new URL('./fixtures/live-catalog-0.2.46.json', import.meta.url), 'utf8'))

  it('knows exactly 72 Doca tools (0.2.45 snapshot + live 0.2.46 additions)', () => {
    expect(classifiedDocaTools()).toHaveLength(72)
  })

  it('classifies every recorded catalog tool away from unknown', () => {
    for (const tool of classifiedDocaTools()) {
      expect(classifyCall(tool, {}), tool).not.toBe('unknown')
    }
  })

  it('covers the live 0.2.46 catalog end to end', () => {
    expect(live.serverVersion).toBe('0.2.46')
    expect(live.toolIds).toHaveLength(72)
    for (const tool of live.toolIds) {
      expect(classifyCall(tool, {}), tool).not.toBe('unknown')
    }
  })

  it('treats unknown tools as unknown (they must confirm)', () => {
    expect(classifyCall('brand_new_tool', {})).toBe('unknown')
  })

  it('classifies the plugin transfer tools: both create something new', () => {
    expect(classifyCall('doca_put_files', {})).toBe('create')
    expect(classifyCall('doca_get_file', {})).toBe('create')
  })

  describe('action-driven tools', () => {
    it('image_batch: requests reads, everything else creates', () => {
      expect(classifyCall('image_batch', { action: 'requests' })).toBe('read')
      expect(classifyCall('image_batch', { action: 'generate' })).toBe('create')
      expect(classifyCall('image_batch', {})).toBe('create')
    })

    it('knowledge_book: create / command-run-release-resolve_task / rest reads', () => {
      expect(classifyCall('knowledge_book', { action: 'create' })).toBe('create')
      expect(classifyCall('knowledge_book', { action: 'command' })).toBe('modify')
      expect(classifyCall('knowledge_book', { action: 'run' })).toBe('modify')
      expect(classifyCall('knowledge_book', { action: 'release' })).toBe('modify')
      expect(classifyCall('knowledge_book', { action: 'resolve_task' })).toBe('modify')
      expect(classifyCall('knowledge_book', { action: 'list' })).toBe('read')
      expect(classifyCall('knowledge_book', {})).toBe('read')
    })

    it('file_manage: delete deletes, rename/move/copy move', () => {
      expect(classifyCall('file_manage', { action: 'delete' })).toBe('delete')
      expect(classifyCall('file_manage', { action: 'rename' })).toBe('move')
      expect(classifyCall('file_manage', { action: 'move' })).toBe('move')
      expect(classifyCall('file_manage', { action: 'copy' })).toBe('move')
    })

    it('file_folder_manage: create/move/delete per action', () => {
      expect(classifyCall('file_folder_manage', { action: 'create' })).toBe('create')
      expect(classifyCall('file_folder_manage', { action: 'delete' })).toBe('delete')
      expect(classifyCall('file_folder_manage', { action: 'rename' })).toBe('move')
      expect(classifyCall('file_folder_manage', { action: 'copy' })).toBe('move')
    })

    it('page_state: get reads, set modifies', () => {
      expect(classifyCall('page_state', { action: 'get' })).toBe('read')
      expect(classifyCall('page_state', { action: 'set' })).toBe('modify')
    })
  })

  describe('deliberately stricter-than-Doca rows', () => {
    it('secret_delete is a delete', () => {
      expect(classifyCall('secret_delete', {})).toBe('delete')
    })

    it('http_request is external', () => {
      expect(classifyCall('http_request', { url: 'https://example.com' })).toBe('external')
    })

    it('document_request_access is access', () => {
      expect(classifyCall('document_request_access', { resourceId: 'd1' })).toBe('access')
    })
  })

  describe('live 0.2.46 additions', () => {
    it('paid image generation and editing create', () => {
      for (const tool of ['image_generate', 'image_reference_generate', 'image_edit', 'image_edit_saved', 'image_edit_saved_local', 'image_recompose', 'image_export']) {
        expect(classifyCall(tool, {}), tool).toBe('create')
      }
    })

    it('the local preview is a read; mask composition publishes a new asset like recomposition', () => {
      expect(classifyCall('image_edit_saved_local_preview', {})).toBe('read')
      expect(classifyCall('image_mask_compose', {})).toBe('create')
      expect(classifyCall('image_recompose', {})).toBe('create')
    })

    it('the mask preparation steps only produce receipts and stay internal', () => {
      expect(classifyCall('image_mask_prepare', {})).toBe('internal')
      expect(classifyCall('image_mask_refine', {})).toBe('internal')
    })
  })
})
