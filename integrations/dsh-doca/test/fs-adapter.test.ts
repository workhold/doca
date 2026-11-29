import { describe, expect, it } from 'vitest'
import { dshFsPort } from '../src/transfer/fs-adapter.js'
import { DocaToolError, TRANSFER_ERROR_CODES } from '../src/transfer/transfer.js'
import { fakeDshFs, FAKE_HOME } from './fixtures/fake-dsh-fs.js'

const WORKSPACE = '/sessions/s1'

function portFor(opts: Parameters<typeof fakeDshFs>[0] = {}, session: { signal?: AbortSignal; sandboxPolicy?: { mode: 'read-only' | 'workspace-write' | 'danger-full-access'; workspaceRoot: string } } = {}) {
  const { fs, disk } = fakeDshFs({ ...opts, files: { [`${WORKSPACE}/notes.md`]: '# hi', [`${WORKSPACE}/gone.txt`]: 'stale', ...(opts.files ?? {}) } })
  const port = dshFsPort(fs).session({ cwd: WORKSPACE, ...session })
  return { port, disk, fs }
}

describe('dshFsPort.session', () => {
  it('round-trips resolve, stat, read, and a create-only write inside the workspace', async () => {
    const { port, disk } = portFor()
    const target = await port.resolve('notes.md')
    expect(target.displayPath).toBe(`${WORKSPACE}/notes.md`)
    expect((await port.stat(target))?.size).toBe(4)
    expect(new TextDecoder().decode(await port.readBytes(target, 100))).toBe('# hi')
    const fresh = await port.resolve('out/fresh.md')
    await port.writeText(fresh, '# bye')
    expect(new TextDecoder().decode(disk.files.get(`${WORKSPACE}/out/fresh.md`))).toBe('# bye')
    expect(disk.writes[0]?.expected).toEqual({ kind: 'createIfAbsent' })
  })

  it('rejects absolute, home-prefixed and parent-escaping paths before any read', async () => {
    const { port, disk } = portFor({ files: { [`${FAKE_HOME}/.dsh/.credentials.yaml`]: 'secret', '/etc/hosts': '127.0.0.1', '/sessions/outside.txt': 'x' } })
    for (const outside of ['~/.dsh/.credentials.yaml', '/etc/hosts', '../outside.txt', `${WORKSPACE}/notes.md`, '~']) {
      const attempt = await port.resolve(outside).catch(error => error as DocaToolError)
      expect(attempt, outside).toBeInstanceOf(DocaToolError)
      expect((attempt as DocaToolError).code, outside).toBe(TRANSFER_ERROR_CODES.pathOutsideWorkspace)
    }
    // Resolution alone is not a read: nothing outside the workspace was stat'ed or opened.
    expect(disk.reads).toEqual([])
    expect(disk.stats).toEqual([])
    expect(disk.writes).toEqual([])
  })

  it('follows a symlink out of the workspace to its real target and rejects it', async () => {
    const { port, disk } = portFor({ symlinks: { [`${WORKSPACE}/link.md`]: `${FAKE_HOME}/.dsh/.credentials.yaml` }, files: { [`${FAKE_HOME}/.dsh/.credentials.yaml`]: 'secret' } })
    await expect(port.resolve('link.md')).rejects.toMatchObject({ code: TRANSFER_ERROR_CODES.pathOutsideWorkspace })
    expect(disk.reads).toEqual([])
  })

  it('never overwrites: an existing file is DOCA_FILE_EXISTS asking for a new path', async () => {
    const { port, disk } = portFor()
    const target = await port.resolve('notes.md')
    await expect(port.writeText(target, '# replaced')).rejects.toMatchObject({
      code: TRANSFER_ERROR_CODES.fileExists,
      message: expect.stringContaining('pass a new path'),
    })
    expect(new TextDecoder().decode(disk.files.get(`${WORKSPACE}/notes.md`))).toBe('# hi')
  })

  it('carries the session sandbox policy into the write and maps a denial', async () => {
    const { port, disk } = portFor({}, { sandboxPolicy: { mode: 'read-only', workspaceRoot: WORKSPACE } })
    const target = await port.resolve('new.md')
    await expect(port.writeText(target, 'x')).rejects.toMatchObject({
      code: TRANSFER_ERROR_CODES.localWriteFailed,
      message: expect.stringContaining('read-only'),
    })
    expect(disk.writes[0]?.policy).toEqual({ mode: 'read-only', workspaceRoot: WORKSPACE })
  })

  it('forwards the tool signal into stat, read, and write', async () => {
    const controller = new AbortController()
    const { port, disk } = portFor({}, { signal: controller.signal })
    const target = await port.resolve('notes.md')
    await port.stat(target)
    await port.readBytes(target, 10)
    const fresh = await port.resolve('fresh.md')
    await port.writeText(fresh, 'x')
    expect(disk.writes[0]?.signal).toBe(controller.signal)
    controller.abort()
    await expect(port.resolve('notes.md')).rejects.toMatchObject({ code: TRANSFER_ERROR_CODES.cancelled })
  })

  it('maps host read failures to the transfer codes', async () => {
    const { port } = portFor()
    const missing = await port.resolve('not-there.txt')
    expect(await port.stat(missing)).toBeUndefined()
    await expect(port.readBytes(missing, 10)).rejects.toMatchObject({ code: TRANSFER_ERROR_CODES.localFileMissing })
    const present = await port.resolve('notes.md')
    await expect(port.readBytes(present, 2)).rejects.toMatchObject({ code: TRANSFER_ERROR_CODES.fileTooLarge })
  })

  it('tells the tool’s own deadline from the caller’s cancellation by the abort reason', async () => {
    // What AbortSignal.any propagates when the tool's AbortSignal.timeout(budget) fires first.
    const expired = new AbortController()
    expired.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
    const { port: late } = portFor({}, { signal: expired.signal })
    await expect(late.resolve('notes.md')).rejects.toMatchObject({ code: TRANSFER_ERROR_CODES.timedOut, name: 'DocaToolError' })
    const fresh = await portFor().port.resolve('new.md')
    await expect(late.writeText(fresh, 'x')).rejects.toMatchObject({ code: TRANSFER_ERROR_CODES.timedOut })
    // The caller's cancel keeps the AbortError name DSH records as aborted.
    const { port: cancelled } = portFor({}, { signal: AbortSignal.abort() })
    await expect(cancelled.resolve('notes.md')).rejects.toMatchObject({ code: TRANSFER_ERROR_CODES.cancelled, name: 'AbortError' })
  })
})
