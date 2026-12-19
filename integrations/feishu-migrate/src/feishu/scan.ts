import { CONFIG } from "../config.js";
import {
  FeishuApiError,
  FeishuSheetExportError,
  type FeishuClient,
} from "./client.js";

export interface ScanItem {
  token: string;
  parentToken: string | null;
  level: number;
  type: string;
  title: string;
  url?: string;
  supported: boolean;
  reason?: string;
  hasChildren: boolean;
}

export interface ScanResult {
  root: {
    token: string;
    type: string;
    title: string;
    spaceId?: string;
    nodeToken?: string;
  };
  items: ScanItem[];
  unsupportedItems: {
    token: string;
    title: string;
    type: string;
    parentToken: string | null;
    url?: string;
    /** Why this node is not migrated (Base/board/other). */
    reason?: string;
  }[];
  summary: {
    total: number;
    supported: number;
    unsupported: number;
    truncated: boolean;
  };
}

const SUPPORTED = new Set(["docx", "sheet"]);
const WIKI_URL = /\/wiki\/([A-Za-z0-9_-]{1,200})/;
const DOCX_URL = /\/docx\/([A-Za-z0-9_-]{1,200})/;
const SHEETS_URL = /\/sheets\/([A-Za-z0-9_-]{1,200})/;
const BASE_URL = /\/base\/([A-Za-z0-9_-]{1,200})/;
const BOARD_URL = /\/board\/([A-Za-z0-9_-]{1,200})/;

function rootTypeOf(
  kind: "wiki" | "docx" | "sheet" | "base" | "board" | "unknown",
): string {
  if (kind === "sheet") return "sheet";
  if (kind === "base") return "bitable";
  if (kind === "board") return "board";
  return "docx";
}

export function parseSource(source: string): {
  token: string;
  origin?: string;
  kind: "wiki" | "docx" | "sheet" | "base" | "board" | "unknown";
} {
  const value = source.trim();
  if (!/^https?:\/\//i.test(value)) {
    return { token: value, kind: "unknown" };
  }
  const url = new URL(value);
  const wiki = WIKI_URL.exec(url.pathname);
  if (wiki?.[1]) return { token: wiki[1], origin: url.origin, kind: "wiki" };
  const docx = DOCX_URL.exec(url.pathname);
  if (docx?.[1]) return { token: docx[1], origin: url.origin, kind: "docx" };
  const sheets = SHEETS_URL.exec(url.pathname);
  if (sheets?.[1])
    return { token: sheets[1], origin: url.origin, kind: "sheet" };
  const base = BASE_URL.exec(url.pathname);
  if (base?.[1]) return { token: base[1], origin: url.origin, kind: "base" };
  const board = BOARD_URL.exec(url.pathname);
  if (board?.[1])
    return { token: board[1], origin: url.origin, kind: "board" };
  throw new FeishuApiError(-1, "无法识别的飞书链接", 400);
}

export async function scanFeishuSource(
  client: FeishuClient,
  input: {
    source: string;
    includeChildren: boolean;
    /** Kept for API compatibility; the walker follows the full tree. */
    maxDepth?: number;
    maxItems?: number;
  },
): Promise<ScanResult> {
  const parsed = parseSource(input.source);

  let root: ScanResult["root"];
  let rootNode:
    | {
        spaceId: string;
        nodeToken: string;
        objToken: string;
        objType: string;
        title: string;
        hasChild: boolean;
      }
    | undefined;
  try {
    const node = await client.getWikiNode(parsed.token);
    rootNode = node;
    root = {
      token: node.objToken,
      type: node.objType,
      title: node.title || node.objToken,
      spaceId: node.spaceId,
      nodeToken: node.nodeToken,
    };
  } catch (error) {
    if (parsed.kind === "wiki" || (error instanceof FeishuApiError && error.status === 401))
      throw error instanceof Error ? error : new Error(String(error));
    let title = parsed.token;
    let type = rootTypeOf(parsed.kind);
    // A bare token has no URL hint. Probe the sheets API so a standalone
    // spreadsheet token is not misclassified as a docx.
    if (parsed.kind === "sheet" || parsed.kind === "unknown") {
      try {
        const meta = await client.getSpreadsheetMeta(parsed.token);
        title = meta.title?.trim() || title;
        type = "sheet";
      } catch (error) {
        // Keep the token/type when metadata is unavailable. A detected Base
        // token must stay visible as unsupported instead of looking like docx.
        if (
          error instanceof FeishuSheetExportError &&
          error.diagnostics.detectedType === "bitable"
        )
          type = "bitable";
      }
    }
    root = { token: parsed.token, type, title };
  }

  const items: ScanItem[] = [];
  const unsupportedItems: {
    token: string;
    title: string;
    type: string;
    parentToken: string | null;
    url?: string;
    reason?: string;
  }[] = [];
  let unsupported = 0;
  let truncated = false;
  const seen = new Set<string>();
  const visitedNodes = new Set<string>();
  const queue: {
    parentToken: string | null;
    level: number;
    spaceId?: string;
    nodeToken?: string;
    objToken: string;
    objType: string;
    title: string;
    hasChild: boolean;
  }[] = [];

  if (rootNode) {
    queue.push({
      parentToken: null,
      level: 0,
      spaceId: rootNode.spaceId,
      nodeToken: rootNode.nodeToken,
      objToken: rootNode.objToken,
      objType: rootNode.objType,
      title: rootNode.title,
      hasChild: rootNode.hasChild,
    });
  } else {
    queue.push({
      parentToken: null,
      level: 0,
      objToken: parsed.token,
      objType: root.type,
      title: root.title || parsed.token,
      hasChild: false,
    });
  }

  const linkFor = (
    token: string,
    nodeToken: string | undefined,
    objType: string,
  ) => {
    if (!parsed.origin) return undefined;
    if (nodeToken) return `${parsed.origin}/wiki/${nodeToken}`;
    const path =
      objType === "sheet"
        ? "sheets"
        : objType === "bitable"
          ? "base"
          : objType === "board"
            ? "board"
            : objType === "mindnote"
              ? "mindnotes"
              : "docx";
    return `${parsed.origin}/${path}/${token}`;
  };
  const unsupportedReason = (objType: string): string => {
    if (objType === "bitable") return "Doca 没有多维表格形态，仅记录原标题和原链接";
    if (objType === "board") return "独立画板节点仅记录原标题和原链接，文档内画板按图片迁移";
    if (objType === "file") return "云空间文件不在文档迁移范围内，仅记录原链接";
    return `暂不支持 ${objType} 类型，仅记录原标题和原链接`;
  };

  type ScanNode = (typeof queue)[number];
  type ChildResult = {
    children?: Awaited<ReturnType<FeishuClient["listWikiChildren"]>>;
    error?: unknown;
  };
  const childFetches = new Map<string, Promise<ChildResult>>();
  const fetchQueue: { node: ScanNode; key: string; resolve: (result: ChildResult) => void }[] = [];
  const queuedFetches = new Set<string>();
  let fetchQueueIndex = 0;
  let inflight = 0;
  const nodeKey = (node: ScanNode): string | undefined =>
    node.spaceId && node.nodeToken ? `${node.spaceId}:${node.nodeToken}` : undefined;
  const childNode = (
    parent: ScanNode,
    child: Awaited<ReturnType<FeishuClient["listWikiChildren"]>>[number],
  ): ScanNode => {
    const supported = SUPPORTED.has(parent.objType);
    return {
      parentToken: supported ? parent.objToken : parent.parentToken,
      level: supported ? parent.level + 1 : parent.level,
      spaceId: parent.spaceId,
      nodeToken: child.nodeToken,
      objToken: child.objToken,
      objType: child.objType,
      title: child.title,
      hasChild: child.hasChild,
    };
  };
  const drainFetches = () => {
    while (inflight < CONFIG.scanConcurrency && fetchQueueIndex < fetchQueue.length) {
      const task = fetchQueue[fetchQueueIndex++]!;
      queuedFetches.delete(task.key);
      inflight += 1;
      void client
        .listWikiChildren(task.node.spaceId!, task.node.nodeToken!)
        .then((children) => {
          task.resolve({ children });
          // Pipeline descendants immediately. Main-loop item order still follows
          // the BFS queue, so this only starts network work earlier.
          for (const child of children)
            enqueueFetch(childNode(task.node, child));
        })
        .catch((error) => task.resolve({ error }))
        .finally(() => {
          inflight -= 1;
          drainFetches();
        });
    }
  };
  const enqueueFetch = (node: ScanNode) => {
    if (
      !input.includeChildren ||
      !node.hasChild ||
      !node.spaceId ||
      !node.nodeToken
    )
      return;
    const key = `${node.spaceId}:${node.nodeToken}`;
    if (childFetches.has(key) || queuedFetches.has(key)) return;
    queuedFetches.add(key);
    const promise = new Promise<ChildResult>((resolve) => {
      fetchQueue.push({ node, key, resolve });
    });
    childFetches.set(key, promise);
    drainFetches();
  };

  for (let index = 0; index < queue.length; index += 1) {
    const node = queue[index]!;
    enqueueFetch(node);
    if (node.spaceId && node.nodeToken) {
      const key = `${node.spaceId}:${node.nodeToken}`;
      if (visitedNodes.has(key)) continue;
      visitedNodes.add(key);
    }
    const title = node.title || node.objToken;
    const supported = SUPPORTED.has(node.objType);
    if (!supported) {
      unsupported += 1;
      const url = linkFor(node.objToken, node.nodeToken, node.objType);
      unsupportedItems.push({
        token: node.objToken,
        title,
        type: node.objType,
        parentToken: node.parentToken,
        ...(url ? { url } : {}),
        reason: unsupportedReason(node.objType),
      });
    }
    if (supported && !seen.has(node.objToken)) {
      seen.add(node.objToken);
      const url = linkFor(node.objToken, node.nodeToken, node.objType);
      items.push({
        token: node.objToken,
        parentToken: node.parentToken,
        level: node.level,
        type: node.objType,
        title,
        ...(url ? { url } : {}),
        supported: true,
        hasChildren: node.hasChild,
      });
    }
    if (!input.includeChildren) continue;
    if (!node.hasChild) continue;
    if (!node.spaceId || !node.nodeToken) {
      truncated = true;
      continue;
    }
    const key = nodeKey(node);
    const fetched = key ? await childFetches.get(key) : undefined;
    if (!fetched || fetched.error) {
      if (fetched?.error instanceof FeishuApiError && fetched.error.status === 401)
        throw fetched.error;
      truncated = true;
      continue;
    }
    const children = fetched.children ?? [];
    if (children.truncated) truncated = true;
    for (const child of children) {
      if (seen.has(child.objToken)) continue;
      const childScanNode = childNode(node, child);
      enqueueFetch(childScanNode);
      queue.push(childScanNode);
    }
  }

  return {
    root,
    items,
    unsupportedItems,
    summary: {
      total: items.length + unsupported,
      supported: items.length,
      unsupported,
      truncated,
    },
  };
}
