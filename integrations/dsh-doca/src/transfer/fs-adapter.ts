import { isAbsolute } from 'node:path'
import type { FsTarget, SandboxPolicy } from '../dsh-types.js'
import { abortedTransferError, DocaToolError, TRANSFER_ERROR_CODES, type LocalFileTarget, type LocalFsPort } from './transfer.js'

/**
 * Duck-typed slice of DSH's FileSystem (packages/fs/fs, 0.2.2-rc.2): the
 * sandboxed local backend is what the base bundle mounts. Its `resolve` is a
 * resolution default, not a containment boundary (it expands `~`, accepts
 * absolute paths and realpaths the result), and its sandbox fences mutations
 * only, so this adapter owns the containment check for both directions.
 */
export interface DshFileSystem {
  resolve(path: string, opts?: { cwd?: string; signal?: AbortSignal }): Promise<FsTarget>
  contains(parent: FsTarget, child: FsTarget): boolean
  stat(target: FsTarget, signal?: AbortSignal): Promise<{ type: string; size?: number } | undefined>
  readBytes(target: FsTarget, signal: AbortSignal | undefined, maxBytes: number): Promise<Uint8Array>
  writeText(
    target: FsTarget,
    content: string,
    expected?: { kind: 'createIfAbsent' },
    signal?: AbortSignal,
    sandboxPolicy?: SandboxPolicy,
  ): Promise<unknown>
}

export interface SessionFsOptions {
  /** The session's current absolute directory; relative paths resolve against it and must stay inside it. */
  cwd: string
  /** The tool's abort signal, forwarded into every host call. */
  signal?: AbortSignal
  /** The session's sandbox policy, stamped onto writes. */
  sandboxPolicy?: SandboxPolicy
}

interface ResolvedTarget extends LocalFileTarget {
  readonly handle: FsTarget
}

/** A host `FsError`: carries one of the stable FS_* codes. */
function fsCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' && code.startsWith('FS_') ? code : undefined
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isFsAbort(error: unknown): boolean {
  return fsCodeOf(error) === 'FS_ABORTED' || (error instanceof Error && error.name === 'AbortError')
}

/**
 * Whether a host failure is the session signal's abort. The host may raise
 * `FS_ABORTED`, the signal's own reason (a `TimeoutError` once the tool's
 * budget expires) or nothing recognizable, so an aborted signal counts too.
 */
function isAbort(error: unknown, signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true || isFsAbort(error)
}

/**
 * Reads (resolve, stat, readBytes) fail as a missing/unreadable local file or
 * as the session signal's abort, whose reason tells cancellation from the
 * tool's own deadline.
 */
function mapReadError(error: unknown, path: string, signal: AbortSignal | undefined): DocaToolError {
  if (error instanceof DocaToolError) return error
  if (isAbort(error, signal)) return abortedTransferError(signal, { cause: error })
  if (fsCodeOf(error) === 'FS_TOO_LARGE') {
    return new DocaToolError(TRANSFER_ERROR_CODES.fileTooLarge, messageOf(error), { cause: error })
  }
  return new DocaToolError(TRANSFER_ERROR_CODES.localFileMissing, messageOf(error) || `cannot read ${path}`, { cause: error })
}

/** Writes fail as a local write failure; an existing target is reported as such, never overwritten. */
function mapWriteError(error: unknown, target: LocalFileTarget, signal: AbortSignal | undefined): DocaToolError {
  if (error instanceof DocaToolError) return error
  if (isAbort(error, signal)) return abortedTransferError(signal, { cause: error })
  const where = target.displayPath ?? target.path
  if (fsCodeOf(error) === 'FS_NOT_OBSERVED') {
    return new DocaToolError(TRANSFER_ERROR_CODES.fileExists, `a file already exists at "${where}"; pass a new path`, { cause: error })
  }
  return new DocaToolError(TRANSFER_ERROR_CODES.localWriteFailed, messageOf(error), { cause: error })
}

/** Paths are workspace-relative: absolute, home-prefixed and empty paths never reach the host. */
function isWorkspaceRelative(path: string): boolean {
  return path.trim() !== '' && !isAbsolute(path) && !path.startsWith('~')
}

/**
 * Bind DSH's file service to the transfer port. `session()` returns a port
 * for one tool execution: paths resolve against that session's working
 * directory, anything that resolves outside it is
 * DOCA_PATH_OUTSIDE_WORKSPACE (before any read), and writes are
 * create-only under the session's sandbox policy and the tool's signal.
 */
export function dshFsPort(fs: DshFileSystem): { session(options: SessionFsOptions): LocalFsPort } {
  return {
    session({ cwd, signal, sandboxPolicy }) {
      let root: Promise<FsTarget> | undefined
      const workspaceRoot = async (): Promise<FsTarget> => {
        try {
          return await (root ??= fs.resolve(cwd, { signal }))
        } catch (error) {
          throw new DocaToolError(TRANSFER_ERROR_CODES.workspaceUnavailable, `the session working directory is unavailable: ${messageOf(error)}`, { cause: error })
        }
      }
      const handleOf = (target: LocalFileTarget): FsTarget => {
        const handle = (target as ResolvedTarget).handle
        if (handle === undefined) throw new DocaToolError(TRANSFER_ERROR_CODES.localFileMissing, `unresolved path: ${target.path}`)
        return handle
      }
      return {
        async resolve(path: string): Promise<LocalFileTarget> {
          if (!isWorkspaceRelative(path)) {
            throw new DocaToolError(TRANSFER_ERROR_CODES.pathOutsideWorkspace, `path is outside the session workspace: ${path}`)
          }
          let handle: FsTarget
          try {
            handle = await fs.resolve(path, { cwd, signal })
          } catch (error) {
            throw mapReadError(error, path, signal)
          }
          // Containment is this adapter's job: the host resolves anything.
          // The root is resolved the same way (realpath), so a symlinked
          // workspace directory and a `..` escape are both judged on real paths.
          const root = await workspaceRoot()
          if (!fs.contains(root, handle)) {
            throw new DocaToolError(TRANSFER_ERROR_CODES.pathOutsideWorkspace, `path is outside the session workspace: ${path}`)
          }
          return { path, displayPath: handle.displayPath, handle } as ResolvedTarget
        },
        async stat(target: LocalFileTarget) {
          let info: Awaited<ReturnType<DshFileSystem['stat']>>
          try {
            info = await fs.stat(handleOf(target), signal)
          } catch (error) {
            throw mapReadError(error, target.path, signal)
          }
          return info !== undefined && info.type === 'file' ? { size: info.size ?? 0 } : undefined
        },
        async readBytes(target: LocalFileTarget, maxBytes: number): Promise<Uint8Array> {
          try {
            return await fs.readBytes(handleOf(target), signal, maxBytes)
          } catch (error) {
            throw mapReadError(error, target.path, signal)
          }
        },
        async writeText(target: LocalFileTarget, content: string): Promise<void> {
          try {
            await fs.writeText(handleOf(target), content, { kind: 'createIfAbsent' }, signal, sandboxPolicy)
          } catch (error) {
            throw mapWriteError(error, target, signal)
          }
        },
      }
    },
  }
}
