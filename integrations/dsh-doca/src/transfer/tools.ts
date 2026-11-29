import type { ToolRunContext } from '../dsh-types.js'
import type { DocaWire } from '../wire/types.js'
import type { ContextPool } from '../contexts/contexts.js'
import { DocaToolError, getFile, putFiles, TRANSFER_ERROR_CODES, transferScopeOf, type LocalFsPort, type TransferDeps } from './transfer.js'

function textBlock(text: string): { type: 'text'; text: string } {
  return { type: 'text', text }
}

/** Host log levels the transfer tools use: outcomes at info, refusals at warn. */
export type TransferLog = (level: 'info' | 'warn', message: string) => void

export interface TransferToolOptions {
  /** The live connection, resolved per execution and probed when not ready; undefined while Doca is not connected. */
  connection(): Promise<{ wire: DocaWire; pool: ContextPool } | undefined>
  /** The filesystem port bound to one execution's session workspace. */
  sessionFs(exec: ToolRunContext): Promise<LocalFsPort>
  /** Workspace-relative directory for downloads without an explicit path; empty for the workspace root. */
  downloadDir: string
  /**
   * Time budget the tool enforces itself: the execution runs under
   * `AbortSignal.any([exec.signal, AbortSignal.timeout(timeoutMs)])`, so a
   * transfer that exceeds it fails as DOCA_TIMEOUT. DSH validates but does
   * not enforce `timeoutMs` for native tools.
   */
  timeoutMs: number
  log?: TransferLog
}

async function depsFor(options: TransferToolOptions, exec: ToolRunContext): Promise<TransferDeps> {
  const connection = await options.connection()
  if (connection === undefined) {
    throw new DocaToolError(TRANSFER_ERROR_CODES.notConfigured, 'Doca is not connected; connect a Doca site before transferring files')
  }
  const fs = await options.sessionFs(exec)
  return { ...connection, fs, scope: transferScopeOf(exec.agent), downloadDir: options.downloadDir }
}

/** The execution under its own deadline: the caller's cancellation stays as it is, the budget adds a `TimeoutError` reason. */
function underBudget(exec: ToolRunContext, timeoutMs: number): ToolRunContext {
  return { ...exec, signal: AbortSignal.any([exec.signal, AbortSignal.timeout(timeoutMs)]) }
}

/** Model-controlled strings enter the log JSON-quoted, so a newline in a path cannot forge a log line. */
function quoted(value: unknown): string {
  return JSON.stringify(value) ?? String(value)
}

/**
 * Tool definitions in DSH's defineTool shape (name/description/parameters/
 * output.{schema,render}/execute). Registration is the host entry's job; the
 * definitions are registered once and bind their connection per execution,
 * so the tools survive connection changes and failed probes.
 */
export function transferToolDefinitions(options: TransferToolOptions) {
  const log = options.log ?? (() => {})
  const downloadHint = options.downloadDir === ''
    ? 'the workspace root'
    : options.downloadDir
  return [
    {
      name: 'doca_put_files',
      description:
        'Upload local files from the session workspace into Doca. Paths are workspace-relative: absolute, home-prefixed and parent-escaping paths are rejected. Files over 20 MiB are rejected before upload; each file is verified by SHA-256. Returns the saved files with their Doca ids and any failures with reasons.',
      parameters: {
        type: 'object',
        properties: {
          paths: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1,
            description: 'Workspace-relative paths of the files to upload',
          },
          folderId: {
            type: 'string',
            description: 'Doca folder id to save into; omit for the user’s file root',
          },
        },
        required: ['paths'],
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            saved: { type: 'array' },
            failed: { type: 'array' },
          },
        },
        render(_args: unknown, value: unknown) {
          const result = value as { saved?: unknown[]; failed?: unknown[] }
          const saved = result.saved?.length ?? 0
          const failed = result.failed?.length ?? 0
          return [textBlock(`Uploaded ${saved} file(s) to Doca${failed > 0 ? `; ${failed} failed` : ''}.`)]
        },
      },
      timeoutMs: options.timeoutMs,
      async execute(args: unknown, exec: ToolRunContext) {
        const input = args as { paths?: unknown; folderId?: unknown }
        const paths = Array.isArray(input.paths) ? input.paths.filter((p): p is string => typeof p === 'string') : []
        if (paths.length === 0) throw new Error('doca_put_files requires at least one path')
        const run = underBudget(exec, options.timeoutMs)
        const deps = await depsFor(options, run)
        log('info', `doca_put_files: uploading ${paths.length} file(s)`)
        const result = await putFiles(deps, { paths, ...(typeof input.folderId === 'string' ? { folderId: input.folderId } : {}) }, run.signal)
        const refused = result.failed.map(failure => `${quoted(failure.path)}: ${failure.code ?? 'failed'}`).join(', ')
        log(result.failed.length === 0 ? 'info' : 'warn', `doca_put_files: saved ${result.saved.length}, failed ${result.failed.length}${refused === '' ? '' : ` (${refused})`}`)
        return result
      },
    },
    {
      name: 'doca_get_file',
      description:
        'Save one Doca file into the session workspace. The bytes are checksum-verified against Doca. Text files are written as UTF-8 and never replace an existing file (pass a new path instead); binary files (PDF, images) cannot be written by this version and are reported with their Doca id instead.',
      parameters: {
        type: 'object',
        properties: {
          fileId: { type: 'string', description: 'Doca file id' },
          path: {
            type: 'string',
            description: `Workspace-relative destination path; defaults to the file's own name under ${downloadHint}`,
          },
        },
        required: ['fileId'],
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            kind: { type: 'string' },
            path: { type: 'string' },
            fileId: { type: 'string' },
            message: { type: 'string' },
          },
        },
        render(_args: unknown, value: unknown) {
          const result = value as { kind?: string; path?: string; message?: string }
          if (result.kind === 'binary') return [textBlock(result.message ?? 'Binary file; not written.')]
          return [textBlock(`Saved ${result.path ?? 'the file'} into the workspace.`)]
        },
      },
      timeoutMs: options.timeoutMs,
      async execute(args: unknown, exec: ToolRunContext) {
        const input = args as { fileId?: unknown; path?: unknown }
        if (typeof input.fileId !== 'string' || input.fileId === '') throw new Error('doca_get_file requires fileId')
        const run = underBudget(exec, options.timeoutMs)
        const deps = await depsFor(options, run)
        log('info', `doca_get_file: downloading ${quoted(input.fileId)}`)
        const result = await getFile(deps, { fileId: input.fileId, ...(typeof input.path === 'string' ? { path: input.path } : {}) }, run.signal)
        log('info', result.kind === 'text' ? `doca_get_file: saved ${quoted(result.path)}` : `doca_get_file: ${quoted(input.fileId)} is binary; not written`)
        return result
      },
    },
  ]
}
