import { describe, expect, it } from 'vitest'
import { dshFsPort, type DshFileSystem } from '../src/transfer/fs-adapter.js'
import { DocaToolError, TRANSFER_ERROR_CODES } from '../src/transfer/transfer.js'

function fakeFs(files: Map<string, Uint8Array>): DshFileSystem {
  return {
    async resolve(path) {
      if (path.includes('..')) throw new Error('outside workspace')
      return { key: path }
    },
    async stat(target) {
      const path = (target as { key: string }).key
      const bytes = files.get(path)
      if (bytes === undefined) return undefined
      return { type: 'file', size: bytes.byteLength }
    },
    async readBytes(target, _signal, maxBytes) {
      const path = (target as { key: string }).key
      const bytes = files.get(path)
      if (bytes === undefined) throw new Error('missing')
      return bytes.subarray(0, maxBytes)
    },
    async writeText(target, content) {
      const path = (target as { key: string }).key
      files.set(path, new TextEncoder().encode(content))
    },
  }
}

describe('dshFsPort', () => {
  it('round-trips resolve, stat, read, and write', async () => {
    const files = new Map([['notes.md', new TextEncoder().encode('# hi')]])
    const port = dshFsPort(fakeFs(files))
    const target = await port.resolve('notes.md')
    expect((await port.stat(target))?.size).toBe(4)
    expect(new TextDecoder().decode(await port.readBytes(target, 100))).toBe('# hi')
    await port.writeText(target, '# bye')
    expect(new TextDecoder().decode(files.get('notes.md'))).toBe('# bye')
  })

  it('maps a resolve failure to DOCA_PATH_OUTSIDE_WORKSPACE', async () => {
    const port = dshFsPort(fakeFs(new Map()))
    await expect(port.resolve('../escape')).rejects.toMatchObject({
      code: TRANSFER_ERROR_CODES.pathOutsideWorkspace,
    })
    await expect(port.resolve('../escape')).rejects.toBeInstanceOf(DocaToolError)
  })

  it('treats a missing file as no stat', async () => {
    const port = dshFsPort(fakeFs(new Map()))
    const target = await port.resolve('gone.txt')
    expect(await port.stat(target)).toBeUndefined()
  })
})
