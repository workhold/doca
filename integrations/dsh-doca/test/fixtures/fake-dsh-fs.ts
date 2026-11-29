import path from 'node:path'
import type { FsTarget, SandboxPolicy } from '../../src/dsh-types.js'
import type { DshFileSystem } from '../../src/transfer/fs-adapter.js'

/**
 * In-memory stand-in for DSH's local filesystem backend (0.2.2-rc.2), built
 * the way `LocalFileSystem` behaves rather than the way tests wish it did:
 * `resolve` normalizes and realpaths whatever it is given (it expands `~`
 * and accepts absolute paths; its cwd is a resolution default, never a
 * boundary), `contains` is the only containment primitive, and the sandbox
 * fences mutations only. Containment under test therefore has to come from
 * the plugin.
 */
export class FakeFsError extends Error {
  constructor(message: string, readonly code: string) {
    super(message)
    this.name = 'FsError'
  }
}

export interface FakeWrite {
  targetKey: string
  content: string
  expected?: unknown
  policy?: SandboxPolicy
  signal?: AbortSignal
}

export interface FakeDisk {
  /** Absolute path → file bytes. */
  files: Map<string, Uint8Array>
  /** Absolute path → absolute path of a symlink at that path. */
  symlinks: Map<string, string>
  /** Absolute paths whose bytes were read. */
  reads: string[]
  /** Absolute paths that were stat'ed. */
  stats: string[]
  writes: FakeWrite[]
}

export const FAKE_HOME = '/Users/someone'

/** Normalize a path the way DSH's `expandHomePrefix` + `resolveLocalTarget` do, symlinks included. */
export function fakeRealpath(input: string, symlinks: ReadonlyMap<string, string> = new Map()): string {
  if (input === '~' || input.startsWith('~/')) input = FAKE_HOME + input.slice(1)
  const absolute = path.posix.normalize(path.posix.isAbsolute(input) ? input : path.posix.resolve(input))
  const parts = absolute.split('/').filter(Boolean)
  let resolved = '/'
  for (const part of parts) {
    resolved = path.posix.join(resolved, part)
    const link = symlinks.get(resolved)
    if (link !== undefined) resolved = fakeRealpath(link, symlinks)
  }
  return resolved
}

export function fakeDshFs(opts: { files?: Record<string, Uint8Array | string>; symlinks?: Record<string, string> } = {}): { fs: DshFileSystem; disk: FakeDisk } {
  const disk: FakeDisk = {
    files: new Map(Object.entries(opts.files ?? {}).map(([key, bytes]) => [fakeRealpath(key), typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes])),
    symlinks: new Map(Object.entries(opts.symlinks ?? {})),
    reads: [],
    stats: [],
    writes: [],
  }
  const targetOf = (absolute: string): FsTarget => ({ targetKey: fakeRealpath(absolute, disk.symlinks), displayPath: absolute })
  const fs: DshFileSystem = {
    async resolve(filePath, { cwd, signal } = {}) {
      signal?.throwIfAborted()
      if (filePath.trim() === '') throw new FakeFsError('file_path must be a non-empty string', 'FS_NOT_FOUND')
      return targetOf(cwd === undefined || path.posix.isAbsolute(filePath) || filePath.startsWith('~') ? filePath : path.posix.join(cwd, filePath))
    },
    contains(parent, child) {
      const relative = path.posix.relative(parent.targetKey, child.targetKey)
      return relative === '' || (relative !== '..' && !relative.startsWith('../') && !path.posix.isAbsolute(relative))
    },
    async stat(target, signal) {
      signal?.throwIfAborted()
      disk.stats.push(target.targetKey)
      const bytes = disk.files.get(target.targetKey)
      return bytes === undefined ? undefined : { type: 'file', size: bytes.byteLength }
    },
    async readBytes(target, signal, maxBytes) {
      signal?.throwIfAborted()
      disk.reads.push(target.targetKey)
      const bytes = disk.files.get(target.targetKey)
      if (bytes === undefined) throw new FakeFsError(`cannot read "${target.displayPath}": not found`, 'FS_NOT_FOUND')
      if (bytes.byteLength > maxBytes) throw new FakeFsError(`cannot read "${target.displayPath}": ${bytes.byteLength} bytes exceeds the ${maxBytes}-byte limit`, 'FS_TOO_LARGE')
      return bytes
    },
    async writeText(target, content, expected, signal, sandboxPolicy) {
      signal?.throwIfAborted()
      disk.writes.push({ targetKey: target.targetKey, content, expected, policy: sandboxPolicy, signal })
      // Fidelity note: a missing policy is unfenced here for test simplicity.
      // The host's SandboxedFileSystem instead falls back to
      // `ctx.sandboxPolicy.resolve()`, the deployment default whose root is
      // the service cwd, so "no policy" there is the deployment default, not
      // danger-full-access. The plugin always stamps the session policy.
      const mode = sandboxPolicy?.mode ?? 'danger-full-access'
      if (mode === 'read-only') throw new FakeFsError(`cannot write "${target.displayPath}": file access denied under read-only mode`, 'FS_SANDBOX_DENIED')
      if (mode === 'workspace-write' && sandboxPolicy !== undefined && !fs.contains({ targetKey: fakeRealpath(sandboxPolicy.workspaceRoot), displayPath: sandboxPolicy.workspaceRoot }, target)) {
        throw new FakeFsError(`cannot write "${target.displayPath}": file access denied under workspace-write mode`, 'FS_SANDBOX_DENIED')
      }
      if (expected?.kind === 'createIfAbsent' && disk.files.has(target.targetKey)) {
        throw new FakeFsError(`cannot overwrite existing "${target.displayPath}" without reading it first`, 'FS_NOT_OBSERVED')
      }
      disk.files.set(target.targetKey, new TextEncoder().encode(content))
      return { operation: 'create', version: 'v1', before: null, after: content }
    },
  }
  return { fs, disk }
}
