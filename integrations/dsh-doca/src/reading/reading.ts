import type { DocaWire, WireResult } from '../wire/types.js'
import { ContextPool, newRequestId } from '../contexts/contexts.js'

export type SearchEngine = 'keyword' | 'ai'

export interface SearchHit {
  resourceId: string
  title: string
  format: string
  snippet: string
}

export interface SearchPage {
  hits: SearchHit[]
  engine: SearchEngine
  notice?: string
}

/** Doca's per-format outline, kept verbatim for the client to interpret. */
export interface DocumentOutline {
  raw: unknown
}

export interface DocumentView {
  resourceId: string
  title: string
  format: string
  visibility: string
  version?: number
  editedAt?: string
  outline: DocumentOutline
  /** Fully concatenated content: native JSON string for rich/sheet/deck/board, raw Markdown for md. */
  content: string
  characterCount: number
  truncated: boolean
}

export interface ImageContent {
  mimeType: string
  base64: string
}

export interface ReadingOptions {
  /** Doca pages content at 16,000 chars; stop stitching beyond this total. */
  maxChars?: number
}

const CONTENT_PAGE_LIMIT = 16_000
const DEFAULT_MAX_CHARS = 2_000_000

/**
 * UI-facing reads over the plugin's own wire: search, full documents, canvas
 * snapshots. Every method shares the caller scope's execution context via the
 * pool; failures surface as DocaWireError-shaped results.
 */
export class Reading {
  private readonly maxChars: number

  constructor(
    private readonly wire: DocaWire,
    private readonly pool: ContextPool,
    opts: ReadingOptions = {},
  ) {
    this.maxChars = opts.maxChars ?? DEFAULT_MAX_CHARS
  }

  async search(scope: string, query: string, signal?: AbortSignal): Promise<WireResult<SearchPage>> {
    return await this.pool.run(
      scope,
      async (contextId) =>
        await this.wire.call(
          {
            tool: 'knowledge_search',
            input: { query, mode: 'auto', offset: 0 },
            contextId,
            requestId: newRequestId(),
          },
          signal,
        ),
      signal,
    ).then((result) => {
      if (!result.ok) return result
      const value = result.value as Record<string, unknown>
      const items = Array.isArray(value['items']) ? value['items'] : []
      const hits: SearchHit[] = []
      for (const item of items) {
        if (typeof item !== 'object' || item === null) continue
        const record = item as Record<string, unknown>
        const id = record['id']
        if (typeof id !== 'string' || id === '') continue
        hits.push({
          resourceId: id,
          title: typeof record['title'] === 'string' ? record['title'] : '',
          format: typeof record['format'] === 'string' ? record['format'] : '',
          snippet: typeof record['snippet'] === 'string' ? record['snippet'] : '',
        })
      }
      const mode = value['mode']
      const engine: SearchEngine = mode === 'ai' ? 'ai' : 'keyword'
      const notice = typeof value['notice'] === 'string' ? value['notice'] : undefined
      return { ok: true, value: { hits, engine, ...(notice !== undefined ? { notice } : {}) } }
    })
  }

  async document(scope: string, resourceId: string, signal?: AbortSignal): Promise<WireResult<DocumentView>> {
    const outlineResult = await this.pool.run(
      scope,
      async (contextId) =>
        await this.wire.call(
          { tool: 'document_read', input: { resourceId, view: 'outline' }, contextId, requestId: newRequestId() },
          signal,
        ),
      signal,
    )
    if (!outlineResult.ok) return outlineResult
    const outlineValue = asRecord(outlineResult.value)
    if (outlineValue['exists'] === false) return { ok: false, error: { kind: 'not-found', message: 'Doca document is unavailable' } }
    const resource = asRecord(outlineValue['resource'])

    const contentResult = await this.readAllContent(scope, resourceId, signal)
    if (!contentResult.ok) return contentResult

    return {
      ok: true,
      value: {
        resourceId: typeof resource['id'] === 'string' ? resource['id'] : resourceId,
        title: typeof resource['title'] === 'string' ? resource['title'] : '',
        format: typeof resource['format'] === 'string' ? resource['format'] : '',
        visibility: typeof resource['visibility'] === 'string' ? resource['visibility'] : '',
        ...(typeof resource['version'] === 'number' ? { version: resource['version'] } : {}),
        ...(typeof resource['updated_at'] === 'string' ? { editedAt: resource['updated_at'] } : {}),
        outline: { raw: outlineValue['outline'] ?? null },
        content: contentResult.value.content,
        characterCount: contentResult.value.characterCount,
        truncated: contentResult.value.truncated,
      },
    }
  }

  async canvasImage(scope: string, resourceId: string, signal?: AbortSignal): Promise<WireResult<ImageContent>> {
    const result = await this.pool.run(
      scope,
      async (contextId) =>
        await this.wire.call(
          { tool: 'canvas_view', input: { resourceId }, contextId, requestId: newRequestId() },
          signal,
        ),
      signal,
    )
    if (!result.ok) return result
    const image = findImage(result.value)
    if (image === undefined) {
      return { ok: false, error: { kind: 'protocol', message: 'canvas_view returned no image block' } }
    }
    return { ok: true, value: image }
  }

  /** Stitch every content page in order; stop at the char cap and mark truncated. */
  private async readAllContent(
    scope: string,
    resourceId: string,
    signal?: AbortSignal,
  ): Promise<WireResult<{ content: string; characterCount: number; truncated: boolean }>> {
    let content = ''
    let truncated = false
    let offset: number | null = 0
    while (offset !== null) {
      const page = await this.pool.run(
        scope,
        async (contextId) =>
          await this.wire.call(
            {
              tool: 'document_read',
              input: { resourceId, view: 'content', offset, limit: CONTENT_PAGE_LIMIT },
              contextId,
              requestId: newRequestId(),
            },
            signal,
          ),
        signal,
      )
      if (!page.ok) return page
      const value = page.value as Record<string, unknown>
      const chunk = typeof value['content'] === 'string' ? value['content'] : ''
      if (content.length + chunk.length > this.maxChars) {
        truncated = true
        break
      }
      content += chunk
      offset = typeof value['nextOffset'] === 'number' ? value['nextOffset'] : null
    }
    return { ok: true, value: { content, characterCount: content.length, truncated } }
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

/** Find the first image block in a canvas_view payload (several possible shapes). */
function findImage(value: unknown): ImageContent | undefined {
  const visit = (node: unknown, depth: number): ImageContent | undefined => {
    if (depth > 4 || node === null || typeof node !== 'object') return undefined
    if (Array.isArray(node)) {
      for (const entry of node) {
        const found = visit(entry, depth + 1)
        if (found !== undefined) return found
      }
      return undefined
    }
    const record = node as Record<string, unknown>
    const data = record['data']
    if (typeof data === 'string' && data !== '') {
      const mimeType =
        typeof record['mimeType'] === 'string'
          ? record['mimeType']
          : typeof record['mime_type'] === 'string'
            ? record['mime_type']
            : 'image/png'
      return { mimeType, base64: data }
    }
    for (const child of Object.values(record)) {
      const found = visit(child, depth + 1)
      if (found !== undefined) return found
    }
    return undefined
  }
  return visit(value, 0)
}
