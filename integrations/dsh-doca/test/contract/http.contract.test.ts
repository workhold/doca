import { describe, expect, it } from 'vitest'
import { HttpDocaWire } from '../../src/wire/http-adapter.js'
import { ContextPool } from '../../src/contexts/contexts.js'
import { Reading } from '../../src/reading/reading.js'
import { putFiles, getFile } from '../../src/transfer/transfer.js'
import { newRequestId } from '../../src/contexts/contexts.js'
import type { LocalFsPort } from '../../src/transfer/transfer.js'

/**
 * Contract tests against a real Doca over HTTP. Skipped unless both environment
 * variables are set:
 *   DOCA_CONTRACT_URL    e.g. https://doca.example.com
 *   DOCA_CONTRACT_TOKEN  doca_mcp_v1_…  (a personal service, all grants)
 *
 * The suite writes one small text file into the account and deletes it
 * again; everything else is read-only.
 */
const url = process.env['DOCA_CONTRACT_URL']
const token = process.env['DOCA_CONTRACT_TOKEN']
const suite = url !== undefined && token !== undefined ? describe : describe.skip

const PAYLOAD = 'dsh-doca contract round trip'

function wire(): HttpDocaWire {
  return new HttpDocaWire({ serverUrl: url!, token: token! })
}

function memoryFs(): LocalFsPort & { written: Map<string, string> } {
  const written = new Map<string, string>()
  return {
    written,
    async resolve(path: string) {
      const normalized = path.replace(/^\/+/, '')
      if (normalized.includes('..') || normalized === '') throw new Error('outside workspace')
      return { path: normalized }
    },
    async stat(target) {
      return target.path === 'contract-probe.txt' ? { size: PAYLOAD.length } : undefined
    },
    async readBytes(target) {
      if (target.path !== 'contract-probe.txt') throw new Error('missing')
      return new TextEncoder().encode(PAYLOAD)
    },
    async writeText(target, content) {
      written.set(target.path, content)
    },
  }
}

suite('HTTP adapter contract (real Doca)', () => {
  it('initializes and reports the server version', async () => {
    const w = wire()
    const init = await w.initialize()
    expect(init.ok).toBe(true)
    if (init.ok) expect(init.value.serverVersion).toMatch(/^\d+\.\d+\.\d+/)
    w.close()
  })

  it('lists the meta tools including doca_tools and doca_call', async () => {
    const w = wire()
    const tools = await w.listTools()
    expect(tools.ok).toBe(true)
    if (tools.ok) {
      expect(tools.value).toContain('doca_tools')
      expect(tools.value).toContain('doca_call')
    }
    w.close()
  })

  it('rejects an invalid token', async () => {
    const w = new HttpDocaWire({ serverUrl: url!, token: 'doca_mcp_v1_' + '0'.repeat(64) })
    const tools = await w.listTools()
    expect(tools.ok).toBe(false)
    // Doca answers a bad token with 401 and `{message}`; the SDK error carries that status.
    if (!tools.ok) expect(tools.error.kind).toBe('unauthorized')
    w.close()
  })

  it('searches through a real context', async () => {
    const w = wire()
    const pool = new ContextPool(w)
    const page = await new Reading(w, pool).search('contract', '测试')
    expect(page.ok).toBe(true)
    if (page.ok) expect(['keyword', 'ai']).toContain(page.value.engine)
    await pool.dispose()
    w.close()
  })

  it('round-trips one text file, then deletes it', { timeout: 60_000 }, async () => {
    const w = wire()
    const pool = new ContextPool(w)
    const fs = memoryFs()
    const deps = { wire: w, pool, fs, scope: 'contract' }
    const put = await putFiles(deps, { paths: ['contract-probe.txt'] })
    expect(put.failed).toEqual([])
    expect(put.saved).toHaveLength(1)
    const fileId = put.saved[0]!.fileId

    const get = await getFile(deps, { fileId, path: 'contract-probe-returned.txt' })
    expect(get.kind).toBe('text')
    if (get.kind === 'text') expect(get.sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(fs.written.get('contract-probe-returned.txt')).toBe(PAYLOAD)

    // cleanup: delete the uploaded file through the same pool
    const del = await pool.run('contract:cleanup', async (contextId) =>
      await w.call({ tool: 'file_manage', input: { action: 'delete', fileIds: [fileId] }, contextId, requestId: newRequestId() }),
    undefined, { retryOnUnavailable: false })
    expect(del.ok).toBe(true)

    await pool.dispose()
    w.close()
  })
})
