import { describe, expect, it } from 'vitest'
import { putFiles, getFile, DocaToolError, MAX_FILE_BYTES, CHUNK_BYTES } from '../src/transfer/transfer.js'
import type { LocalFsPort, LocalFileTarget } from '../src/transfer/transfer.js'
import { ContextPool } from '../src/contexts/contexts.js'
import { MemoryDocaWire } from '../src/wire/memory-adapter.ts'
import { ok } from '../src/wire/result.js'
import { createHash } from 'node:crypto'
import type { WireCall } from '../src/wire/types.js'

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** In-memory workspace: paths are rooted, anything escaping root is rejected. */
function fakeFs(files: Map<string, Uint8Array>): LocalFsPort & { written: Map<string, string> } {
  const written = new Map<string, string>()
  return {
    written,
    async resolve(path: string): Promise<LocalFileTarget> {
      const normalized = path.replace(/^\/+/, '')
      if (normalized.includes('..') || normalized === '') throw new Error('outside workspace')
      return { path: normalized }
    },
    async stat(target) {
      const bytes = files.get(target.path)
      return bytes === undefined ? undefined : { size: bytes.byteLength }
    },
    async readBytes(target) {
      const bytes = files.get(target.path)
      if (bytes === undefined) throw new Error('missing')
      return bytes
    },
    async writeText(target, content) {
      written.set(target.path, content)
    },
  }
}

function transferWire(opts: {
  failChunkAtOffset?: number
  fileBytes?: Uint8Array
  wrongSha?: boolean
  versionFlip?: boolean
} = {}) {
  const aborted: string[] = []
  const beginIds: string[] = []
  let firstUploadId: string | undefined
  let nextUpload = 0
  let nextContext = 0
  const wire = new MemoryDocaWire({
    onCall: (call: WireCall) => {
      if (call.tool === 'doca_tools') return ok({ contextId: `ctx-${++nextContext}` })
      if (call.tool === 'doca_context_close') return ok({})
      if (call.tool === 'file_upload_begin') {
        const id = `up-${++nextUpload}`
        beginIds.push(id)
        firstUploadId ??= id
        return ok({ uploadId: id, offset: 0, maxChunkBytes: CHUNK_BYTES })
      }
      if (call.tool === 'file_upload_chunk') {
        if (opts.failChunkAtOffset === call.input['offset'] && call.input['uploadId'] === firstUploadId) {
          return { ok: false, error: { kind: 'rejected', message: 'storage unavailable' } }
        }
        // Doca returns the accumulated received-bytes offset.
        const received = call.input['offset'] as number
        const chunkBytes = Buffer.from(String(call.input['base64']), 'base64').byteLength
        return ok({ uploadId: call.input['uploadId'], offset: received + chunkBytes })
      }
      if (call.tool === 'file_upload_abort') {
        aborted.push(String(call.input['uploadId']))
        return ok({ aborted: true })
      }
      if (call.tool === 'file_upload_complete') {
        return ok({ id: 'file-1', name: call.input['name'] ?? 'saved' })
      }
      if (call.tool === 'file_content') {
        const bytes = opts.fileBytes ?? new TextEncoder().encode('hello workspace')
        const offset = (call.input['offset'] as number) ?? 0
        const limit = (call.input['limit'] as number) ?? CHUNK_BYTES
        const slice = bytes.subarray(offset, offset + limit)
        const version = opts.versionFlip && offset > 0 ? 2 : 1
        return ok({
          fileId: call.input['fileId'],
          name: 'notes.md',
          mime: 'text/markdown',
          size: bytes.byteLength,
          version,
          sha256: opts.wrongSha === true ? 'deadbeef'.repeat(8) : sha256(bytes),
          offset,
          base64: Buffer.from(slice).toString('base64'),
          nextOffset: offset + slice.byteLength < bytes.byteLength ? offset + slice.byteLength : null,
        })
      }
      return ok({})
    },
  })
  return { wire, aborted, beginIds }
}

function depsFor(wire: MemoryDocaWire, fs: LocalFsPort) {
  return { wire, pool: new ContextPool(wire, { now: () => 1_000_000 }), fs }
}

describe('doca_put_files', () => {
  it('uploads one small file end to end', async () => {
    const bytes = new TextEncoder().encode('# hello')
    const files = new Map([['notes/hello.md', bytes]])
    const { wire, beginIds, aborted } = transferWire()
    const result = await putFiles(depsFor(wire, fakeFs(files)), { paths: ['notes/hello.md'] })
    expect(result.failed).toEqual([])
    expect(result.saved).toEqual([{ fileId: 'file-1', name: 'hello.md', size: bytes.byteLength }])
    expect(beginIds).toHaveLength(1)
    expect(aborted).toEqual([])
    const complete = wire.calls.find((call) => call.tool === 'file_upload_complete')
    expect(complete?.input).toEqual({ uploadId: beginIds[0], folderId: null, name: 'hello.md' })
    const begin = wire.calls.find((call) => call.tool === 'file_upload_begin')
    expect(begin?.input['sha256']).toBe(sha256(bytes))
    expect(begin?.input['mime']).toBe('text/markdown')
  })

  it('chunks large files at 128 KiB boundaries', async () => {
    const bytes = new Uint8Array(CHUNK_BYTES + 5).fill(7)
    const files = new Map([['big.bin', bytes]])
    const { wire } = transferWire()
    const result = await putFiles(depsFor(wire, fakeFs(files)), { paths: ['big.bin'] })
    expect(result.saved).toHaveLength(1)
    const chunks = wire.calls.filter((call) => call.tool === 'file_upload_chunk')
    expect(chunks).toHaveLength(2)
    expect(chunks[0]?.input['offset']).toBe(0)
    expect(chunks[1]?.input['offset']).toBe(CHUNK_BYTES)
  })

  it('rejects oversized files before starting an upload', async () => {
    const files = new Map([['huge.bin', new Uint8Array(MAX_FILE_BYTES + 1)]])
    const { wire, beginIds } = transferWire()
    const result = await putFiles(depsFor(wire, fakeFs(files)), { paths: ['huge.bin'] })
    expect(result.saved).toEqual([])
    expect(result.failed[0]?.reason).toContain('20 MiB')
    expect(beginIds).toEqual([])
    expect(wire.calls.some((call) => call.tool === 'file_upload_begin')).toBe(false)
  })

  it('aborts the Doca upload when a chunk fails and reports the file', async () => {
    const files = new Map([['f.txt', new TextEncoder().encode('x'.repeat(1000))]])
    const { wire, aborted } = transferWire({ failChunkAtOffset: 0 })
    const result = await putFiles(depsFor(wire, fakeFs(files)), { paths: ['f.txt'] })
    expect(result.saved).toEqual([])
    expect(result.failed).toHaveLength(1)
    expect(result.failed[0]?.reason).toContain('storage unavailable')
    expect(aborted).toHaveLength(1)
    expect(wire.calls.some((call) => call.tool === 'file_upload_complete')).toBe(false)
  })

  it('keeps other files when one fails', async () => {
    const files = new Map([
      ['bad.txt', new TextEncoder().encode('x')],
      ['good.txt', new TextEncoder().encode('y')],
    ])
    const { wire } = transferWire({ failChunkAtOffset: 0 })
    // fail the FIRST chunk only: the first file fails, the second succeeds
    const result = await putFiles(depsFor(wire, fakeFs(files)), { paths: ['bad.txt', 'good.txt'] })
    expect(result.failed.map((f) => f.path)).toEqual(['bad.txt'])
    expect(result.saved.map((s) => s.name)).toEqual(['good.txt'])
  })

  it('reports missing and outside-workspace paths without uploading', async () => {
    const files = new Map<string, Uint8Array>()
    const { wire, beginIds } = transferWire()
    const deps = depsFor(wire, fakeFs(files))
    const missing = await putFiles(deps, { paths: ['not-there.txt'] })
    expect(missing.failed[0]?.reason).toContain('not found')
    const outside = await putFiles(deps, { paths: ['../escape.txt'] })
    expect(outside.failed[0]?.reason).toContain('outside the session workspace')
    expect(beginIds).toEqual([])
  })

  it('aborts the upload on cancellation', async () => {
    const files = new Map([['f.txt', new TextEncoder().encode('x'.repeat(10))]])
    const { wire, aborted } = transferWire()
    const controller = new AbortController()
    controller.abort()
    // Per-file independence: a cancelled file lands in `failed`, nothing saves.
    const result = await putFiles(depsFor(wire, fakeFs(files)), { paths: ['f.txt'] }, controller.signal)
    expect(result.saved).toEqual([])
    expect(result.failed).toHaveLength(1)
    expect(result.failed[0]?.reason).toBe('cancelled')
    expect(aborted).toHaveLength(1)
    expect(wire.calls.some((call) => call.tool === 'file_upload_complete')).toBe(false)
  })
})

describe('doca_get_file', () => {
  it('saves a text file into the workspace with verified checksum', async () => {
    const remote = new TextEncoder().encode('# 笔记\n\n正文')
    const { wire } = transferWire({ fileBytes: remote })
    const fs = fakeFs(new Map())
    const result = await getFile(depsFor(wire, fs), { fileId: 'f-1' })
    expect(result).toEqual({
      kind: 'text',
      path: 'notes.md',
      name: 'notes.md',
      size: remote.byteLength,
      sha256: sha256(remote),
    })
    expect(fs.written.get('notes.md')).toBe('# 笔记\n\n正文')
  })

  it('reports binary files without writing anything', async () => {
    const remote = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xff, 0xfe, 0x00]) // invalid UTF-8
    const { wire } = transferWire({ fileBytes: remote })
    const fs = fakeFs(new Map())
    const result = await getFile(depsFor(wire, fs), { fileId: 'f-1' })
    expect(result.kind).toBe('binary')
    if (result.kind === 'binary') {
      expect(result.fileId).toBe('f-1')
      expect(result.name).toBe('notes.md')
      expect(result.message).toContain('binary')
    }
    expect(fs.written.size).toBe(0)
  })

  it('pages large files and pins the version across chunks', async () => {
    const remote = new Uint8Array(200_000).fill(9)
    const { wire } = transferWire({ fileBytes: remote })
    const fs = fakeFs(new Map())
    const result = await getFile(depsFor(wire, fs), { fileId: 'f-1', path: 'copy/notes.md' })
    expect(result.kind).toBe('text')
    const calls = wire.calls.filter((call) => call.tool === 'file_content')
    expect(calls).toHaveLength(2)
    expect(calls[0]?.input['version']).toBeUndefined()
    expect(calls[1]?.input['version']).toBe(1)
    expect(fs.written.get('copy/notes.md')).toHaveLength(200_000) // byte-identical fill char
  })

  it('fails when the file changes mid-download', async () => {
    const { wire } = transferWire({ fileBytes: new Uint8Array(200_000).fill(1), versionFlip: true })
    const fs = fakeFs(new Map())
    await expect(getFile(depsFor(wire, fs), { fileId: 'f-1' })).rejects.toMatchObject({
      code: 'DOCA_REMOTE_REJECTED',
      message: expect.stringContaining('changed during download'),
    })
    expect(fs.written.size).toBe(0)
  })

  it('fails without writing when the checksum mismatches', async () => {
    const { wire } = transferWire({ fileBytes: new TextEncoder().encode('tampered?'), wrongSha: true })
    const fs = fakeFs(new Map())
    await expect(getFile(depsFor(wire, fs), { fileId: 'f-1' })).rejects.toMatchObject({
      code: 'DOCA_REMOTE_REJECTED',
    })
    expect(fs.written.size).toBe(0)
  })
})
