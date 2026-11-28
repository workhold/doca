import { DocaToolError, TRANSFER_ERROR_CODES, type LocalFileTarget, type LocalFsPort } from './transfer.js'

/**
 * Duck-typed slice of DSH's FileSystem (packages/fs/fs, 0.2.2-rc.2). Kept
 * local so this plugin does not import `@deepseek-ai/dsh-fs`.
 */
export interface DshFileSystem {
  resolve(path: string, opts?: { cwd?: string; signal?: AbortSignal }): Promise<unknown>
  stat(target: unknown, signal?: AbortSignal): Promise<{ type: string; size?: number } | undefined>
  readBytes(target: unknown, signal: AbortSignal | undefined, maxBytes: number): Promise<Uint8Array>
  writeText(target: unknown, content: string): Promise<unknown>
}

interface ResolvedTarget extends LocalFileTarget {
  readonly handle: unknown
}

/**
 * Bind DSH's file service to the transfer port. Resolve failures (including
 * paths outside the session workspace) surface as DOCA_PATH_OUTSIDE_WORKSPACE.
 */
export function dshFsPort(fs: DshFileSystem): LocalFsPort {
  return {
    async resolve(path: string): Promise<LocalFileTarget> {
      try {
        const handle = await fs.resolve(path)
        return { path, handle } as ResolvedTarget
      } catch (error) {
        throw new DocaToolError(
          TRANSFER_ERROR_CODES.pathOutsideWorkspace,
          error instanceof Error ? error.message : `path is outside the session workspace: ${path}`,
        )
      }
    },
    async stat(target: LocalFileTarget) {
      const handle = (target as ResolvedTarget).handle
      if (handle === undefined) return undefined
      const info = await fs.stat(handle)
      if (info === undefined || info.type !== 'file') return undefined
      return { size: info.size ?? 0 }
    },
    async readBytes(target: LocalFileTarget, maxBytes: number) {
      const handle = (target as ResolvedTarget).handle
      if (handle === undefined) throw new DocaToolError(TRANSFER_ERROR_CODES.localFileMissing, `file not found: ${target.path}`)
      return await fs.readBytes(handle, undefined, maxBytes)
    },
    async writeText(target: LocalFileTarget, content: string) {
      const handle = (target as ResolvedTarget).handle
      if (handle === undefined) throw new DocaToolError(TRANSFER_ERROR_CODES.localWriteFailed, `unresolved path: ${target.path}`)
      await fs.writeText(handle, content)
    },
  }
}
