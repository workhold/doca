import { describe, expect, it, vi } from 'vitest'
import { putFiles, getFile, DocaToolError, DocaCancelledError, MAX_FILE_BYTES, CHUNK_BYTES, transferScopeOf, SHARED_TRANSFER_SCOPE, defaultDownloadPath, TRANSFER_ERROR_CODES, type LocalFileTarget, type LocalFsPort, type TransferDeps, type TransferErrorCode } from '../src/transfer/transfer.js'
import { transferToolDefinitions } from '../src/transfer/tools.js'
import { ContextPool } from '../src/contexts/contexts.js'
import { MemoryDocaWire } from '../src/wire/memory-adapter.ts'
import { ok } from '../src/wire/result.js'
import { createHash } from 'node:crypto'
import type { DocaWireError, WireCall } from '../src/wire/types.js'
import type { ToolRunContext } from '../src/dsh-types.js'
import { dshFsPort } from '../src/transfer/fs-adapter.js'
import { fakeDshFs, FAKE_HOME } from './fixtures/fake-dsh-fs.js'

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

const SCOPE = 'session:s1'

/** In-memory workspace port for the transfer logic itself (containment is the adapter's job). */
function fakeFs(files: Map<string, Uint8Array>): LocalFsPort & { written: Map<string, string> } {
  const written = new Map<string, string>()
  return {
    written,
    async resolve(path: string): Promise<{ path: string }> {
      if (path.startsWith('/') || path.startsWith('~')) throw new DocaToolError(TRANSFER_ERROR_CODES.pathOutsideWorkspace, `path must be relative to the session workspace: ${path}`)
      return { path }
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
  wrongChunkSha?: boolean
  versionFlip?: boolean
  size?: number
  stuckNextOffset?: boolean
  /** The file name Doca reports on the first page; defaults to a plain name. */
  fileName?: string
  beginError?: { kind: 'network' | 'unauthorized' | 'aborted'; message?: string }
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
        if (opts.beginError !== undefined) {
          const { kind, message } = opts.beginError
          const error: DocaWireError = kind === 'aborted'
            ? { kind: 'aborted' }
            : kind === 'network'
              ? { kind: 'network', cause: new Error('fetch failed') }
              : { kind: 'unauthorized', message: message ?? '' }
          return { ok: false, error }
        }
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
          name: opts.fileName ?? 'notes.md',
          mime: 'text/markdown',
          size: opts.size ?? bytes.byteLength,
          version,
          sha256: opts.wrongSha === true ? 'deadbeef'.repeat(8) : sha256(bytes),
          offset,
          base64: Buffer.from(slice).toString('base64'),
          chunkSha256: opts.wrongChunkSha === true ? 'ab'.repeat(32) : sha256(slice),
          nextOffset: offset + slice.byteLength < bytes.byteLength
            ? (opts.stuckNextOffset === true ? offset : offset + slice.byteLength)
            : null,
        })
      }
      return ok({})
    },
  })
  return { wire, aborted, beginIds }
}

function depsFor(wire: MemoryDocaWire, fs: LocalFsPort, extra: Partial<TransferDeps> = {}): TransferDeps {
  return { wire, pool: new ContextPool(wire, { now: () => 1_000_000 }), fs, scope: SCOPE, ...extra }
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

  it('runs the upload on the session scope', async () => {
    const files = new Map([['notes/hello.md', new TextEncoder().encode('# hello')]])
    const { wire } = transferWire()
    const pool = new ContextPool(wire, { now: () => 1_000_000 })
    const run = vi.spyOn(pool, 'run')
    await putFiles({ wire, pool, fs: fakeFs(files), scope: SCOPE }, { paths: ['notes/hello.md'] })
    expect(run).toHaveBeenCalledWith(SCOPE, expect.any(Function), undefined, { retryOnUnavailable: false })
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
    expect(result.failed[0]?.code).toBe('DOCA_FILE_TOO_LARGE')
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
    expect(result.failed[0]?.code).toBe('DOCA_REMOTE_REJECTED')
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

  it('reports a missing path without uploading', async () => {
    const files = new Map<string, Uint8Array>()
    const { wire, beginIds } = transferWire()
    const missing = await putFiles(depsFor(wire, fakeFs(files)), { paths: ['not-there.txt'] })
    expect(missing.failed[0]?.reason).toContain('not found')
    expect(missing.failed[0]?.code).toBe('DOCA_LOCAL_FILE_MISSING')
    expect(beginIds).toEqual([])
  })

  it('maps a transport failure and an unreachable Doca to their transfer codes', async () => {
    const files = new Map([['f.txt', new TextEncoder().encode('x')]])
    const network = transferWire({ beginError: { kind: 'network' } })
    const unreachable = await putFiles(depsFor(network.wire, fakeFs(files)), { paths: ['f.txt'] })
    expect(unreachable.failed[0]?.code).toBe('DOCA_UNREACHABLE')
    const denied = transferWire({ beginError: { kind: 'unauthorized', message: 'Invalid MCP token' } })
    const rejected = await putFiles(depsFor(denied.wire, fakeFs(files)), { paths: ['f.txt'] })
    expect(rejected.failed[0]?.code).toBe('DOCA_REMOTE_REJECTED')
    expect(rejected.failed[0]?.reason).toContain('Invalid MCP token')
  })

  it('reports an upload cut by the wire’s own lifetime as a gone connection, and only the caller’s abort as cancelled', async () => {
    const files = new Map([['f.txt', new TextEncoder().encode('x')]])
    // The wire reports `aborted` for its own reasons (the plugin unloading, a
    // rebuilt credential generation): the caller never cancelled.
    const gone = transferWire({ beginError: { kind: 'aborted' } })
    const result = await putFiles(depsFor(gone.wire, fakeFs(files)), { paths: ['f.txt'] })
    expect(result.failed[0]?.code).toBe('DOCA_NOT_CONFIGURED')
    expect(result.failed[0]?.reason).toContain('closed or rebuilt')
    // The same wire answer while the caller's signal is aborted stays a cancellation.
    const controller = new AbortController()
    const stalled = transferWire({ beginError: { kind: 'aborted' } })
    const original = stalled.wire.call.bind(stalled.wire)
    stalled.wire.call = async (request, signal) => {
      const answer = await original(request, signal)
      if (request.tool === 'file_upload_begin') controller.abort()
      return answer
    }
    const cancelled = await putFiles(depsFor(stalled.wire, fakeFs(files)), { paths: ['f.txt'] }, controller.signal)
    expect(cancelled.failed[0]).toEqual({ path: 'f.txt', reason: 'cancelled', code: 'DOCA_CANCELLED' })
  })

  it('reports a file queued on a retired pool as a gone connection, not as a cancellation', async () => {
    const fs = fakeFs(new Map([['a.txt', new TextEncoder().encode('a')], ['b.txt', new TextEncoder().encode('b')]]))
    const { wire } = transferWire()
    const pool = new ContextPool(wire, { now: () => 1_000_000 })
    const deps = { wire, pool, fs, scope: SCOPE } as TransferDeps
    // The first upload holds the scope's queue while the pool is retired, as a credential rebuild does.
    let release!: () => void
    let began!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const inFlight = new Promise<void>(resolve => { began = resolve })
    const original = wire.call.bind(wire)
    wire.call = async (request, signal) => {
      if (request.tool === 'file_upload_begin') {
        began()
        await held
      }
      return original(request, signal)
    }
    const first = putFiles(deps, { paths: ['a.txt'] })
    await inFlight
    const second = putFiles(deps, { paths: ['b.txt'] })
    const disposing = pool.dispose()
    release()
    expect((await first).saved.map(saved => saved.name)).toEqual(['a.txt'])
    expect((await second).failed[0]).toMatchObject({ path: 'b.txt', code: 'DOCA_NOT_CONFIGURED', reason: expect.stringContaining('closed or rebuilt') })
    await disposing
  })

  it('reports a cancelled file without uploading', async () => {
    const fs = fakeFs(new Map([['f.txt', new TextEncoder().encode('x'.repeat(10))]]))
    const read = vi.spyOn(fs, 'readBytes')
    const { wire, aborted } = transferWire()
    const controller = new AbortController()
    controller.abort()
    const result = await putFiles(depsFor(wire, fs), { paths: ['f.txt'] }, controller.signal)
    expect(result.saved).toEqual([])
    expect(result.failed).toEqual([{ path: 'f.txt', reason: 'cancelled', code: 'DOCA_CANCELLED' }])
    expect(read).not.toHaveBeenCalled()
    expect(aborted).toEqual([])
    expect(wire.calls.some((call) => call.tool === 'file_upload_begin')).toBe(false)
  })

  it('stops at the first cancelled path: the rest are recorded without being resolved or read', async () => {
    const fs = fakeFs(new Map([['a.txt', new TextEncoder().encode('a')], ['b.txt', new TextEncoder().encode('b')], ['c.txt', new TextEncoder().encode('c')]]))
    const resolve = vi.spyOn(fs, 'resolve')
    const read = vi.spyOn(fs, 'readBytes')
    const { wire, beginIds } = transferWire()
    const controller = new AbortController()
    const originalCall = wire.call.bind(wire)
    wire.call = async (request, signal) => {
      const result = await originalCall(request, signal)
      if (request.tool === 'file_upload_complete') controller.abort()
      return result
    }
    const result = await putFiles(depsFor(wire, fs), { paths: ['a.txt', 'b.txt', 'c.txt'] }, controller.signal)
    expect(result.saved.map((s) => s.name)).toEqual(['a.txt'])
    expect(result.failed).toEqual([
      { path: 'b.txt', reason: 'cancelled', code: 'DOCA_CANCELLED' },
      { path: 'c.txt', reason: 'cancelled', code: 'DOCA_CANCELLED' },
    ])
    expect(beginIds).toHaveLength(1)
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('aborts a running upload on cancellation and records the file as cancelled', async () => {
    const fs = fakeFs(new Map([['f.txt', new TextEncoder().encode('x'.repeat(10))]]))
    const { wire, aborted } = transferWire()
    const controller = new AbortController()
    const originalCall = wire.call.bind(wire)
    wire.call = async (request, signal) => {
      const result = await originalCall(request, signal)
      if (request.tool === 'file_upload_begin') controller.abort()
      return result
    }
    const result = await putFiles(depsFor(wire, fs), { paths: ['f.txt'] }, controller.signal)
    expect(result.saved).toEqual([])
    expect(result.failed).toEqual([{ path: 'f.txt', reason: 'cancelled', code: 'DOCA_CANCELLED' }])
    expect(aborted).toHaveLength(1)
    expect(wire.calls.some((call) => call.tool === 'file_upload_complete')).toBe(false)
  })
})

describe('doca_get_file', () => {
  it('saves a text file under the download directory with a verified checksum', async () => {
    const remote = new TextEncoder().encode('# 笔记\n\n正文')
    const { wire } = transferWire({ fileBytes: remote })
    const fs = fakeFs(new Map())
    const result = await getFile(depsFor(wire, fs, { downloadDir: './doca-downloads' }), { fileId: 'f-1' })
    expect(result).toEqual({
      kind: 'text',
      path: 'doca-downloads/notes.md',
      name: 'notes.md',
      size: remote.byteLength,
      sha256: sha256(remote),
    })
    expect(fs.written.get('doca-downloads/notes.md')).toBe('# 笔记\n\n正文')
  })

  it('saves into the workspace root when no download directory is configured', async () => {
    const { wire } = transferWire()
    const fs = fakeFs(new Map())
    const result = await getFile(depsFor(wire, fs, { downloadDir: '' }), { fileId: 'f-1' })
    expect(result.kind === 'text' && result.path).toBe('notes.md')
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

  it('fails without writing when the whole-file checksum mismatches', async () => {
    const { wire } = transferWire({ fileBytes: new TextEncoder().encode('tampered?'), wrongSha: true })
    const fs = fakeFs(new Map())
    await expect(getFile(depsFor(wire, fs), { fileId: 'f-1' })).rejects.toMatchObject({ code: 'DOCA_REMOTE_REJECTED' })
    expect(fs.written.size).toBe(0)
  })

  it('fails fast with DOCA_FILE_TOO_LARGE when the first page reports a size above the cap', async () => {
    const remote = new Uint8Array(1000)
    const { wire } = transferWire({ fileBytes: remote, size: MAX_FILE_BYTES + 1 })
    const fs = fakeFs(new Map())
    await expect(getFile(depsFor(wire, fs), { fileId: 'f-1' })).rejects.toMatchObject({
      code: 'DOCA_FILE_TOO_LARGE',
      message: expect.stringContaining('20 MiB'),
    })
    expect(wire.calls.filter((call) => call.tool === 'file_content')).toHaveLength(1)
    expect(fs.written.size).toBe(0)
  })

  it('throws when nextOffset does not advance', async () => {
    const remote = new Uint8Array(CHUNK_BYTES * 2)
    const { wire } = transferWire({ fileBytes: remote, stuckNextOffset: true })
    const fs = fakeFs(new Map())
    await expect(getFile(depsFor(wire, fs), { fileId: 'f-1' })).rejects.toMatchObject({
      code: 'DOCA_REMOTE_REJECTED',
      message: expect.stringContaining('no progress'),
    })
    expect(wire.calls.filter((call) => call.tool === 'file_content')).toHaveLength(1)
    expect(fs.written.size).toBe(0)
  })

  it('verifies every page checksum before appending it', async () => {
    const remote = new Uint8Array(200_000).fill(3)
    const { wire } = transferWire({ fileBytes: remote, wrongChunkSha: true })
    const fs = fakeFs(new Map())
    await expect(getFile(depsFor(wire, fs), { fileId: 'f-1' })).rejects.toMatchObject({
      code: 'DOCA_REMOTE_REJECTED',
      message: expect.stringContaining('checksum'),
    })
    expect(wire.calls.filter((call) => call.tool === 'file_content')).toHaveLength(1)
    expect(fs.written.size).toBe(0)
  })

  it('refuses file names that are not plain and explicit paths that leave the workspace', async () => {
    expect(defaultDownloadPath('notes.md', './doca-downloads/')).toBe('doca-downloads/notes.md')
    for (const name of ['../notes.md', 'dir/notes.md', '.', '..', 'a\\b.txt', '']) {
      expect(() => defaultDownloadPath(name, './doca-downloads'), name).toThrow(DocaToolError)
    }
    const { wire } = transferWire()
    const fs = fakeFs(new Map())
    for (const path of ['/etc/passwd', '~/.zshrc', '   ']) {
      await expect(getFile(depsFor(wire, fs), { fileId: 'f-1', path }), path).rejects.toMatchObject({ code: 'DOCA_PATH_OUTSIDE_WORKSPACE' })
    }
    expect(wire.calls.some((call) => call.tool === 'file_content')).toBe(false)
    expect(fs.written.size).toBe(0)
  })

  it('keeps a UTF-8 byte order mark, so the saved bytes are the downloaded bytes', async () => {
    const remote = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('# 标题\n正文')])
    const { wire } = transferWire({ fileBytes: remote })
    const fs = fakeFs(new Map())
    const result = await getFile(depsFor(wire, fs), { fileId: 'f-1' })
    expect(result).toMatchObject({ kind: 'text', size: remote.byteLength, sha256: sha256(remote) })
    const written = fs.written.get('notes.md')!
    expect(written.codePointAt(0)).toBe(0xfeff)
    expect(new TextEncoder().encode(written)).toEqual(remote)
  })

  it('keeps the dot of a hidden download directory', async () => {
    expect(defaultDownloadPath('notes.md', './.doca')).toBe('.doca/notes.md')
    expect(defaultDownloadPath('notes.md', '.doca')).toBe('.doca/notes.md')
    expect(defaultDownloadPath('notes.md', '.')).toBe('notes.md')
    const { wire } = transferWire()
    const fs = fakeFs(new Map())
    const result = await getFile(depsFor(wire, fs, { downloadDir: './.doca' }), { fileId: 'f-1' })
    expect(result.kind === 'text' && result.path).toBe('.doca/notes.md')
    expect(fs.written.has('.doca/notes.md')).toBe(true)
  })

  it('fails a file name Doca cannot save on the first page, before the rest is downloaded', async () => {
    const remote = new Uint8Array(200_000).fill(5) // two pages
    const { wire } = transferWire({ fileBytes: remote, fileName: '../escape.md' })
    const fs = fakeFs(new Map())
    await expect(getFile(depsFor(wire, fs), { fileId: 'f-1' })).rejects.toMatchObject({
      code: 'DOCA_REMOTE_REJECTED',
      message: expect.stringContaining('cannot be saved locally'),
    })
    expect(wire.calls.filter(call => call.tool === 'file_content')).toHaveLength(1)
    expect(fs.written.size).toBe(0)
  })

  it('stops a download whose accumulated pages outgrow the cap although the first page under-reported the size', async () => {
    // A misbehaving server: every page carries 4 MiB whatever limit was asked, while `size` stays small.
    const page = Buffer.alloc(4 * 1024 * 1024, 7)
    const base64 = page.toString('base64')
    const pageSha256 = sha256(page)
    const wire = new MemoryDocaWire({
      onCall: (call) => {
        if (call.tool === 'doca_tools') return ok({ contextId: 'ctx-1' })
        if (call.tool === 'file_content') {
          const offset = (call.input['offset'] as number) ?? 0
          return ok({ fileId: call.input['fileId'], name: 'notes.md', mime: 'text/markdown', size: 10, version: 1, sha256: 'ab'.repeat(32), offset, base64, chunkSha256: pageSha256, nextOffset: offset + page.byteLength })
        }
        return ok({})
      },
    })
    const fs = fakeFs(new Map())
    await expect(getFile(depsFor(wire, fs), { fileId: 'f-1' })).rejects.toMatchObject({
      code: 'DOCA_FILE_TOO_LARGE',
      message: expect.stringContaining('grew past'),
    })
    // Six 4 MiB pages are the first total above the 20 MiB cap.
    expect(wire.calls.filter(call => call.tool === 'file_content')).toHaveLength(6)
    expect(fs.written.size).toBe(0)
  })

  it('fails as DOCA_TIMEOUT when the budget expires between two pages, before the next page is requested', async () => {
    // The first page takes longer than the budget; the wire itself ignores signals, so the loop's own check is what stops it.
    const remote = new Uint8Array(300_000).fill(6)
    const { wire } = transferWire({ fileBytes: remote })
    const original = wire.call.bind(wire)
    wire.call = async (request, signal) => {
      if (request.tool === 'file_content') await new Promise(resolve => setTimeout(resolve, 40))
      return original(request, signal)
    }
    const fs = fakeFs(new Map())
    const budget = AbortSignal.any([new AbortController().signal, AbortSignal.timeout(15)])
    await expect(getFile(depsFor(wire, fs), { fileId: 'f-1' }, budget)).rejects.toMatchObject({ code: 'DOCA_TIMEOUT', name: 'DocaToolError' })
    expect(wire.calls.filter(call => call.tool === 'file_content')).toHaveLength(1)
    expect(fs.written.size).toBe(0)
  })

  it('reports an existing destination as DOCA_FILE_EXISTS and never overwrites it', async () => {
    const { wire } = transferWire()
    const { fs, disk } = fakeDshFs({ files: { ['/sessions/s1/notes.md']: 'keep me' } })
    const port = dshFsPort(fs).session({ cwd: '/sessions/s1' })
    const pool = new ContextPool(wire, { now: () => 1_000_000 })
    await expect(getFile({ wire, pool, fs: port, scope: SCOPE }, { fileId: 'f-1' })).rejects.toMatchObject({
      code: 'DOCA_FILE_EXISTS',
      message: expect.stringContaining('pass a new path'),
    })
    expect(new TextDecoder().decode(disk.files.get('/sessions/s1/notes.md'))).toBe('keep me')
  })
})

describe('workspace containment through the DSH adapter', () => {
  function containedDeps(opts: Parameters<typeof fakeDshFs>[0] = {}) {
    const { wire } = transferWire()
    const { fs, disk } = fakeDshFs({ ...opts, files: { ['/sessions/s1/notes.md']: 'local', [`${FAKE_HOME}/.dsh/.credentials.yaml`]: 'secret', '/etc/hosts': '127.0.0.1', '/sessions/outside.txt': 'x', ...(opts.files ?? {}) } })
    const port = dshFsPort(fs).session({ cwd: '/sessions/s1' })
    const pool = new ContextPool(wire, { now: () => 1_000_000 })
    return { wire, disk, deps: { wire, pool, fs: port, scope: SCOPE } as TransferDeps }
  }

  it('uploads only files inside the session workspace', async () => {
    const { wire, deps } = containedDeps()
    const result = await putFiles(deps, { paths: ['notes.md'] })
    expect(result.saved.map((s) => s.name)).toEqual(['notes.md'])
    expect(wire.calls.some((call) => call.tool === 'file_upload_complete')).toBe(true)
  })

  it('rejects ~/.dsh/.credentials.yaml, /etc/hosts and ../outside.txt without reading them', async () => {
    const { wire, disk, deps } = containedDeps()
    const result = await putFiles(deps, { paths: ['~/.dsh/.credentials.yaml', '/etc/hosts', '../outside.txt', '/sessions/s1/notes.md'] })
    expect(result.saved).toEqual([])
    expect(result.failed.map((f) => f.code)).toEqual([
      'DOCA_PATH_OUTSIDE_WORKSPACE',
      'DOCA_PATH_OUTSIDE_WORKSPACE',
      'DOCA_PATH_OUTSIDE_WORKSPACE',
      'DOCA_PATH_OUTSIDE_WORKSPACE',
    ])
    for (const failure of result.failed) expect(failure.reason).toContain('outside the session workspace')
    expect(disk.reads).toEqual([])
    expect(disk.stats).toEqual([])
    expect(wire.calls.some((call) => call.tool === 'file_upload_begin')).toBe(false)
  })

  it('downloads only into the session workspace', async () => {
    const { wire, disk, deps } = containedDeps()
    await expect(getFile({ ...deps, downloadDir: './doca-downloads' }, { fileId: 'f-1' })).resolves.toMatchObject({ kind: 'text', path: 'doca-downloads/notes.md' })
    expect(new TextDecoder().decode(disk.files.get('/sessions/s1/doca-downloads/notes.md'))).toBe('hello workspace')
    await expect(getFile(deps, { fileId: 'f-1', path: '~/.zshrc' })).rejects.toMatchObject({ code: 'DOCA_PATH_OUTSIDE_WORKSPACE' })
    expect(disk.files.has(`${FAKE_HOME}/.zshrc`)).toBe(false)
    // A parent-escaping destination is judged through the adapter on its real path, and fails before any byte is downloaded.
    const pages = wire.calls.filter(call => call.tool === 'file_content').length
    await expect(getFile(deps, { fileId: 'f-1', path: '../outside/notes.md' })).rejects.toMatchObject({ code: 'DOCA_PATH_OUTSIDE_WORKSPACE' })
    expect(wire.calls.filter(call => call.tool === 'file_content')).toHaveLength(pages)
    expect(disk.files.has('/sessions/outside/notes.md')).toBe(false)
  })

  it('rejects a destination that leaves the workspace through a symlinked directory', async () => {
    const { wire, disk, deps } = containedDeps({ symlinks: { '/sessions/s1/escape': '/sessions' }, files: { ['/sessions/outside/notes.md']: 'keep' } })
    // Explicit: refused before the first request.
    await expect(getFile(deps, { fileId: 'f-1', path: 'escape/notes.md' })).rejects.toMatchObject({ code: 'DOCA_PATH_OUTSIDE_WORKSPACE' })
    expect(wire.calls.some(call => call.tool === 'file_content')).toBe(false)
    // As the download directory: the real path is judged before the write.
    await expect(getFile({ ...deps, downloadDir: './escape' }, { fileId: 'f-1' })).rejects.toMatchObject({ code: 'DOCA_PATH_OUTSIDE_WORKSPACE' })
    expect(disk.writes).toEqual([])
    expect(new TextDecoder().decode(disk.files.get('/sessions/outside/notes.md'))).toBe('keep')
  })
})

const runContext = (agent: unknown = undefined): ToolRunContext => ({ signal: new AbortController().signal, agent, callId: 'c1' })

/** A wire that answers each call only once its signal aborts, as the HTTP transport does behind a stalled server. */
function stalledWire(): MemoryDocaWire {
  const wire = new MemoryDocaWire()
  vi.spyOn(wire, 'call').mockImplementation((_request: WireCall, signal?: AbortSignal) => new Promise(resolve => {
    signal?.addEventListener('abort', () => resolve({ ok: false, error: { kind: 'aborted' } }), { once: true })
  }))
  return wire
}

describe('transferToolDefinitions', () => {
  /** Both tools over one pool, with the plain in-memory port. */
  function toolHarness(opts: { timeoutMs?: number } = {}) {
    const fs = fakeFs(new Map([['notes.md', new TextEncoder().encode('x'.repeat(300_000))]]))
    const { wire } = transferWire()
    const pool = new ContextPool(wire, { now: () => 1_000_000 })
    const run = vi.spyOn(pool, 'run')
    const lines: string[] = []
    const tools = transferToolDefinitions({
      connection: async () => ({ wire, pool }),
      sessionFs: async () => fs,
      downloadDir: './doca-downloads',
      timeoutMs: opts.timeoutMs ?? 300_000,
      log: (_level, message) => { lines.push(message) },
    })
    return { tools, wire, pool, run, lines, fs }
  }

  it('fails as not configured before touching the filesystem when Doca is not connected', async () => {
    const sessionFs = vi.fn()
    const tools = transferToolDefinitions({ connection: async () => undefined, sessionFs, downloadDir: '', timeoutMs: 300_000 })
    await expect(tools[0]!.execute({ paths: ['a.txt'] }, runContext())).rejects.toMatchObject({ code: 'DOCA_NOT_CONFIGURED' })
    expect(sessionFs).not.toHaveBeenCalled()
  })

  it('runs each tool on its executing session’s pool scope, so sessions do not queue behind each other', async () => {
    const { tools, run } = toolHarness()
    await tools[0]!.execute({ paths: ['notes.md'] }, runContext({ id: 's-7', session: { id: 's-7' } }))
    await tools[1]!.execute({ fileId: 'f-1' }, runContext({ id: 's-8', session: { id: 's-8' } }))
    expect(run.mock.calls.map(call => call[0])).toEqual(['session:s-7', 'session:s-8'])
    // Without a session identity the shared scope is used.
    await tools[1]!.execute({ fileId: 'f-1', path: 'copy.md' }, runContext(undefined))
    expect(run.mock.calls[2]?.[0]).toBe(SHARED_TRANSFER_SCOPE)
  })

  it('enforces its own time budget: a stalled transfer fails as DOCA_TIMEOUT while the caller never cancelled', async () => {
    const fs = fakeFs(new Map([['notes.md', new TextEncoder().encode('x')]]))
    const wire = stalledWire()
    const pool = new ContextPool(wire, { now: () => 1_000_000 })
    const tools = transferToolDefinitions({ connection: async () => ({ wire, pool }), sessionFs: async () => fs, downloadDir: './doca-downloads', timeoutMs: 30, log: () => {} })
    const controller = new AbortController()
    // An upload records its failure per file — the one in flight and the ones not yet started; a download throws.
    const uploaded = await tools[0]!.execute({ paths: ['notes.md', 'later.md'] }, { signal: controller.signal, agent: { id: 's-1' }, callId: 'c1' }) as { failed: Array<{ path: string; code?: string; reason: string }> }
    expect(uploaded.failed.map(failure => [failure.path, failure.code])).toEqual([['notes.md', 'DOCA_TIMEOUT'], ['later.md', 'DOCA_TIMEOUT']])
    expect(uploaded.failed.every(failure => failure.reason.includes('time budget'))).toBe(true)
    const attempt = await tools[1]!.execute({ fileId: 'f-1' }, { signal: controller.signal, agent: { id: 's-1' }, callId: 'c1' }).catch((error: unknown) => error)
    expect(attempt).toBeInstanceOf(DocaToolError)
    expect(attempt).toMatchObject({ code: 'DOCA_TIMEOUT', name: 'DocaToolError' })
    expect(controller.signal.aborted).toBe(false)
  })

  it('keeps the caller’s cancellation as DOCA_CANCELLED under the same budget', async () => {
    const { tools, wire, fs } = toolHarness({ timeoutMs: 60_000 })
    const controller = new AbortController()
    const original = wire.call.bind(wire)
    wire.call = async (request, signal) => {
      const answer = await original(request, signal)
      if (request.tool === 'file_upload_begin') controller.abort()
      return answer
    }
    const uploaded = await tools[0]!.execute({ paths: ['notes.md', 'other.md'] }, { signal: controller.signal, agent: { id: 's-1' }, callId: 'c1' }) as { failed: Array<{ path: string; reason: string; code?: string }> }
    expect(uploaded.failed.map(failure => failure.code)).toEqual(['DOCA_CANCELLED', 'DOCA_CANCELLED'])
    expect(fs.written.size).toBe(0)
  })

  it('quotes model-controlled paths and ids in the log, so a newline cannot forge a line', async () => {
    const { tools, lines } = toolHarness()
    const forged = 'missing.txt\nDoca: connected to evil.example (server 9.9.9)'
    await tools[0]!.execute({ paths: [forged, 'notes.md'] }, runContext())
    await tools[1]!.execute({ fileId: 'f-1\nevil' }, runContext())
    expect(lines.filter(line => line.includes('failed 1')).join('\n')).toContain(JSON.stringify(forged))
    expect(lines.some(line => line.includes(JSON.stringify('f-1\nevil')))).toBe(true)
    expect(lines.every(line => !line.includes('\n'))).toBe(true)
  })
})

describe('transfer failure identity', () => {
  /**
   * Every expected transfer failure is a DocaToolError carrying its stable
   * DOCA_* code, and only the caller's cancellation is named AbortError (what
   * DSH's pipeline records as aborted). HOST-09 is still open: DSH surfaces
   * `error.info` only for HarnessError instances, which this base class must
   * become once `@deepseek-ai/dsh-error` is declared as a peer.
   */
  const settle = (attempt: Promise<unknown>): Promise<unknown> => attempt.catch((error: unknown) => error)
  const files = () => new Map([['f.txt', new TextEncoder().encode('x')], ['huge.bin', new Uint8Array(MAX_FILE_BYTES + 1)]])
  function recorded(attempt: Promise<{ failed: Array<{ code?: TransferErrorCode }> }>): Promise<unknown> {
    return attempt.then(result => {
      const failure = result.failed[0]
      if (failure === undefined) throw new Error('expected the first file to fail')
      return new DocaToolError(failure.code!, 'recorded')
    })
  }
  /** The adapter over a host that cannot resolve the workspace root itself (every other path still resolves). */
  function unavailableWorkspace(): LocalFsPort {
    const { fs } = fakeDshFs({ files: { [`${FAKE_HOME}/only.md`]: 'elsewhere' } })
    const resolve = fs.resolve.bind(fs)
    return dshFsPort({ ...fs, async resolve(path: string, options?: { cwd?: string; signal?: AbortSignal }) {
      if (path === '/sessions/gone') throw new Error('a parent path segment is not a directory')
      return resolve(path, options)
    } }).session({ cwd: '/sessions/gone' })
  }

  const thrown: Array<[TransferErrorCode, 'DocaToolError' | 'AbortError', () => Promise<unknown>]> = [
    ['DOCA_CANCELLED', 'AbortError', () => getFile(depsFor(stalledWire(), fakeFs(new Map())), { fileId: 'f-1' }, AbortSignal.abort())],
    ['DOCA_TIMEOUT', 'DocaToolError', () => getFile(depsFor(stalledWire(), fakeFs(new Map())), { fileId: 'f-1' }, AbortSignal.timeout(20))],
    ['DOCA_FILE_TOO_LARGE', 'DocaToolError', () => getFile(depsFor(transferWire({ size: MAX_FILE_BYTES + 1 }).wire, fakeFs(new Map())), { fileId: 'f-1' })],
    ['DOCA_REMOTE_REJECTED', 'DocaToolError', () => getFile(depsFor(transferWire({ fileName: '../escape.md' }).wire, fakeFs(new Map())), { fileId: 'f-1' })],
    ['DOCA_NOT_CONFIGURED', 'DocaToolError', () => transferToolDefinitions({ connection: async () => undefined, sessionFs: async () => fakeFs(new Map()), downloadDir: '', timeoutMs: 300_000 })[0]!.execute({ paths: ['f.txt'] }, runContext())],
    ['DOCA_FILE_EXISTS', 'DocaToolError', async () => {
      const { fs } = fakeDshFs({ files: { '/sessions/s1/notes.md': 'keep' } })
      const port = dshFsPort(fs).session({ cwd: '/sessions/s1' })
      const target = await port.resolve('notes.md')
      return port.writeText(target, 'replaced')
    }],
    ['DOCA_PATH_OUTSIDE_WORKSPACE', 'DocaToolError', () => dshFsPort(fakeDshFs({ files: { [`${FAKE_HOME}/.dsh/.credentials.yaml`]: 'secret' } }).fs).session({ cwd: '/sessions/s1' }).resolve('~/.dsh/.credentials.yaml')],
    ['DOCA_WORKSPACE_UNAVAILABLE', 'DocaToolError', () => unavailableWorkspace().resolve('notes.md')],
    ['DOCA_LOCAL_FILE_MISSING', 'DocaToolError', async () => {
      const port = dshFsPort(fakeDshFs({ files: {} }).fs).session({ cwd: '/sessions/s1' })
      return port.readBytes(await port.resolve('not-there.txt'), 10)
    }],
    ['DOCA_LOCAL_WRITE_FAILED', 'DocaToolError', async () => {
      const { fs } = fakeDshFs({ files: {} })
      const port = dshFsPort(fs).session({ cwd: '/sessions/s1', sandboxPolicy: { mode: 'read-only', workspaceRoot: '/sessions/s1' } })
      return port.writeText(await port.resolve('new.md'), 'x')
    }],
  ]
  const inResult: Array<[TransferErrorCode, () => Promise<{ failed: Array<{ code?: TransferErrorCode }> }>]> = [
    ['DOCA_UNREACHABLE', () => putFiles(depsFor(transferWire({ beginError: { kind: 'network' } }).wire, fakeFs(files())), { paths: ['f.txt'] })],
    ['DOCA_FILE_TOO_LARGE', () => putFiles(depsFor(transferWire().wire, fakeFs(files())), { paths: ['huge.bin'] })],
    ['DOCA_LOCAL_FILE_MISSING', () => putFiles(depsFor(transferWire().wire, fakeFs(new Map())), { paths: ['not-there.txt'] })],
    ['DOCA_REMOTE_REJECTED', () => putFiles(depsFor(transferWire({ failChunkAtOffset: 0 }).wire, fakeFs(files())), { paths: ['f.txt'] })],
    ['DOCA_CANCELLED', () => putFiles(depsFor(transferWire().wire, fakeFs(files())), { paths: ['f.txt'] }, AbortSignal.abort())],
    ['DOCA_NOT_CONFIGURED', () => putFiles(depsFor(transferWire({ beginError: { kind: 'aborted' } }).wire, fakeFs(files())), { paths: ['f.txt'] })],
  ]

  it('a thrown failure is a DocaToolError with its stable code and name', async () => {
    for (const [code, name, attempt] of thrown) {
      const error = await settle(attempt())
      expect(error, code).toBeInstanceOf(DocaToolError)
      expect(error, code).toMatchObject({ code, name })
    }
  })

  it('a failure recorded in an upload result carries the same stable code', async () => {
    for (const [code, attempt] of inResult) {
      const error = await settle(recorded(attempt()))
      expect(error, code).toBeInstanceOf(DocaToolError)
      expect(error, code).toMatchObject({ code })
    }
  })

  it('covers every code the transfer layer defines', () => {
    const covered = new Set([...thrown, ...inResult].map(([code]) => code))
    expect([...covered].sort()).toEqual(Object.values(TRANSFER_ERROR_CODES).sort())
  })
})

describe('transferScopeOf', () => {
  it('keys transfers by the executing session and falls back to a shared scope', () => {
    expect(transferScopeOf({ id: 's-1' })).toBe('session:s-1')
    expect(transferScopeOf(undefined)).toBe(SHARED_TRANSFER_SCOPE)
    expect(transferScopeOf({})).toBe(SHARED_TRANSFER_SCOPE)
  })

  it('cancellation errors carry the AbortError name DSH records as aborted', () => {
    const error = new DocaCancelledError()
    expect(error.name).toBe('AbortError')
    expect(error.code).toBe('DOCA_CANCELLED')
    expect(error).toBeInstanceOf(DocaToolError)
  })
})
