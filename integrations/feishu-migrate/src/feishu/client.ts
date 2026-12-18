import { CONFIG } from "../config.js";
import type {
  CommentBundle,
  FeishuBlock,
  FeishuComment,
  FeishuCommentReply,
} from "../types.js";

export interface FeishuClientOptions {
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  maxRetries?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Optional user token used only for contact name lookup. */
  contactAccessToken?: string;
  /** User token retried when the app/tenant token is rejected for resource access. */
  fallbackAccessToken?: string;
}

export class FeishuApiError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "FeishuApiError";
  }
}

type WikiChildNode = {
  nodeToken: string;
  objToken: string;
  objType: string;
  title: string;
  hasChild: boolean;
};
type WikiChildren = WikiChildNode[] & { truncated?: boolean };

function retryAfterMs(response: Response): number | undefined {
  const raw = response.headers.get("retry-after");
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined;
}

/** Why a standalone spreadsheet export could not run. */
export type SheetExportErrorCode =
  | "TOKEN_INVALID"
  | "TOKEN_TYPE_INVALID"
  | "EXPORT_PARAM_INVALID"
  | "EXPORT_FORBIDDEN"
  | "EXPORT_TASK_FAILED";

/** Diagnostic payload safe to persist: never contains the full token. */
export interface SheetExportDiagnostics {
  readonly code: SheetExportErrorCode;
  /** First six characters of the token; the rest is never recorded. */
  readonly tokenPrefix: string;
  readonly tokenLength: number;
  readonly endpoint?: string;
  readonly httpStatus?: number;
  readonly feishuCode?: number;
  readonly feishuMessage?: string;
  readonly spreadsheetTitle?: string;
  readonly detectedType?: string;
  readonly sourceUrl?: string;
  readonly requestFields?: readonly string[];
  readonly hint?: string;
}

export class FeishuSheetExportError extends FeishuApiError {
  constructor(
    readonly exportCode: SheetExportErrorCode,
    message: string,
    readonly diagnostics: SheetExportDiagnostics,
    status?: number,
  ) {
    super(diagnostics.feishuCode ?? -1, message, status);
    this.name = "FeishuSheetExportError";
  }

  /** Token/type problems mean the source is not a migratable spreadsheet. */
  get unsupported(): boolean {
    return (
      this.exportCode === "TOKEN_INVALID" ||
      this.exportCode === "TOKEN_TYPE_INVALID"
    );
  }

  withSourceUrl(url: string | undefined): FeishuSheetExportError {
    if (!url) return this;
    return new FeishuSheetExportError(
      this.exportCode,
      `${this.message}（原地址：${url}）`,
      { ...this.diagnostics, sourceUrl: url },
      this.status,
    );
  }

  toJSON(): Record<string, unknown> {
    return {
      error: this.exportCode,
      message: this.message,
      status: this.status,
      diagnostics: this.diagnostics,
    };
  }

  withHint(hint: string): FeishuSheetExportError {
    return new FeishuSheetExportError(
      this.exportCode,
      `${this.message}；${hint}`,
      { ...this.diagnostics, hint },
      this.status,
    );
  }
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const MAX_DOWNLOAD_BYTES = CONFIG.maxDownloadBytes;
const APP_RATE_LIMIT_CODE = 99991400;
const TOKEN_EXPIRED_CODES = new Set([99991661, 99991663, 99991664, 99991668]);
const FORBIDDEN_CODES = new Set([99991672, 99991673, 99991679]);
const SPREADSHEET_TOKEN = /^[A-Za-z0-9_-]{1,200}$/;
const SHEETS_META_PATH = "/open-apis/sheets/v3/spreadsheets";
const EXPORT_TASK_PATH = "/open-apis/drive/v1/export_tasks";
const DRIVE_DOC_TYPES = ["wiki", "docx", "bitable", "doc", "mindnote", "file"];

function sheetColumnName(column: number): string {
  let value = Math.max(1, column);
  let name = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

/** Only the leading six characters may ever leave the client. */
export function tokenHint(token: string): string {
  return token.trim().slice(0, 6);
}

function nextPage(
  hasMore: boolean | undefined,
  cursor: string | undefined,
  seen: Set<string>,
  isLast: boolean,
): string {
  if (!hasMore) return "";
  if (!cursor || seen.has(cursor) || isLast)
    throw new FeishuApiError(-1, "飞书分页没有完整返回", 422);
  seen.add(cursor);
  return cursor;
}

async function boundedBytes(
  response: Response,
  limit: number,
): Promise<Uint8Array> {
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel().catch(() => {});
    throw new FeishuApiError(-1, "飞书素材超过大小限制", 413);
  }
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => {});
        throw new FeishuApiError(-1, "飞书素材超过大小限制", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

/** Bounded concurrency for independent Feishu requests. */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      for (;;) {
        const index = next++;
        if (index >= items.length) return;
        results[index] = await work(items[index]!);
      }
    },
  );
  await Promise.all(runners);
  return results;
}

export class FeishuClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly nameCache = new Map<string, string>();
  private readonly contactClient?: FeishuClient;
  private readonly fallbackClient?: FeishuClient;
  private contactAuthFailed = false;

  constructor(
    private readonly accessToken: string,
    options: FeishuClientOptions = {},
  ) {
    this.baseUrl = options.baseUrl ?? "https://open.feishu.cn";
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.maxRetries = options.maxRetries ?? 3;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.sleep = options.sleep ?? defaultSleep;
    if (options.contactAccessToken && options.contactAccessToken !== accessToken)
      this.contactClient = new FeishuClient(options.contactAccessToken, {
        baseUrl: this.baseUrl,
        fetch: this.fetchImpl,
        maxRetries: this.maxRetries,
        timeoutMs: this.timeoutMs,
        sleep: this.sleep,
      });
    if (options.fallbackAccessToken && options.fallbackAccessToken !== accessToken)
      this.fallbackClient = new FeishuClient(options.fallbackAccessToken, {
        baseUrl: this.baseUrl,
        fetch: this.fetchImpl,
        maxRetries: this.maxRetries,
        timeoutMs: this.timeoutMs,
        sleep: this.sleep,
      });
  }

  private async request(
    path: string,
    query: Record<string, string | number> = {},
    init: RequestInit = {},
  ): Promise<unknown> {
    const url = new URL(path, this.baseUrl);
    for (const [key, value] of Object.entries(query))
      url.searchParams.set(key, String(value));

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          ...init,
          headers: {
            ...(init.body ? { "Content-Type": "application/json" } : {}),
            ...(init.headers as Record<string, string> | undefined),
            Authorization: `Bearer ${this.accessToken}`,
          },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (error) {
        lastError = error;
        if (
          error instanceof FeishuApiError &&
          error.status &&
          error.status < 500 &&
          error.status !== 429
        )
          throw error;
        if (attempt < this.maxRetries) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw error instanceof Error ? error : new Error(String(error));
      }

      const wait = response.status === 429 ? retryAfterMs(response) : undefined;
      if (
        (response.status === 429 || response.status >= 500) &&
        attempt < this.maxRetries
      ) {
        // Do not hold the worker for a long Retry-After; keep the value on the
        // final error so the worker can schedule the item instead.
        await this.sleep(Math.min(wait ?? 1000 * 2 ** attempt, 5_000));
        continue;
      }

      let payload: { code?: number; msg?: string; data?: unknown };
      try {
        payload = (await response.json()) as typeof payload;
      } catch {
        throw new FeishuApiError(
          -1,
          `invalid JSON response: HTTP ${response.status}`,
          response.status,
        );
      }
      if (payload.code !== 0) {
        const code = payload.code ?? -1;
        if (
          this.fallbackClient &&
          [400, 401, 403].includes(response.status)
        )
          return this.fallbackClient.request(path, query, init);
        if (TOKEN_EXPIRED_CODES.has(code)) {
          throw new FeishuApiError(code, "飞书凭证已失效", 401);
        }
        if (code === APP_RATE_LIMIT_CODE && attempt < this.maxRetries) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new FeishuApiError(
          code,
          payload.msg ?? "Feishu API error",
          response.status,
          wait,
        );
      }
      return payload.data;
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  async verifyToken(): Promise<{ name?: string; openId?: string }> {
    const data = (await this.request("/open-apis/authen/v1/user_info")) as {
      name?: string;
      open_id?: string;
    };
    return {
      ...(data.name ? { name: data.name } : {}),
      ...(data.open_id ? { openId: data.open_id } : {}),
    };
  }

  /** Verifies that the current token can read at least one contact user. */
  async probeContact(limit = 1): Promise<{ count: number; names: string[] }> {
    const data = (await this.request("/open-apis/contact/v3/users", {
      department_id: 0,
      page_size: Math.min(Math.max(limit, 1), 10),
      user_id_type: "open_id",
    })) as {
      items?: { name?: string }[];
      has_more?: boolean;
    };
    const items = Array.isArray(data.items) ? data.items : [];
    return {
      count: items.length,
      names: items
        .map((item) => item.name?.trim())
        .filter((name): name is string => !!name),
    };
  }

  async getWikiNode(token: string): Promise<{
    spaceId: string;
    nodeToken: string;
    objToken: string;
    objType: string;
    title: string;
    hasChild: boolean;
  }> {
    let current = token;
    for (let hop = 0; hop < 5; hop += 1) {
      const data = (await this.request(
        "/open-apis/wiki/v2/spaces/get_node",
        { token: current },
      )) as {
        node?: {
          space_id?: string;
          node_token?: string;
          obj_token?: string;
          obj_type?: string;
          title?: string;
          has_child?: boolean;
          node_type?: string;
          origin_node_token?: string;
        };
      };
      const node = data.node;
      if (!node) throw new FeishuApiError(-1, "无法解析飞书 wiki 节点", 404);
      if (node.node_type === "shortcut" && node.origin_node_token) {
        current = node.origin_node_token;
        continue;
      }
      if (!node.space_id || !node.obj_token)
        throw new FeishuApiError(-1, "无法解析飞书 wiki 节点", 404);
      return {
        spaceId: node.space_id,
        nodeToken: node.node_token ?? "",
        objToken: node.obj_token,
        objType: node.obj_type ?? "docx",
        title: node.title ?? "",
        hasChild: node.has_child === true,
      };
    }
    throw new FeishuApiError(-1, "飞书 wiki 快捷方式层级过深", 400);
  }

  async listWikiChildren(
    spaceId: string,
    parentNodeToken: string,
  ): Promise<WikiChildren> {
    const nodes: WikiChildren = [];
    let pageToken = "";
    const cursors = new Set<string>();
    for (let page = 0; page < 100; page += 1) {
      let data: {
        items?: {
          node_token?: string;
          obj_token?: string;
          obj_type?: string;
          title?: string;
          has_child?: boolean;
        }[];
        has_more?: boolean;
        page_token?: string;
      };
      try {
        data = (await this.request(
          `/open-apis/wiki/v2/spaces/${encodeURIComponent(spaceId)}/nodes`,
          {
            parent_node_token: parentNodeToken,
            page_size: 50,
            ...(pageToken ? { page_token: pageToken } : {}),
          },
        )) as typeof data;
      } catch (error) {
        if (error instanceof FeishuApiError && error.status === 401) throw error;
        nodes.truncated = true;
        return nodes;
      }
      for (const node of data.items ?? []) {
        if (!node.obj_token) continue;
        nodes.push({
          nodeToken: node.node_token ?? "",
          objToken: node.obj_token,
          objType: node.obj_type ?? "docx",
          title: node.title ?? "未命名",
          hasChild: node.has_child === true,
        });
      }
      if (!data.has_more) return nodes;
      const next = data.page_token;
      if (!next || cursors.has(next) || page === 99) {
        nodes.truncated = true;
        return nodes;
      }
      cursors.add(next);
      pageToken = next;
    }
    nodes.truncated = true;
    return nodes;
  }

  private sheetError(
    code: SheetExportErrorCode,
    message: string,
    token: string,
    diagnostics: Partial<SheetExportDiagnostics> = {},
    status?: number,
  ): FeishuSheetExportError {
    const details: SheetExportDiagnostics = {
      code,
      tokenPrefix: tokenHint(token),
      tokenLength: token.trim().length,
      ...diagnostics,
    };
    return new FeishuSheetExportError(
      code,
      message,
      details,
      status ?? details.httpStatus,
    );
  }

  /** Asks the sheets API whether the token is a readable spreadsheet. */
  private async validateSpreadsheetToken(
    token: string,
  ): Promise<{ title?: string }> {
    const endpoint = `GET ${SHEETS_META_PATH}/:token`;
    let data: { spreadsheet?: { title?: string; token?: string } };
    try {
      data = (await this.request(
        `${SHEETS_META_PATH}/${encodeURIComponent(token)}`,
      )) as typeof data;
    } catch (error) {
      if (!(error instanceof FeishuApiError)) throw error;
      if (error.status === 401) throw error;
      const base = {
        endpoint,
        httpStatus: error.status,
        feishuCode: error.code,
        feishuMessage: error.message,
      };
      if (error.status === 403 || FORBIDDEN_CODES.has(error.code))
        throw this.sheetError(
          "EXPORT_FORBIDDEN",
          `飞书拒绝读取表格元数据（HTTP ${error.status ?? "?"}）：${error.message}；token ${tokenHint(token)}…`,
          token,
          {
            ...base,
            hint: "迁移账号缺少该表格或所在文件夹的读取/导出权限",
          },
          error.status,
        );
      const detected = await this.detectDriveType(token);
      const detectedBase = {
        ...base,
        ...(detected ? { detectedType: detected } : {}),
      };
      if (detected && detected !== "sheet")
        throw this.sheetError(
          "TOKEN_TYPE_INVALID",
          `不支持的飞书对象：不是独立电子表格（实际类型 ${detected}），token ${tokenHint(token)}…`,
          token,
          {
            ...detectedBase,
            hint: "wiki 节点请使用 obj_token；多维表格/画板不支持走表格导出",
          },
          error.status,
        );
      throw this.sheetError(
        "TOKEN_INVALID",
        `飞书没有找到独立电子表格：token ${tokenHint(token)}…（HTTP ${error.status ?? "?"}：${error.message}）`,
        token,
        {
          ...detectedBase,
          hint: "请确认 token 来自 /sheets/<token> 且当前账号可读",
        },
        error.status,
      );
    }
    if (!data?.spreadsheet)
      throw this.sheetError(
        "TOKEN_INVALID",
        `飞书没有返回表格元数据：token ${tokenHint(token)}…`,
        token,
        { endpoint, hint: "该 token 不是可读的独立电子表格" },
      );
    return data.spreadsheet;
  }

  /** Best-effort lookup of the real drive object type, only on failure. */
  private async detectDriveType(token: string): Promise<string | undefined> {
    for (const docType of DRIVE_DOC_TYPES) {
      try {
        const data = (await this.request(
          "/open-apis/drive/v1/metas/batch_query",
          {},
          {
            method: "POST",
            body: JSON.stringify({
              request_docs: [{ doc_token: token, doc_type: docType }],
            }),
          },
        )) as { metas?: { doc_type?: string }[] };
        const meta = data.metas?.[0];
        if (meta) return meta.doc_type ?? docType;
      } catch {
        // Wrong doc_type / no scope: keep probing the remaining types.
      }
    }
    return undefined;
  }

  /** Export-task body following the public drive export contract. */
  private exportTaskBody(token: string): Record<string, string> {
    return { file_extension: "xlsx", type: "sheet", token };
  }

  private exportTaskFailure(
    token: string,
    spreadsheet: { title?: string },
    error: FeishuApiError,
    context: "create" | "status" | "download",
  ): FeishuSheetExportError {
    const endpoint =
      context === "create"
        ? `POST ${EXPORT_TASK_PATH}`
        : context === "status"
          ? `GET ${EXPORT_TASK_PATH}/:ticket`
          : `GET ${EXPORT_TASK_PATH}/file/:file_token/download`;
    const fields = Object.keys(this.exportTaskBody(token));
    const base = {
      endpoint,
      httpStatus: error.status,
      feishuCode: error.code,
      feishuMessage: error.message,
      ...(spreadsheet.title ? { spreadsheetTitle: spreadsheet.title } : {}),
      requestFields: fields,
    };
    if (error.status === 403 || FORBIDDEN_CODES.has(error.code))
      return this.sheetError(
        "EXPORT_FORBIDDEN",
        `飞书拒绝导出表格（HTTP ${error.status ?? "?"}）：${error.message}`,
        token,
        { ...base, hint: "确认账号有该表格的导出权限，且不是仅可预览的共享链接" },
        error.status,
      );
    if (context === "create" && (error.status === 400 || error.status === 422))
      return this.sheetError(
        "EXPORT_PARAM_INVALID",
        `飞书导出参数被拒绝（HTTP ${error.status}，code ${error.code}）：${error.message}；表格 ${spreadsheet.title ?? "未知"}；字段 ${fields.join(",")}，token ${tokenHint(token)}…`,
        token,
        {
          ...base,
          hint: "field validation failed 通常表示 token 不是该 type 的独立对象，或 sub_id 不属于该表格",
        },
        error.status,
      );
    return this.sheetError(
      "EXPORT_TASK_FAILED",
      `飞书导出任务失败（${endpoint}，HTTP ${error.status ?? "?"}，code ${error.code}）：${error.message}`,
      token,
      base,
      error.status,
    );
  }

  /** Public metadata lookup for standalone sheet URLs (title fallback). */
  async getSpreadsheetMeta(
    token: string,
  ): Promise<{ title?: string; token?: string }> {
    return this.validateSpreadsheetToken(token.trim());
  }

  /** Resolve a Docx embedded sheet without guessing token or ID lengths. */
  private async getEmbeddedSheetMeta(token: string): Promise<{
    workbookToken: string;
    title: string;
    sheetId: string;
    rowCount: number;
    columnCount: number;
    merges: {
      startRowIndex: number;
      endRowIndex: number;
      startColumnIndex: number;
      endColumnIndex: number;
    }[];
  }> {
    const clean = token.trim();
    const separator = clean.lastIndexOf("_");
    const workbookToken = clean.slice(0, separator);
    const sheetId = clean.slice(separator + 1);
    if (
      separator <= 0 ||
      !SPREADSHEET_TOKEN.test(workbookToken) ||
      !SPREADSHEET_TOKEN.test(sheetId)
    )
      throw new FeishuApiError(-1, "内嵌表格缺少有效的工作簿或工作表 ID", 422);
    const data = (await this.request(
      `${SHEETS_META_PATH}/${encodeURIComponent(workbookToken)}/sheets/${encodeURIComponent(sheetId)}`,
    )) as {
      sheet?: {
        sheet_id?: string;
        title?: string;
        grid_properties?: { row_count?: number; column_count?: number };
        merges?: {
          start_row_index?: number;
          end_row_index?: number;
          start_column_index?: number;
          end_column_index?: number;
        }[];
      };
    };
    const sheet = data?.sheet;
    if (sheet?.sheet_id !== sheetId || typeof sheet.title !== "string" || !sheet.title.trim())
      throw new FeishuApiError(-1, "无法确认内嵌表格对应的工作表", 422);
    return {
      workbookToken,
      title: sheet.title,
      sheetId,
      rowCount: Math.max(0, Number(sheet.grid_properties?.row_count ?? 0)),
      columnCount: Math.max(0, Number(sheet.grid_properties?.column_count ?? 0)),
      merges: (sheet.merges ?? []).flatMap((merge) => {
        const startRowIndex = Number(merge.start_row_index ?? -1);
        const endRowIndex = Number(merge.end_row_index ?? -1);
        const startColumnIndex = Number(merge.start_column_index ?? -1);
        const endColumnIndex = Number(merge.end_column_index ?? -1);
        return startRowIndex >= 0 && endRowIndex >= startRowIndex &&
          startColumnIndex >= 0 && endColumnIndex >= startColumnIndex
          ? [{ startRowIndex, endRowIndex, startColumnIndex, endColumnIndex }]
          : [];
      }),
    };
  }

  /** Kept for the existing export-based paths; returns token and title only. */
  async getEmbeddedSheet(token: string): Promise<{
    workbookToken: string;
    title: string;
  }> {
    const meta = await this.getEmbeddedSheetMeta(token);
    return { workbookToken: meta.workbookToken, title: meta.title };
  }

  /**
   * Reads one embedded worksheet as formatted cell values. This is the inline
   * table path: no XLSX export task or temporary standalone spreadsheet.
   */
  async getEmbeddedSheetTable(token: string): Promise<{
    title: string;
    values: unknown[][];
    merges: {
      startRowIndex: number;
      endRowIndex: number;
      startColumnIndex: number;
      endColumnIndex: number;
    }[];
  }> {
    const sheet = await this.getEmbeddedSheetMeta(token);
    if (sheet.rowCount <= 0 || sheet.columnCount <= 0)
      return { title: sheet.title, values: [], merges: [] };
    const range = `${sheet.sheetId}!A1:${sheetColumnName(sheet.columnCount)}${sheet.rowCount}`;
    const data = (await this.request(
      `/open-apis/sheets/v2/spreadsheets/${encodeURIComponent(sheet.workbookToken)}/values/${encodeURIComponent(range)}`,
      { valueRenderOption: "ToString" },
    )) as { valueRange?: { values?: unknown[][] } };
    const values = Array.isArray(data?.valueRange?.values)
      ? data.valueRange.values
      : [];
    return { title: sheet.title, values, merges: sheet.merges };
  }

  /**
   * Exports one standalone spreadsheet as xlsx.
   *
   * The token is validated through the sheets metadata API first, so a wiki
   * node token or a non-sheet token is reported as TOKEN_TYPE_INVALID before
   * the export task can answer a generic "field validation failed".
   *
   * Real wiki-hosted spreadsheets can reject `obj_token` in export_tasks with
   * 1069914 / HTTP 400 ("field validation failed"). When a wiki node token is
   * available, the export is retried once with it; the last error wins.
   */
  async exportSheet(
    token: string,
    wikiToken?: string,
    subId?: string,
  ): Promise<Uint8Array> {
    const clean = token.trim();
    if (subId !== undefined)
      throw this.sheetError("EXPORT_PARAM_INVALID", "XLSX 仅支持导出整个飞书工作簿", clean);
    try {
      return await this.exportSheetAttempt(clean, { validate: true });
    } catch (error) {
      if (!(error instanceof FeishuSheetExportError)) throw error;
      const wiki = wikiToken?.trim();
      if (!wiki || wiki === clean || !this.shouldRetryWithWikiToken(error))
        throw error;
      if (!SPREADSHEET_TOKEN.test(wiki)) throw error;
      try {
        // The sheets metadata API may not accept a wiki node token, so the
        // fallback goes straight to the export task.
        return await this.exportSheetAttempt(wiki, {
          validate: false,
        });
      } catch (fallback) {
        if (fallback instanceof FeishuSheetExportError)
          throw fallback.withHint(
            `已分别用 obj_token ${tokenHint(clean)}… 与 wiki token ${tokenHint(wiki)}… 尝试导出，均失败`,
          );
        throw fallback;
      }
    }
  }

  private shouldRetryWithWikiToken(error: FeishuSheetExportError): boolean {
    const { httpStatus, feishuCode, feishuMessage } = error.diagnostics;
    return (
      feishuCode === 1069914 ||
      httpStatus === 400 ||
      httpStatus === 404 ||
      /field validation failed/i.test(feishuMessage ?? "")
    );
  }

  private async exportSheetAttempt(
    fileToken: string,
    options: { validate: boolean },
  ): Promise<Uint8Array> {
    if (!fileToken)
      throw this.sheetError("TOKEN_INVALID", "飞书表格 token 为空", fileToken, {
        hint: "请提供 /sheets/<token> 中的 spreadsheet token",
      });
    if (!SPREADSHEET_TOKEN.test(fileToken))
      throw this.sheetError(
        "TOKEN_INVALID",
        `飞书表格 token 格式无效（${tokenHint(fileToken)}…，长度 ${fileToken.length}）`,
        fileToken,
        { hint: "请传 spreadsheet token，不要传完整 URL 或带路径的 wiki 地址" },
      );
    const spreadsheet = options.validate
      ? await this.validateSpreadsheetToken(fileToken)
      : {};
    const title = spreadsheet.title;
    const body = this.exportTaskBody(fileToken);
    let created: { ticket?: string };
    try {
      created = (await this.request(EXPORT_TASK_PATH, {}, {
        method: "POST",
        body: JSON.stringify(body),
      })) as typeof created;
    } catch (error) {
      if (!(error instanceof FeishuApiError)) throw error;
      if (error.status === 401) throw error;
      throw this.exportTaskFailure(fileToken, spreadsheet, error, "create");
    }
    if (!created.ticket)
      throw this.sheetError(
        "EXPORT_TASK_FAILED",
        "飞书未返回导出任务 ticket",
        fileToken,
        {
          endpoint: `POST ${EXPORT_TASK_PATH}`,
          requestFields: Object.keys(body),
          ...(title ? { spreadsheetTitle: title } : {}),
        },
        502,
      );

    for (let attempt = 0; attempt < 60; attempt += 1) {
      let status: {
        result?: {
          job_status?: number;
          file_token?: string;
          job_error_msg?: string;
        };
      };
      try {
        status = (await this.request(
          `${EXPORT_TASK_PATH}/${encodeURIComponent(created.ticket)}`,
          { token: fileToken },
        )) as typeof status;
      } catch (error) {
        if (!(error instanceof FeishuApiError)) throw error;
        if (error.status === 401) throw error;
        throw this.exportTaskFailure(fileToken, spreadsheet, error, "status");
      }
      const job = status.result;
      if (job?.job_status === 0) {
        if (!job.file_token)
          throw this.sheetError(
            "EXPORT_TASK_FAILED",
            "飞书导出完成但缺少文件 token",
            fileToken,
            {
              endpoint: `GET ${EXPORT_TASK_PATH}/:ticket`,
              ...(title ? { spreadsheetTitle: title } : {}),
            },
            502,
          );
        try {
          const downloaded = await this.downloadBinary(
            `${EXPORT_TASK_PATH}/file/${encodeURIComponent(job.file_token)}/download`,
            CONFIG.maxDownloadBytes,
          );
          return downloaded.bytes;
        } catch (error) {
          if (!(error instanceof FeishuApiError)) throw error;
          if (error.status === 401) throw error;
          throw this.exportTaskFailure(
            fileToken,
            spreadsheet,
            error,
            "download",
          );
        }
      }
      if (
        job?.job_status !== undefined &&
        job.job_status !== 1 &&
        job.job_status !== 2
      )
        throw this.sheetError(
          "EXPORT_TASK_FAILED",
          `飞书导出失败：${job.job_error_msg ?? `job_status ${job.job_status}`}`,
          fileToken,
          {
            endpoint: `GET ${EXPORT_TASK_PATH}/:ticket`,
            ...(title ? { spreadsheetTitle: title } : {}),
          },
          502,
        );
      await this.sleep(1000);
    }
    throw this.sheetError(
      "EXPORT_TASK_FAILED",
      "飞书导出超时（120 秒）",
      fileToken,
      {
        endpoint: `GET ${EXPORT_TASK_PATH}/:ticket`,
        ...(title ? { spreadsheetTitle: title } : {}),
      },
      504,
    );
  }

  async listBlocks(documentId: string): Promise<FeishuBlock[]> {
    const blocks: FeishuBlock[] = [];
    let pageToken = "";
    const cursors = new Set<string>();
    for (let page = 0; page < 200; page += 1) {
      const data = (await this.request(
        `/open-apis/docx/v1/documents/${encodeURIComponent(documentId)}/blocks`,
        {
          page_size: 500,
          document_revision_id: -1,
          ...(pageToken ? { page_token: pageToken } : {}),
        },
      )) as { items?: FeishuBlock[]; has_more?: boolean; page_token?: string };
      blocks.push(...(data.items ?? []));
      pageToken = nextPage(
        data.has_more,
        data.page_token,
        cursors,
        page === 199,
      );
      if (!pageToken) break;
    }
    return blocks;
  }

  async listReplies(
    documentId: string,
    commentId: string,
  ): Promise<FeishuCommentReply[]> {
    const replies: FeishuCommentReply[] = [];
    let pageToken = "";
    const cursors = new Set<string>();
    for (let page = 0; page < 100; page += 1) {
      const data = (await this.request(
        `/open-apis/drive/v1/files/${encodeURIComponent(documentId)}/comments/${encodeURIComponent(commentId)}/replies`,
        {
          file_type: "docx",
          page_size: 50,
          ...(pageToken ? { page_token: pageToken } : {}),
        },
      )) as {
        items?: FeishuCommentReply[];
        has_more?: boolean;
        page_token?: string;
      };
      replies.push(...(data.items ?? []));
      pageToken = nextPage(
        data.has_more,
        data.page_token,
        cursors,
        page === 99,
      );
      if (!pageToken) break;
    }
    return replies;
  }

  async listComments(
    documentId: string,
    fileType = "docx",
  ): Promise<CommentBundle> {
    const seen = new Map<string, FeishuComment>();
    // The API filters by whole/solved; querying the four combinations in
    // parallel keeps per-document latency close to one pagination run.
    const combinations = await Promise.all(
      [false, true].flatMap((isWhole) =>
        [false, true].map(async (isSolved) => {
          const items: FeishuComment[] = [];
          let pageToken = "";
          const cursors = new Set<string>();
          for (let page = 0; page < 200; page += 1) {
            const data = (await this.request(
              `/open-apis/drive/v1/files/${encodeURIComponent(documentId)}/comments`,
              {
                file_type: fileType,
                page_size: 50,
                is_whole: String(isWhole),
                is_solved: String(isSolved),
                ...(pageToken ? { page_token: pageToken } : {}),
              },
            )) as {
              items?: FeishuComment[];
              has_more?: boolean;
              page_token?: string;
            };
            items.push(...(data.items ?? []));
            pageToken = nextPage(
              data.has_more,
              data.page_token,
              cursors,
              page === 199,
            );
            if (!pageToken) break;
          }
          return items;
        }),
      ),
    );
    for (const comment of combinations.flat())
      if (comment?.comment_id) seen.set(comment.comment_id, comment);

    const all = [...seen.values()];
    let incompleteReplyThreads = 0;
    await mapLimit(all, 2, async (comment) => {
      try {
        const loaded = await this.listReplies(documentId, comment.comment_id);
        if (loaded.length > 0) comment.reply_list = { replies: loaded };
      } catch {
        incompleteReplyThreads += 1;
      }
    });
    return {
      whole: all.filter((comment) => comment.is_whole === true),
      partial: all.filter((comment) => comment.is_whole !== true),
      ...(incompleteReplyThreads ? { incompleteReplyThreads } : {}),
    };
  }

  async getFileNames(
    tokens: readonly string[],
  ): Promise<Record<string, string>> {
    if (tokens.length === 0) return {};
    try {
      const data = (await this.request(
        "/open-apis/drive/v1/metas/batch_query",
        { user_id_type: "open_id" },
        {
          method: "POST",
          body: JSON.stringify({
            request_docs: tokens.map((token) => ({
              doc_token: token,
              doc_type: "file",
            })),
          }),
        },
      )) as { metas?: { doc_token?: string; title?: string }[] };
      const names: Record<string, string> = {};
      for (const meta of data.metas ?? []) {
        if (meta.doc_token && meta.title) names[meta.doc_token] = meta.title;
      }
      return names;
    } catch {
      return {};
    }
  }

  private async getUserNameFromPrimary(openId: string): Promise<string | undefined> {
    const cached = this.nameCache.get(openId);
    if (cached) return cached;
    const data = (await this.request(`/open-apis/contact/v3/users/${openId}`, {
      user_id_type: "open_id",
    })) as { user?: { name?: string } };
    const name = data.user?.name?.trim();
    if (name) this.nameCache.set(openId, name);
    return name;
  }

  async getUserName(openId: string): Promise<string | undefined> {
    const cached = this.nameCache.get(openId);
    if (cached) return cached;
    if (this.contactClient && !this.contactAuthFailed) {
      try {
        return await this.contactClient.getUserName(openId);
      } catch (error) {
        if (
          !(error instanceof FeishuApiError) ||
          ![401, 403].includes(error.status ?? 0)
        )
          throw error;
        // Disable the optional contact token for this document after the
        // first auth rejection instead of retrying it for every person.
        this.contactAuthFailed = true;
      }
    }
    return this.getUserNameFromPrimary(openId);
  }

  async resolveNamesDetailed(
    openIds: readonly string[],
  ): Promise<{ names: Record<string, string>; missing: string[] }> {
    const names: Record<string, string> = {};
    const missing: string[] = [];
    const unique = [...new Set(openIds)].filter(Boolean);
    const resolved = await mapLimit(unique, 2, async (openId) => {
      try {
        return { openId, name: await this.getUserName(openId) };
      } catch (error) {
        // Transient network, auth and rate-limit failures must reach the worker
        // as retryable errors; only a genuinely missing user may block the job.
        if (error instanceof FeishuApiError) {
          if (
            error.status === 401 ||
            error.status === 429 ||
            (error.status ?? 0) >= 500
          )
            throw error;
          return { openId, name: undefined };
        }
        throw error;
      }
    });
    for (const { openId, name } of resolved) {
      if (name) names[openId] = name;
      else missing.push(openId);
    }
    return { names, missing };
  }

  async resolveNames(
    openIds: readonly string[],
  ): Promise<Record<string, string>> {
    return (await this.resolveNamesDetailed(openIds)).names;
  }

  private async downloadBinary(
    path: string,
    limit = MAX_DOWNLOAD_BYTES,
  ): Promise<{ bytes: Uint8Array; contentType: string }> {
    const url = new URL(path, this.baseUrl);
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      try {
        const response = await this.fetchImpl(url, {
          headers: { Authorization: `Bearer ${this.accessToken}` },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (!response.ok) {
          if (
            this.fallbackClient &&
            [400, 401, 403].includes(response.status)
          )
            return this.fallbackClient.downloadBinary(path, limit);
          if (
            (response.status === 429 || response.status >= 500) &&
            attempt < this.maxRetries
          ) {
            await this.sleep(1000 * 2 ** attempt);
            continue;
          }
          throw new FeishuApiError(
            -1,
            `download failed: HTTP ${response.status}`,
            response.status,
            response.status === 429 ? retryAfterMs(response) : undefined,
          );
        }
        return {
          bytes: await boundedBytes(response, limit),
          contentType:
            response.headers.get("content-type") ?? "application/octet-stream",
        };
      } catch (error) {
        lastError = error;
        if (
          error instanceof FeishuApiError &&
          error.status &&
          error.status < 500 &&
          error.status !== 429
        )
          throw error;
        if (attempt < this.maxRetries) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  async downloadBoard(
    token: string,
    limit = MAX_DOWNLOAD_BYTES,
  ): Promise<{ bytes: Uint8Array; contentType: string }> {
    return this.downloadBinary(
      `/open-apis/board/v1/whiteboards/${encodeURIComponent(token)}/download_as_image`,
      limit,
    );
  }

  async downloadMedia(
    token: string,
    limit = MAX_DOWNLOAD_BYTES,
  ): Promise<{ bytes: Uint8Array; contentType: string }> {
    try {
      return await this.downloadMediaInner(token, limit);
    } catch (error) {
      if (error instanceof FeishuApiError)
        throw new FeishuApiError(
          error.code,
          `素材下载失败：${token.slice(0, 6)}…（HTTP ${error.status ?? "?"}${
            this.fallbackClient ? "；已尝试 user token 回退" : ""
          }）`,
          error.status,
          error.retryAfterMs,
        );
      throw error;
    }
  }

  private async downloadMediaInner(
    token: string,
    limit = MAX_DOWNLOAD_BYTES,
  ): Promise<{ bytes: Uint8Array; contentType: string }> {
    try {
      return await this.downloadBinary(
        `/open-apis/drive/v1/medias/${encodeURIComponent(token)}/download`,
        limit,
      );
    } catch (error) {
      // Some image/file tokens are only exposed through a temporary download
      // URL (the direct media endpoint returns 400). Try that before failing
      // the whole document.
      if (
        !(error instanceof FeishuApiError) ||
        (error.status !== 400 && error.status !== 403)
      )
        throw error;
      const data = (await this.request(
        "/open-apis/drive/v1/medias/batch_get_tmp_download_url",
        { file_tokens: token },
      )) as {
        tmp_download_urls?: { file_token?: string; tmp_download_url?: string }[];
      };
      const url = data.tmp_download_urls?.find(
        (item) => item.file_token === token,
      )?.tmp_download_url;
      if (!url) {
        if (this.fallbackClient && [400, 401, 403].includes(error.status ?? 0))
          return this.fallbackClient.downloadMedia(token, limit);
        throw new FeishuApiError(
          -1,
          `素材下载失败：${token.slice(0, 6)}…（${error.status}）`,
          error.status,
        );
      }
      // The temporary URL is pre-signed; sending an Authorization header can
      // make object storage reject it.
      const response = await this.fetchImpl(url, {
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) {
        if (
          this.fallbackClient &&
          [400, 401, 403].includes(response.status)
        )
          return this.fallbackClient.downloadMedia(token, limit);
        throw new FeishuApiError(
          -1,
          `素材临时链接下载失败：HTTP ${response.status}`,
          response.status,
        );
      }
      return {
        bytes: await boundedBytes(response, limit),
        contentType:
          response.headers.get("content-type") ?? "application/octet-stream",
      };
    }
  }
}
