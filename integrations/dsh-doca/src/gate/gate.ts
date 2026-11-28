import type { DocaCall } from '../wire/types.js'
import { classifyCall, type OperationClass } from '../traits/classification.js'

export type ConfirmationMode = 'structural' | 'write' | 'none'

/**
 * What the gate wants the DSH approval flow to do for this call. Everything
 * except read/internal can be required; `modify` only under mode `write`.
 */
export type ConfirmationRequirement = 'modify' | 'create' | 'move' | 'delete' | 'access' | 'external' | 'unknown'

const REQUIREMENT_CLASSES: ReadonlySet<OperationClass> = new Set([
  'modify', 'create', 'move', 'delete', 'access', 'external', 'unknown',
])

/**
 * Pure decision table (design/LLD.md section 3.6):
 *
 * | class            | structural (default) | write | none |
 * | read, internal   | pass                 | pass  | pass |
 * | modify           | pass                 | ask   | pass |
 * | create/move/delete | ask                | ask   | pass |
 * | access/external/unknown | ask           | ask   | ask  |
 */
export function evaluate(cls: OperationClass, mode: ConfirmationMode): ConfirmationRequirement | undefined {
  if (cls === 'read' || cls === 'internal') return undefined
  if (cls === 'modify') return mode === 'write' ? 'modify' : undefined
  if (cls === 'create' || cls === 'move' || cls === 'delete') {
    return mode === 'none' ? undefined : cls
  }
  if (REQUIREMENT_CLASSES.has(cls)) return cls
  return 'unknown'
}

/** Evaluate directly from a call: classify, then decide. */
export function evaluateCall(call: DocaCall, mode: ConfirmationMode): ConfirmationRequirement | undefined {
  return evaluate(classifyCall(call.tool, call.input), mode)
}

export interface GateDisplay {
  reason: string
  displayReason: { en: string; zh: string }
}

interface Target {
  zh: string
  en: string
}

function countOf(input: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = input[key]
    if (Array.isArray(value)) return value.length
    if (typeof value === 'string' && value !== '') return 1
  }
  return undefined
}

function titleOf(input: Record<string, unknown>): string | undefined {
  for (const key of ['title', 'name', 'query']) {
    const value = input[key]
    if (typeof value === 'string' && value !== '') return value
  }
  return undefined
}

/** Best-effort human-readable target for the confirmation card. */
function describeTarget(call: DocaCall): Target {
  const input = call.input
  switch (call.tool) {
    case 'document_read':
    case 'document_exists':
    case 'canvas_view':
    case 'document_request_access': {
      const title = titleOf(input)
      return title !== undefined
        ? { zh: `「${title}」`, en: `“${title}”` }
        : { zh: '指定文档', en: 'the requested document' }
    }
    case 'document_create':
    case 'file_create': {
      const title = titleOf(input)
      return title !== undefined
        ? { zh: `「${title}」`, en: `“${title}”` }
        : { zh: '一篇新文档', en: 'a new document' }
    }
    case 'file_manage':
    case 'file_download': {
      const n = countOf(input, ['fileIds', 'fileId'])
      return n === undefined
        ? { zh: '指定文件', en: 'the requested files' }
        : n === 1
          ? { zh: '1 个文件', en: '1 file' }
          : { zh: `${n} 个文件`, en: `${n} files` }
    }
    case 'file_folder_manage': {
      const n = countOf(input, ['folderIds', 'folderId'])
      return n === undefined || n === 1
        ? { zh: '1 个文件夹', en: '1 folder' }
        : { zh: `${n} 个文件夹`, en: `${n} folders` }
    }
    case 'resource_manage': {
      const title = titleOf(input)
      return title !== undefined
        ? { zh: `「${title}」`, en: `“${title}”` }
        : { zh: '指定文档', en: 'the requested document' }
    }
    case 'secret_delete':
      return { zh: '1 个密码本条目', en: '1 credential entry' }
    case 'secret_write':
      return { zh: '密码本条目', en: 'a credential entry' }
    case 'http_request': {
      const method = typeof input['method'] === 'string' ? input['method'].toUpperCase() : 'GET'
      let host = ''
      const url = input['url']
      if (typeof url === 'string') {
        try {
          host = new URL(url).host
        } catch {
          host = url
        }
      }
      return { zh: `${method} ${host}`.trim(), en: `${method} ${host}`.trim() }
    }
    case 'doca_put_files': {
      const n = countOf(input, ['paths'])
      return n === undefined
        ? { zh: '本地文件', en: 'local files' }
        : { zh: `${n} 个本地文件`, en: `${n} local files` }
    }
    default: {
      const title = titleOf(input)
      return title !== undefined
        ? { zh: `「${title}」`, en: `“${title}”` }
        : { zh: call.tool, en: call.tool }
    }
  }
}

/**
 * Card copy for the DSH approval prompt, localized at the card layer by
 * displayReason's locale map. The English line is the source copy.
 */
export function describe(requirement: ConfirmationRequirement, call: DocaCall): GateDisplay {
  const target = describeTarget(call)
  switch (requirement) {
    case 'delete':
      return {
        reason: `Doca wants to delete ${target.en}`,
        displayReason: { en: `Doca wants to delete ${target.en}`, zh: `Doca 要删除${target.zh}` },
      }
    case 'move':
      return {
        reason: `Doca wants to rename or move ${target.en}`,
        displayReason: { en: `Doca wants to rename or move ${target.en}`, zh: `Doca 要重命名或移动${target.zh}` },
      }
    case 'create':
      return {
        reason: `Doca wants to create ${target.en}`,
        displayReason: { en: `Doca wants to create ${target.en}`, zh: `Doca 要新建${target.zh}` },
      }
    case 'modify':
      return {
        reason: `Doca wants to modify ${target.en}`,
        displayReason: { en: `Doca wants to modify ${target.en}`, zh: `Doca 要修改${target.zh}` },
      }
    case 'access': {
      const title = titleOf(call.input) ?? ''
      return {
        reason: `Doca wants to request access to “${title}”`,
        displayReason: { en: `Doca wants to request access to “${title}”`, zh: `Doca 要申请「${title}」的阅读权限` },
      }
    }
    case 'external': {
      const t = describeTarget({ ...call, tool: 'http_request' })
      return {
        reason: `DSH wants to call an external API through Doca: ${t.en}`,
        displayReason: { en: `DSH wants to call an external API through Doca: ${t.en}`, zh: `DSH 要通过 Doca 请求一个外部接口：${t.zh}` },
      }
    }
    case 'unknown':
      return {
        reason: `DSH wants to run ${call.tool} through Doca; the plugin does not know this operation`,
        displayReason: {
          en: `DSH wants to run ${call.tool} through Doca; the plugin does not know this operation`,
          zh: `DSH 要通过 Doca 执行 ${call.tool}，插件不了解这个操作`,
        },
      }
  }
}
