import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { DocaWire, DocaWireError, WireResult } from '../wire/types.js'
import { wireErrorMessage } from '../wire/types.js'
import { ContextOpenError, ContextPool, newRequestId } from '../contexts/contexts.js'
import { ok } from '../wire/result.js'

/** Doca's transfer constants (mcp-runtime.ts). */
export const MAX_FILE_BYTES = 20 * 1024 * 1024
export const CHUNK_BYTES = 128 * 1024
const MAX_MIB = MAX_FILE_BYTES / (1024 * 1024)

/** Stable failure codes for the transfer tools. */
export const TRANSFER_ERROR_CODES = {
  notConfigured: 'DOCA_NOT_CONFIGURED',
  cancelled: 'DOCA_CANCELLED',
  timedOut: 'DOCA_TIMEOUT',
  unreachable: 'DOCA_UNREACHABLE',
  fileTooLarge: 'DOCA_FILE_TOO_LARGE',
  fileExists: 'DOCA_FILE_EXISTS',
  localFileMissing: 'DOCA_LOCAL_FILE_MISSING',
  pathOutsideWorkspace: 'DOCA_PATH_OUTSIDE_WORKSPACE',
  workspaceUnavailable: 'DOCA_WORKSPACE_UNAVAILABLE',
  localWriteFailed: 'DOCA_LOCAL_WRITE_FAILED',
  remoteRejected: 'DOCA_REMOTE_REJECTED',
} as const

export type TransferErrorCode = (typeof TRANSFER_ERROR_CODES)[keyof typeof TRANSFER_ERROR_CODES]

/**
 * An expected transfer failure with a stable DOCA_* code.
 *
 * Known gap: DSH's tool pipeline attaches `error.info { name, code }` to the
 * tool result only for `HarnessError` instances (`@deepseek-ai/dsh-error`),
 * so until that package is declared as a peer dependency and this class
 * extends it, the code reaches the model through the message alone and the
 * ledger shows these failures as `failed` with the message as detail.
 */
export class DocaToolError extends Error {
  constructor(
    readonly code: TransferErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'DocaToolError'
  }
}

/**
 * The caller's signal aborted. DSH's tool pipeline records a thrown Error
 * named `AbortError` (without HarnessError identity) as the canonical abort,
 * so the ledger sees the call as cancelled; `code` keeps the plugin's own
 * DOCA_CANCELLED identity for in-process consumers.
 */
export class DocaCancelledError extends DocaToolError {
  constructor(message = 'cancelled', options?: ErrorOptions) {
    super(TRANSFER_ERROR_CODES.cancelled, message, options)
    this.name = 'AbortError'
  }
}

/**
 * The failure an aborted signal stands for. The tools run under
 * `AbortSignal.any([exec.signal, AbortSignal.timeout(budget)])`, and only the
 * budget aborts with a `TimeoutError` reason: that is the plugin's own
 * deadline, reported as DOCA_TIMEOUT so nobody mistakes it for the user
 * cancelling. Any other reason is the caller's cancellation.
 */
export function abortedTransferError(signal: AbortSignal | undefined, options?: ErrorOptions): DocaToolError {
  const reason: unknown = signal?.reason
  if (typeof reason === 'object' && reason !== null && (reason as { name?: unknown }).name === 'TimeoutError') {
    return new DocaToolError(TRANSFER_ERROR_CODES.timedOut, 'the transfer exceeded its time budget and was stopped; retry it or raise toolCallTimeoutMs', options)
  }
  return new DocaCancelledError('cancelled', options)
}

/** The connection went away under a running transfer (plugin unload, a rebuilt credential generation): the caller did not cancel. */
function connectionGone(): DocaToolError {
  return new DocaToolError(TRANSFER_ERROR_CODES.notConfigured, 'the Doca connection was closed or rebuilt during the transfer; retry')
}

/** Pool scope for transfer work that has no session identity (agentless calls). */
export const SHARED_TRANSFER_SCOPE = 'transfer:shared'

/** One pool scope per executing session, so sessions do not queue behind each other. */
export function transferScopeOf(agent: unknown): string {
  const id = typeof agent === 'object' && agent !== null ? (agent as { id?: unknown }).id : undefined
  return typeof id === 'string' && id !== '' ? `session:${id}` : SHARED_TRANSFER_SCOPE
}

/**
 * Map a wire error to the transfer code it means for an upload or download.
 * `aborted` is only a cancellation when the caller's signal is aborted: the
 * wire also reports aborted when its own lifetime ends.
 */
function transferFailure(error: DocaWireError, prefix?: string, signal?: AbortSignal): DocaToolError {
  const detail = prefix === undefined ? wireErrorMessage(error) : `${prefix}: ${wireErrorMessage(error)}`
  switch (error.kind) {
    case 'aborted':
      return signal?.aborted === true ? abortedTransferError(signal) : connectionGone()
    case 'network':
      return new DocaToolError(TRANSFER_ERROR_CODES.unreachable, detail, 'cause' in error ? { cause: error.cause } : undefined)
    case 'too-large':
      return new DocaToolError(TRANSFER_ERROR_CODES.fileTooLarge, detail)
    default:
      return new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, detail)
  }
}

/** Normalize a rejected pool run: cancellation, a context that would not open, anything else. */
async function runInPool<T>(deps: TransferDeps, op: (contextId: string) => Promise<WireResult<T>>, signal?: AbortSignal): Promise<T> {
  let result: WireResult<T>
  try {
    result = await deps.pool.run(deps.scope, op, signal, { retryOnUnavailable: false })
  } catch (error) {
    if (signal?.aborted) throw abortedTransferError(signal, { cause: error })
    // A disposed pool (a retired generation) reports an aborted context open.
    if (error instanceof ContextOpenError) throw transferFailure(error.cause2, 'opening the Doca execution context failed', signal)
    throw error
  }
  if (!result.ok) throw transferFailure(result.error, undefined, signal)
  return result.value
}

/**
 * Port over the DSH file service. The host registers an adapter bound to one
 * execution's session workspace; tests bind an in-memory fake. Writes are
 * text-only because DSH's file service writes text only, which is why downloads decode
 * strictly.
 */
export interface LocalFsPort {
  /** Resolve a workspace-relative path; reject anything that resolves outside the session workspace. */
  resolve(path: string): Promise<LocalFileTarget>
  stat(target: LocalFileTarget): Promise<{ size: number } | undefined>
  readBytes(target: LocalFileTarget, maxBytes: number): Promise<Uint8Array>
  /** Create the file; an existing file is a failure, never an overwrite. */
  writeText(target: LocalFileTarget, content: string): Promise<void>
}

export interface LocalFileTarget {
  /** The requested workspace-relative path. */
  readonly path: string
  /** The host's canonical path, for messages. */
  readonly displayPath?: string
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

export interface PutFilesFailure {
  path: string
  reason: string
  code?: TransferErrorCode
}

export interface PutFilesResult {
  saved: SavedFile[]
  failed: PutFilesFailure[]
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
  /** Pool scope: the executing session, or the shared key. */
  scope: string
  /** Workspace-relative directory for downloads without an explicit path; empty for the workspace root. */
  downloadDir?: string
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

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw abortedTransferError(signal)
}

/** A Doca file name usable as a workspace file name: no separators, no `.`/`..`. */
function isPlainFileName(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..' && !name.includes('/') && !name.includes('\\')
}

/**
 * Default download destination: the file's own name under the download
 * directory (or the workspace root). Only a leading `./` is trimmed: a
 * configured hidden directory such as `.doca` keeps its dot.
 */
export function defaultDownloadPath(name: string, downloadDir: string | undefined): string {
  if (!isPlainFileName(name)) {
    throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, `Doca returned a file name that cannot be saved locally: ${JSON.stringify(name)}`)
  }
  const dir = (downloadDir ?? '').replace(/^\.\//, '').replace(/\/+$/, '')
  return dir === '' || dir === '.' ? name : `${dir}/${name}`
}

/** An explicit destination must be a workspace-relative path; the port enforces containment. */
function explicitDownloadPath(path: string): string {
  if (path.trim() === '' || isAbsolute(path) || path.startsWith('~')) {
    throw new DocaToolError(TRANSFER_ERROR_CODES.pathOutsideWorkspace, `path is outside the session workspace: ${path}`)
  }
  return path
}

/**
 * Upload local files into Doca. Files are independent: one failing file never
 * blocks the others. Any mid-upload failure or cancellation aborts the Doca
 * upload so no half-written file remains there. Once the signal is aborted
 * the remaining paths are reported by its reason (cancelled, or the tool's
 * own deadline) without touching the disk.
 */
export async function putFiles(deps: TransferDeps, args: PutFilesArgs, signal?: AbortSignal): Promise<PutFilesResult> {
  const saved: SavedFile[] = []
  const failed: PutFilesFailure[] = []
  for (const path of args.paths) {
    if (signal?.aborted === true) {
      failed.push(failureOf(path, abortedTransferError(signal)))
      continue
    }
    try {
      saved.push(await putOne(deps, path, args.folderId, signal))
    } catch (error) {
      failed.push(failureOf(path, error))
    }
  }
  return { saved, failed }
}

function failureOf(path: string, error: unknown): PutFilesFailure {
  if (error instanceof DocaToolError) return { path, reason: error.message, code: error.code }
  return { path, reason: error instanceof Error ? error.message : String(error) }
}

async function putOne(deps: TransferDeps, path: string, folderId: string | undefined, signal?: AbortSignal): Promise<SavedFile> {
  const { fs, wire } = deps
  throwIfAborted(signal)
  const target = await fs.resolve(path)
  throwIfAborted(signal)
  const stat = await fs.stat(target)
  if (stat === undefined) {
    throw new DocaToolError(TRANSFER_ERROR_CODES.localFileMissing, `file not found: ${path}`)
  }
  if (stat.size > MAX_FILE_BYTES) {
    throw new DocaToolError(TRANSFER_ERROR_CODES.fileTooLarge, `file exceeds Doca's ${MAX_MIB} MiB limit: ${path} (${stat.size} bytes)`)
  }
  const bytes = await fs.readBytes(target, MAX_FILE_BYTES)
  const name = basename(path)
  // One pool acquisition for the whole upload; a context-unavailable error
  // aborts the upload instead of retrying mid-stream.
  return await runInPool(deps, async (contextId) => {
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
    if (!begin.ok) throw transferFailure(begin.error, 'upload begin failed')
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
          throw transferFailure(chunk.error, `upload chunk failed at ${offset}`)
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
        throw transferFailure(complete.error, 'upload complete failed')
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
  }, signal)
}

interface Downloaded {
  bytes: Uint8Array
  name: string
  mime: string
  sha256: string
  /** Workspace-relative destination, settled on the first page. */
  relative: string
}

/**
 * Download one Doca file into the workspace. Text files land as UTF-8
 * (DSH's file service writes text only) and never replace an existing file;
 * binary files return their identity and a clear explanation instead of a
 * corrupt write. Every page is checksum-verified before it is appended, and
 * an unusable destination fails before the rest of the file is fetched.
 */
export async function getFile(deps: TransferDeps, args: GetFileArgs, signal?: AbortSignal): Promise<GetFileResult> {
  const { wire, fs } = deps
  throwIfAborted(signal)
  // An explicit destination is checked in full before any byte is downloaded:
  // its shape, then its containment through the port.
  const explicit = args.path === undefined ? undefined : await fs.resolve(explicitDownloadPath(args.path))
  const { bytes, name, mime, sha256, relative } = await runInPool<Downloaded>(deps, async (contextId) => {
    const chunks: Uint8Array[] = []
    let expectedSha256: string | undefined
    let version: number | undefined
    let fileName = ''
    let fileMime = ''
    let size = 0
    let received = 0
    let relative = ''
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
        throw transferFailure(page.error, `download failed at offset ${offset}`, signal)
      }
      const value = page.value as Record<string, unknown>
      if (expectedSha256 === undefined) {
        expectedSha256 = typeof value['sha256'] === 'string' ? value['sha256'] : undefined
        version = typeof value['version'] === 'number' ? value['version'] : undefined
        fileName = typeof value['name'] === 'string' ? value['name'] : args.fileId
        fileMime = typeof value['mime'] === 'string' ? value['mime'] : ''
        size = typeof value['size'] === 'number' ? value['size'] : 0
        if (size > MAX_FILE_BYTES) {
          throw new DocaToolError(TRANSFER_ERROR_CODES.fileTooLarge, `file is ${size} bytes, above the ${MAX_MIB} MiB download limit of this version: ${fileName}`)
        }
        // The default destination needs Doca's own file name: a name that
        // cannot be saved fails here, before the rest is downloaded.
        relative = explicit?.path ?? defaultDownloadPath(fileName, deps.downloadDir)
      } else if (typeof value['version'] === 'number' && value['version'] !== version) {
        throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, 'the file changed during download; retry from the start')
      }
      const base64 = value['base64']
      if (typeof base64 !== 'string') {
        throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, 'file_content returned no base64 payload')
      }
      const chunk = Buffer.from(base64, 'base64')
      const chunkSha256 = value['chunkSha256']
      if (typeof chunkSha256 === 'string' && createHash('sha256').update(chunk).digest('hex') !== chunkSha256) {
        throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, `the page at offset ${offset} failed its checksum; nothing was written`)
      }
      chunks.push(chunk)
      received += chunk.byteLength
      if (received > MAX_FILE_BYTES) {
        throw new DocaToolError(TRANSFER_ERROR_CODES.fileTooLarge, `the download grew past the ${MAX_MIB} MiB limit of this version: ${fileName}`)
      }
      const next = value['nextOffset']
      if (typeof next !== 'number') {
        offset = null
        continue
      }
      if (next <= offset) {
        throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, `the download made no progress at offset ${offset}; nothing was written`)
      }
      offset = next
    }
    const bytes = Buffer.concat(chunks)
    const actualSha256 = createHash('sha256').update(bytes).digest('hex')
    if (expectedSha256 !== undefined && actualSha256 !== expectedSha256) {
      throw new DocaToolError(TRANSFER_ERROR_CODES.remoteRejected, 'downloaded bytes do not match Doca’s checksum; nothing was written')
    }
    return ok({ bytes, name: fileName, mime: fileMime, sha256: actualSha256, relative })
  }, signal)
  let text: string
  try {
    // `ignoreBOM` keeps a leading U+FEFF in the text, so the written bytes are
    // the downloaded bytes; the default would strip it and save a shorter file.
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return {
      kind: 'binary',
      fileId: args.fileId,
      name,
      mime,
      message: 'this file is binary; this version saves text files only. Use its Doca id to open it in Doca.',
    }
  }
  const target = explicit ?? await fs.resolve(relative)
  try {
    await fs.writeText(target, text)
  } catch (error) {
    if (error instanceof DocaToolError) throw error
    throw new DocaToolError(TRANSFER_ERROR_CODES.localWriteFailed, `writing the file failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
  return { kind: 'text', path: relative, name, size: bytes.byteLength, sha256 }
}
