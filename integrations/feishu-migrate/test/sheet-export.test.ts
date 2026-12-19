import { describe, expect, it, vi } from "vitest";
import {
  FeishuClient,
  FeishuSheetExportError,
} from "../src/feishu/client.js";

interface Call {
  method: string;
  path: string;
  body?: Record<string, unknown>;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function clientWith(handler: (call: Call) => unknown): {
  client: FeishuClient;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = input instanceof URL ? input : new URL(String(input));
    const call: Call = {
      method: init?.method ?? "GET",
      path: url.pathname,
      ...(typeof init?.body === "string"
        ? { body: JSON.parse(init.body) as Record<string, unknown> }
        : {}),
    };
    calls.push(call);
    const payload = handler(call);
    if (payload instanceof Response) return payload;
    return jsonResponse(payload);
  });
  return {
    client: new FeishuClient("token", {
      fetch: fetchMock as unknown as typeof globalThis.fetch,
      sleep: async () => {},
    }),
    calls,
  };
}

const OBJ_TOKEN = "AMknsvAe6hS9votwsM9c94VZnFD";
const WIKI_TOKEN = "Ury1wsmjCiuocIkdUxkcR3Ffnr6";

const SHEETS_META = `/open-apis/sheets/v3/spreadsheets/${OBJ_TOKEN}`;

function exportSuccess(call: Call): unknown {
  if (call.path === SHEETS_META)
    return {
      code: 0,
      msg: "ok",
      data: { spreadsheet: { title: "测试表", token: OBJ_TOKEN } },
    };
  if (
    call.path === "/open-apis/drive/v1/export_tasks" &&
    call.method === "POST"
  )
    return { code: 0, msg: "ok", data: { ticket: "ticket-1" } };
  if (call.path === "/open-apis/drive/v1/export_tasks/ticket-1")
    return {
      code: 0,
      msg: "ok",
      data: { result: { job_status: 0, file_token: "file-1" } },
    };
  if (
    call.path ===
    "/open-apis/drive/v1/export_tasks/file/file-1/download"
  )
    return new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { "content-type": "application/vnd.ms-excel" },
    });
  throw new Error(`unexpected call ${call.method} ${call.path}`);
}

describe("FeishuClient.exportSheet", () => {
  it("validates the spreadsheet token, then exports with the official body", async () => {
    const { client, calls } = clientWith(exportSuccess);
    const bytes = await client.exportSheet(OBJ_TOKEN);
    expect([...bytes]).toEqual([1, 2, 3]);
    expect(calls[0]?.path).toBe(SHEETS_META);
    expect(calls[1]).toMatchObject({
      method: "POST",
      path: "/open-apis/drive/v1/export_tasks",
      body: { file_extension: "xlsx", type: "sheet", token: OBJ_TOKEN },
    });
  });

  it("reports TOKEN_INVALID without leaking the full token", async () => {
    const { client } = clientWith((call) => {
      if (call.path === SHEETS_META)
        return jsonResponse(
          { code: 1310213, msg: "spreadsheet not found" },
          404,
        );
      // drive meta probes find nothing
      return { code: 0, msg: "ok", data: { metas: [] } };
    });
    let caught: unknown;
    try {
      await client.exportSheet(OBJ_TOKEN);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(FeishuSheetExportError);
    const error = caught as FeishuSheetExportError;
    expect(error.exportCode).toBe("TOKEN_INVALID");
    expect(error.diagnostics.tokenPrefix).toBe(OBJ_TOKEN.slice(0, 6));
    expect(error.message).toContain(OBJ_TOKEN.slice(0, 6));
    expect(error.message).not.toContain(OBJ_TOKEN);
  });

  it("reports TOKEN_TYPE_INVALID when the token belongs to another type", async () => {
    const { client } = clientWith((call) => {
      if (call.path === SHEETS_META)
        return jsonResponse({ code: 1310213, msg: "not a spreadsheet" }, 404);
      const docType = String(
        (call.body as { request_docs?: { doc_type?: string }[] })
          ?.request_docs?.[0]?.doc_type ?? "",
      );
      return {
        code: 0,
        msg: "ok",
        data:
          docType === "docx"
            ? { metas: [{ doc_type: "docx", title: "普通文档" }] }
            : { metas: [] },
      };
    });
    await expect(client.exportSheet(OBJ_TOKEN)).rejects.toMatchObject({
      exportCode: "TOKEN_TYPE_INVALID",
      diagnostics: { detectedType: "docx" },
    });
  });

  it("reports EXPORT_FORBIDDEN when metadata is not readable", async () => {
    const { client } = clientWith((call) => {
      if (call.path === SHEETS_META)
        return jsonResponse({ code: 99991672, msg: "no permission" }, 403);
      throw new Error(`unexpected call ${call.path}`);
    });
    await expect(client.exportSheet(OBJ_TOKEN)).rejects.toMatchObject({
      exportCode: "EXPORT_FORBIDDEN",
      status: 403,
    });
  });

  it("keeps HTTP 400 field validation failures diagnosable", async () => {
    const { client } = clientWith((call) => {
      if (call.path === SHEETS_META)
        return {
          code: 0,
          msg: "ok",
          data: { spreadsheet: { title: "测试表" } },
        };
      if (call.path === "/open-apis/drive/v1/export_tasks")
        return jsonResponse(
          { code: 1061004, msg: "field validation failed" },
          400,
        );
      throw new Error(`unexpected call ${call.path}`);
    });
    let caught: unknown;
    try {
      await client.exportSheet(OBJ_TOKEN);
    } catch (error) {
      caught = error;
    }
    const error = caught as FeishuSheetExportError;
    expect(error).toBeInstanceOf(FeishuSheetExportError);
    expect(error.exportCode).toBe("EXPORT_PARAM_INVALID");
    expect(error.diagnostics).toMatchObject({
      httpStatus: 400,
      feishuCode: 1061004,
      feishuMessage: "field validation failed",
      spreadsheetTitle: "测试表",
      requestFields: ["file_extension", "type", "token"],
    });
    expect(error.message).toContain("field validation failed");
    expect(error.message).not.toContain(OBJ_TOKEN);
  });

  it("falls back to the wiki node token once and keeps the last error", async () => {
    const { client, calls } = clientWith((call) => {
      if (call.path === SHEETS_META)
        return {
          code: 0,
          msg: "ok",
          data: { spreadsheet: { title: "wiki 表格" } },
        };
      if (call.path === "/open-apis/drive/v1/export_tasks") {
        if (call.body?.token === OBJ_TOKEN) {
          return jsonResponse(
            { code: 1069914, msg: "file token invalid" },
            400,
          );
        }
        return { code: 0, msg: "ok", data: { ticket: "ticket-wiki" } };
      }
      if (call.path === "/open-apis/drive/v1/export_tasks/ticket-wiki")
        return {
          code: 0,
          msg: "ok",
          data: { result: { job_status: 0, file_token: "file-wiki" } },
        };
      if (
        call.path ===
        "/open-apis/drive/v1/export_tasks/file/file-wiki/download"
      )
        return new Response(new Uint8Array([9]), {
          status: 200,
          headers: { "content-type": "application/vnd.ms-excel" },
        });
      throw new Error(`unexpected call ${call.path}`);
    });

    const bytes = await client.exportSheet(OBJ_TOKEN, WIKI_TOKEN);
    expect([...bytes]).toEqual([9]);
    const createBodies = calls
      .filter((call) => call.path === "/open-apis/drive/v1/export_tasks")
      .map((call) => call.body);
    expect(createBodies).toHaveLength(2);
    expect(createBodies[1]?.token).toBe(WIKI_TOKEN);
    // The fallback goes straight to export; no second sheets metadata call.
    expect(calls.filter((call) => call.path === SHEETS_META)).toHaveLength(1);
  });

  it("reports the last error when the wiki fallback also fails", async () => {
    const { client } = clientWith((call) => {
      if (call.path === SHEETS_META)
        return {
          code: 0,
          msg: "ok",
          data: { spreadsheet: { title: "wiki 表格" } },
        };
      if (call.path === "/open-apis/drive/v1/export_tasks")
        return jsonResponse({ code: 1069914, msg: "file token invalid" }, 400);
      throw new Error(`unexpected call ${call.path}`);
    });
    let caught: unknown;
    try {
      await client.exportSheet(OBJ_TOKEN, WIKI_TOKEN);
    } catch (error) {
      caught = error;
    }
    const error = caught as FeishuSheetExportError;
    expect(error.exportCode).toBe("EXPORT_PARAM_INVALID");
    expect(error.message).toContain(WIKI_TOKEN.slice(0, 6));
    expect(error.message).not.toContain(WIKI_TOKEN);
    expect(error.diagnostics.hint).toContain("obj_token");
  });

  it("reports EXPORT_TASK_FAILED for a failed export job", async () => {
    const { client } = clientWith((call) => {
      if (call.path === SHEETS_META)
        return {
          code: 0,
          msg: "ok",
          data: { spreadsheet: { title: "测试表" } },
        };
      if (call.path === "/open-apis/drive/v1/export_tasks")
        return { code: 0, msg: "ok", data: { ticket: "ticket-2" } };
      if (call.path === "/open-apis/drive/v1/export_tasks/ticket-2")
        return {
          code: 0,
          msg: "ok",
          data: {
            result: { job_status: 3, job_error_msg: "内部错误" },
          },
        };
      throw new Error(`unexpected call ${call.path}`);
    });
    await expect(client.exportSheet(OBJ_TOKEN)).rejects.toMatchObject({
      exportCode: "EXPORT_TASK_FAILED",
      message: expect.stringContaining("内部错误"),
    });
  });

  it("rejects a malformed sub_id before calling Feishu", async () => {
    const { client, calls } = clientWith(exportSuccess);
    await expect(client.exportSheet(OBJ_TOKEN, undefined, "bad sub id")).rejects.toMatchObject({
      exportCode: "EXPORT_PARAM_INVALID",
    });
    expect(calls).toHaveLength(0);
  });

  it("reads an embedded sheet's cells and merges for an inline table", async () => {
    const sheetId = "mCna4V";
    const { client, calls } = clientWith((call) => {
      if (call.path === `${SHEETS_META}/sheets/${sheetId}`)
        return {
          code: 0,
          data: {
            sheet: {
              sheet_id: sheetId,
              title: "指定子表",
              grid_properties: { row_count: 2, column_count: 2 },
              merges: [
                {
                  start_row_index: 0,
                  end_row_index: 0,
                  start_column_index: 0,
                  end_column_index: 1,
                },
              ],
            },
          },
        };
      if (call.path.includes("/open-apis/sheets/v2/spreadsheets/"))
        return {
          code: 0,
          data: { valueRange: { values: [["编号", "内容"], ["1", "正文"]] } },
        };
      throw new Error(`unexpected call ${call.method} ${call.path}`);
    });
    const table = await client.getEmbeddedSheetTable(`${OBJ_TOKEN}_${sheetId}`);
    expect(table.title).toBe("指定子表");
    expect(table.values).toEqual([["编号", "内容"], ["1", "正文"]]);
    expect(table.merges).toEqual([
      {
        startRowIndex: 0,
        endRowIndex: 0,
        startColumnIndex: 0,
        endColumnIndex: 1,
      },
    ]);
    expect(calls.some((call) => call.path.includes("/values/"))).toBe(true);
  });

  it("resolves the exact embedded sheet and exports its workbook without sub_id", async () => {
    const sheetId = "mCna4V";
    const { client, calls } = clientWith((call) => {
      if (call.path === `${SHEETS_META}/sheets/${sheetId}`)
        return { code: 0, data: { sheet: { sheet_id: sheetId, title: "指定子表" } } };
      return exportSuccess(call);
    });
    const sheet = await client.getEmbeddedSheet(`${OBJ_TOKEN}_${sheetId}`);
    expect(sheet).toEqual({ workbookToken: OBJ_TOKEN, title: "指定子表" });
    await client.exportSheet(sheet.workbookToken);
    const create = calls.find((call) => call.path === "/open-apis/drive/v1/export_tasks");
    expect(create?.body).toEqual({ file_extension: "xlsx", type: "sheet", token: OBJ_TOKEN });
  });
})
