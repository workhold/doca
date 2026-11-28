import { createHash } from 'node:crypto'
import type { DocaWire, DocaWireError } from '../wire/types.js'
import { ContextPool } from '../contexts/contexts.js'
import { newRequestId } from '../contexts/contexts.js'
import { ok } from '../wire/result.js'

/** Doca's transfer constants (mcp-runtime.ts). */
export const MAX_FILE_BYTES = 20 * 1024 * 1024
export const CHUNK_BYTES = 128 * 1024
const MAX_OPEN_UPLOADS_PER_CONTEXT = 4

/** Errors surfaced through the tool result with stable codes. */
export const TRANSFER_ERROR_CODES = {
  notConfigured: 'DOCA_NOT_CONFIGURED',
  unreachable: 'DOCA_UNREACHABLE',
  fileTooLarge: 'DOCA_FILE_TOO_LARGE',
  localFileMissing: 'DOCA_LOCAL_FILE_MISSING',
  pathOutsideWorkspace: 'DOCA_PATH_OUTSIDE_WORKSPACE',
  localWriteFailed: 'DOCA_LOCAL_WRITE_FAILED',
  remoteRejected: 'DOCA_REMOTE_REJECTED',
} as const

export class DocaToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'DocaToolError'
  }
}

/** Every DocaWireError variant has a printable form; `message` is optional. */
function wireErrorMessage(error: DocaWireError): string {
  return 'message' in error && typeof error.message === 'string' && error.message !== ''
    ? error.message
    : error.kind
}

/**
 * Port over the DSH file service. The host registers an adapter bound to the
 * session workspace; tests bind an in-memory fake. Writes are text-only by
 * DSH's own constraint (FACTS.md), which is why downloads decode strictly.
 */
export interface LocalFsPort {
  /** Resolve a workspace-relative (or absolute) path; reject paths outside the workspace. */
  resolve(path: string): Promise<LocalFileTarget>
  stat(target: LocalFileTarget): Promise<{ size: number } | undefined>
  readBytes(target: LocalFileTarget, maxBytes: number): Promise<Uint8Array>
  writeText(target: LocalFileTarget, content: string): Promise<void>
}

export interface LocalFileTarget {
  readonly path: string
}

export interface PutFilesArgs {
  paths: string[]
  folderId?: string
}

export interface SavedFile {
  fileId: string
  name: string
  size: number
}

export interface PutFilesResult {
  saved: SavedFile[]
  failed: Array<{ path: string; reason: string }>
}

export interface GetFileArgs {
  fileId: string
  path?: string
}

export type GetFileResult =
  | { kind: 'text'; path: string; name: string; size: number; sha256: string }
  | { kind: 'binary'; fileId: string; name: string; mime: string; message: string }

export interface TransferDeps {
  wire: DocaWire
  pool: ContextPool
  fs: LocalFsPort
}

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.pdf': 'application/pdf',
}

function guessMime(name: string): string | undefined {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return undefined
  return MIME_BY_EXTENSION[name.slice(dot).toLowerCase()]
}

function basename(path: string): string {
  return path.split('/').pop() ?? path
}

/**
 * Upload local files into Doca. Files are independent: one failing file never
 * blocks the others. Any mid-upload failure or cancellation aborts the Doca
 * upload so no half-written file remains there.
 */
export async function putFiles(deps: TransferDeps, args: PutFilesArgs, signal?: AbortSignal): Promise<PutFilesResult> {
  const saved: SavedFile[] = []
  const failed: Array<{ path: string; reason: string }> = []
  for (const path of args.paths) {
    try {
      saved.push(await putOne(deps, path, args.folderId, signal))
    } catch (error) {
      failed.push({ path, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return { saved, failed }
}

async function putOne(deps: TransferDeps, path: string, folderId: string | undefined, signal?: AbortSignal): Promise<SavedFile> {
  const { fs, wire, pool } = deps
  let target: LocalFileTarget
  try {
    target = await fs.resolve(path)
  } catch {
    throw new DocaToolError(TRANSFER_ERROR_CODES.pathOutsideWorkspace, `path is outside the session workspace: ${path}`)
  }
  const stat = await fs.stat(target)
  if (stat === undefined) {
    throw new DocaToolError(TRANSFER_ERROR_CODES.localFileMissing, `file not found: ${path}`)
  }
  if (stat.size > MAX_FILE_BYTES) {
    throw new DocaToolError(TRANSFER_ERROR_CODES.fileTooLarge, `file exceeds Doca's 20 MiB limit: ${path} (${stat.size} bytes)`)
  }
  const bytes = await fs.readBytes(target, MAX_FILE_BYTES)
  const name = basename(path)
  // One pool acquisition for the whole upload; a context-unavailable error
  // aborts the upload instead of retrying mid-stream.
  const result = await pool.run(scopeKey('upload'), async (contextId) => {
    const begin = await wire.call(
      {
        tool: 'file_upload_begin',
        input: {
          filename: name,
          ...(guessMime(name) !== undefined ? { mime: guessMime(name) } : {}),
          size: bytes.byteLength,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        },
        contextId,
        requestId: newRequestId(),
      },
      signal,
    )
    if (!begin.ok) throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, `upload begin failed: ${wireErrorMessage(begin.error)}`)
    const uploadId = (begin.value as Record<string, unknown>)['uploadId']
    if (typeof uploadId !== 'string') {
      throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, 'upload begin returned no uploadId')
    }
    try {
      let offset = 0
      while (offset < bytes.byteLength) {
        throwIfAborted(signal)
        const slice = bytes.subarray(offset, Math.min(offset + CHUNK_BYTES, bytes.byteLength))
        const chunk = await wire.call(
          {
            tool: 'file_upload_chunk',
            input: { uploadId, offset, base64: Buffer.from(slice).toString('base64') },
            contextId,
            requestId: newRequestId(),
          },
          signal,
        )
        if (!chunk.ok) {
          throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, `upload chunk failed at ${offset}: ${wireErrorMessage(chunk.error)}`)
        }
        const received = (chunk.value as Record<string, unknown>)['offset']
        offset = typeof received === 'number' ? received : offset + slice.byteLength
      }
      const complete = await wire.call(
        {
          tool: 'file_upload_complete',
          input: { uploadId, folderId: folderId ?? null, name },
          contextId,
          requestId: newRequestId(),
        },
        signal,
      )
      if (!complete.ok) {
        throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, `upload complete failed: ${wireErrorMessage(complete.error)}`)
      }
      const file = complete.value as Record<string, unknown>
      const fileId = typeof file['id'] === 'string' ? file['id'] : undefined
      if (fileId === undefined) {
        throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, 'upload complete returned no file id')
      }
      return ok({ fileId, name, size: bytes.byteLength })
    } catch (error) {
      // Never leave a half-written upload in Doca.
      try {
        await wire.call({ tool: 'file_upload_abort', input: { uploadId }, contextId, requestId: newRequestId() }, undefined)
      } catch {
        // best effort
      }
      throw error
    }
  }, signal, { retryOnUnavailable: false })
  if (!result.ok) throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, wireErrorMessage(result.error))
  return result.value
}

/**
 * Download one Doca file into the workspace. Text files land as UTF-8
 * (DSH's file service writes text only); binary files return their identity
 * and a clear explanation instead of a corrupt write.
 */
export async function getFile(deps: TransferDeps, args: GetFileArgs, signal?: AbortSignal): Promise<GetFileResult> {
  const { wire, pool, fs } = deps
  const result = await pool.run(scopeKey('download'), async (contextId) => {
    const chunks: Uint8Array[] = []
    let expectedSha256: string | undefined
    let version: number | undefined
    let name = ''
    let mime = ''
    let size = 0
    let offset: number | null = 0
    while (offset !== null) {
      throwIfAborted(signal)
      const page = await wire.call(
        {
          tool: 'file_content',
          input: {
            fileId: args.fileId,
            offset,
            limit: CHUNK_BYTES,
            ...(version !== undefined ? { version } : {}),
          },
          contextId,
          requestId: newRequestId(),
        },
        signal,
      )
      if (!page.ok) {
        throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, `download failed at offset ${offset}: ${wireErrorMessage(page.error)}`)
      }
      const value = page.value as Record<string, unknown>
      if (expectedSha256 === undefined) {
        expectedSha256 = typeof value['sha256'] === 'string' ? value['sha256'] : undefined
        version = typeof value['version'] === 'number' ? value['version'] : undefined
        name = typeof value['name'] === 'string' ? value['name'] : args.fileId
        mime = typeof value['mime'] === 'string' ? value['mime'] : ''
        size = typeof value['size'] === 'number' ? value['size'] : 0
      } else if (typeof value['version'] === 'number' && value['version'] !== version) {
        throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, 'the file changed during download; retry from the start')
      }
      const base64 = value['base64']
      if (typeof base64 !== 'string') {
        throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, 'file_content returned no base64 payload')
      }
      chunks.push(Buffer.from(base64, 'base64'))
      offset = typeof value['nextOffset'] === 'number' ? value['nextOffset'] : null
    }
    const bytes = Buffer.concat(chunks)
    const actualSha256 = createHash('sha256').update(bytes).digest('hex')
    if (expectedSha256 !== undefined && actualSha256 !== expectedSha256) {
      throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, 'downloaded bytes do not match Doca’s checksum; nothing was written')
    }
    return ok({ bytes, name, mime, sha256: actualSha256 })
  }, signal, { retryOnUnavailable: false })
  if (!result.ok) throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, wireErrorMessage(result.error))
  const { bytes, name, mime, sha256 } = result.value
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return {
      kind: 'binary',
      fileId: args.fileId,
      name,
      mime,
      message: 'this file is binary; this version saves text files only. Use its Doca id to open it in Doca.',
    }
  }
  const relative = args.path ?? `${basename(name)}`
  let target: LocalFileTarget
  try {
    target = await fs.resolve(relative)
  } catch {
    throw new DocaToolError(TRANSFER_ERROR_CODES.pathOutsideWorkspace, `path is outside the session workspace: ${relative}`)
  }
  try {
    await fs.writeText(target, text)
  } catch (error) {
    throw new DocaToolError(TRANSFER_ERROR_CODES.localWriteFailed, `writing the file failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  return { kind: 'text', path: relative, name, size: bytes.byteLength, sha256 }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) {
    throw new DocaToolError(TRANSFER_ERROR_CODES.unreachable, 'cancelled')
  }
}

function scopeKey(kind: 'upload' | 'download'): string {
  // Uploads and downloads share contexts with reads; scopes here only order
  // work inside the pool and never isolate contexts per kind.
  return `transfer:${kind}`
}
