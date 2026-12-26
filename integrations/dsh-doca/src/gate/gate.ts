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
 * Pure decision table:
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
    default: {
      const title = titleOf(input)
      return title !== undefined
        ? { zh: `「${title}」`, en: `“${title}”` }
        : { zh: call.tool, en: call.tool }
    }
  }
}

/** Paths named on an upload card before the list is elided. */
const CARD_PATH_LIMIT = 3
/** Longest single path kept verbatim on a card. */
const CARD_PATH_CHARS = 80

function pathList(paths: readonly string[]): { en: string; zh: string } {
  const shown = paths.slice(0, CARD_PATH_LIMIT).map(path => path.length > CARD_PATH_CHARS ? `${path.slice(0, CARD_PATH_CHARS - 1)}…` : path)
  const rest = paths.length - shown.length
  const en = shown.join(', ') + (rest > 0 ? `, … (+${rest} more)` : '')
  const zh = shown.join('、') + (rest > 0 ? `……（还有 ${rest} 个）` : '')
  return { en, zh }
}

/**
 * Card copy for the plugin's own transfer tools. These name what leaves the
 * machine or lands in the workspace, because the card is the only human
 * check before local bytes are uploaded or a file is written.
 */
function describeTransfer(call: DocaCall): GateDisplay | undefined {
  const input = call.input
  switch (call.tool) {
    case 'doca_put_files': {
      const paths = Array.isArray(input['paths']) ? input['paths'].filter((p): p is string => typeof p === 'string') : []
      if (paths.length === 0) {
        return {
          reason: 'Doca wants to upload local files to Doca',
          displayReason: { en: 'Doca wants to upload local files to Doca', zh: 'Doca 要把本地文件上传到 Doca' },
        }
      }
      const list = pathList(paths)
      const n = paths.length
      return {
        reason: `Doca wants to upload ${n} local file${n === 1 ? '' : 's'} to Doca: ${list.en}`,
        displayReason: {
          en: `Doca wants to upload ${n} local file${n === 1 ? '' : 's'} to Doca: ${list.en}`,
          zh: `Doca 要把 ${n} 个本地文件上传到 Doca：${list.zh}`,
        },
      }
    }
    case 'doca_get_file': {
      const path = typeof input['path'] === 'string' && input['path'] !== '' ? input['path'] : undefined
      return {
        reason: `Doca wants to save a file from Doca into the workspace${path === undefined ? '' : `: ${path}`}`,
        displayReason: {
          en: `Doca wants to save a file from Doca into the workspace${path === undefined ? '' : `: ${path}`}`,
          zh: `Doca 要把一个 Doca 文件保存到工作区${path === undefined ? '' : `：${path}`}`,
        },
      }
    }
    default:
      return undefined
  }
}

/** Only display a well-formed target ID. Never echo comment text or a thread stamp. */
function describeReview(call: DocaCall): GateDisplay | undefined {
  const target = (key: string) => {
    const id = call.input[key]
    return typeof id === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/iu.test(id) ? ` (${id})` : ''
  }
  const card = (en: string, zh: string) => ({ reason: en, displayReason: { en, zh } })
  switch (call.tool) {
    case 'comment_create':
      return card(
        `Doca wants to post a comment on the document${target('resourceId')}. This may notify others.`,
        `Doca 要在文档${target('resourceId')} 中发表评论，可能会通知其他人。`,
      )
    case 'comment_reply':
      return card(
        `Doca wants to reply to a discussion${target('rootId')}. This may notify others.`,
        `Doca 要回复讨论${target('rootId')}，可能会通知其他人。`,
      )
    case 'comment_resolve':
      return card(`Doca wants to resolve the discussion${target('rootId')}`, `Doca 要将讨论${target('rootId')} 标为已解决`)
    case 'comment_reopen':
      return card(`Doca wants to reopen the discussion${target('rootId')}`, `Doca 要重新打开讨论${target('rootId')}`)
    case 'notification_mark_read':
      return card(`Doca wants to mark the notification${target('notificationId')} as read`, `Doca 要将通知${target('notificationId')} 标为已读`)
  }
}

/**
 * Card copy for the DSH approval prompt, localized at the card layer by
 * displayReason's locale map. The English line is the source copy.
 */
export function describe(requirement: ConfirmationRequirement, call: DocaCall): GateDisplay {
  const specific = describeTransfer(call) ?? describeReview(call)
  if (specific !== undefined) return specific
  const target = describeTarget(call)
  if (requirement === 'move' && call.tool === 'file_manage' && call.input['action'] === 'copy') {
    return {
      reason: `Doca wants to copy ${target.en}`,
      displayReason: { en: `Doca wants to copy ${target.en}`, zh: `Doca 要复制${target.zh}` },
    }
  }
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
