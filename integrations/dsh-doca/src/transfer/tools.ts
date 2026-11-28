import { putFiles, getFile, MAX_FILE_BYTES, CHUNK_BYTES, type TransferDeps } from './transfer.js'

function textBlock(text: string): { type: 'text'; text: string } {
  return { type: 'text', text }
}

/**
 * Tool definitions in DSH's defineTool shape (name/description/parameters/
 * output.{schema,render}/execute). Registration is the host entry's job.
 */
export function transferToolDefinitions(deps: TransferDeps) {
  return [
    {
      name: 'doca_put_files',
      description:
        'Upload local files from the session workspace into Doca. Files over 20 MiB are rejected before upload; each file is verified by SHA-256. Returns the saved files with their Doca ids and any failures with reasons.',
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
      timeoutMs: 600_000,
      execute: async (args: unknown, exec: { signal: AbortSignal }) => {
        const input = args as { paths?: unknown; folderId?: unknown }
        const paths = Array.isArray(input.paths) ? input.paths.filter((p): p is string => typeof p === 'string') : []
        if (paths.length === 0) throw new Error('doca_put_files requires at least one path')
        return await putFiles(deps, { paths, ...(typeof input.folderId === 'string' ? { folderId: input.folderId } : {}) }, exec.signal)
      },
    },
    {
      name: 'doca_get_file',
      description:
        'Save one Doca file into the session workspace. The bytes are checksum-verified against Doca. Text files are written as UTF-8; binary files (PDF, images) cannot be written by this version and are reported with their Doca id instead.',
      parameters: {
        type: 'object',
        properties: {
          fileId: { type: 'string', description: 'Doca file id' },
          path: {
            type: 'string',
            description: `Workspace-relative destination path; defaults to the file's own name`,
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
      timeoutMs: 600_000,
      execute: async (args: unknown, exec: { signal: AbortSignal }) => {
        const input = args as { fileId?: unknown; path?: unknown }
        if (typeof input.fileId !== 'string' || input.fileId === '') throw new Error('doca_get_file requires fileId')
        return await getFile(deps, { fileId: input.fileId, ...(typeof input.path === 'string' ? { path: input.path } : {}) }, exec.signal)
      },
    },
  ]
}

export { MAX_FILE_BYTES, CHUNK_BYTES }
