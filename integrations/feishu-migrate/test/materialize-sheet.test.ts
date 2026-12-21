import { describe, expect, it, vi } from "vitest";

vi.mock("../src/feishu/xlsx.js", () => ({
  sheetBytesToSnapshot: async () => ({
    snapshot: { version: 1, sheetOrder: ["s1"], sheets: { s1: { id: "s1" } } },
    warnings: [],
    commentCount: 2,
  }),
}));

import { feishuMaterializer } from "../src/feishu/materialize.js";
import {
  FeishuSheetExportError,
  type FeishuClient,
} from "../src/feishu/client.js";
import type { MigrationItem } from "../src/jobs/contracts.js";

const item: MigrationItem = {
  migrateItemId: "i1",
  migrateJobId: "j1",
  sourceObjectToken: "sheet-token",
  sourceObjectType: "sheet",
  sourceObjectTitle: "表格",
  status: "queued",
  retryCnt: 0,
};

describe("feishuMaterializer sheet", () => {
  it("exports a sheet and returns a spreadsheet snapshot", async () => {
    const exported: string[] = [];
    const client = {
      exportSheet: async (token: string) => {
        exported.push(token);
        return new Uint8Array([1, 2, 3]);
      },
    } as unknown as FeishuClient;
    const material = await feishuMaterializer(client, 20 * 1024 * 1024)(item);
    expect(exported).toEqual(["sheet-token"]);
    expect(material.format).toBe("spreadsheet");
    expect(material.content).toMatchObject({ sheetOrder: ["s1"] });
    expect(material.stats?.commentCnt).toBe(2);
  });

  it("passes the wiki node token for a wiki-hosted sheet", async () => {
    const calls: (string | undefined)[] = [];
    const client = {
      exportSheet: async (token: string, wikiToken?: string) => {
        calls.push(token, wikiToken);
        return new Uint8Array([1]);
      },
    } as unknown as FeishuClient;
    await feishuMaterializer(client, 20 * 1024 * 1024)({
      ...item,
      sourceUrl: "https://example.feishu.cn/wiki/WikiNodeToken123",
    });
    expect(calls).toEqual(["sheet-token", "WikiNodeToken123"]);
  });

  it("attaches the source URL when the token is not a spreadsheet", async () => {
    const error = new FeishuSheetExportError(
      "TOKEN_TYPE_INVALID",
      "飞书对象不是独立电子表格（实际类型 wiki）",
      {
        code: "TOKEN_TYPE_INVALID",
        tokenPrefix: "sheet-",
        tokenLength: 11,
        httpStatus: 404,
      },
      404,
    );
    const client = {
      exportSheet: async () => {
        throw error;
      },
    } as unknown as FeishuClient;
    await expect(
      feishuMaterializer(client, 20 * 1024 * 1024)({
        ...item,
        sourceUrl: "https://example.feishu.cn/wiki/WikiNodeToken123",
      }),
    ).rejects.toMatchObject({
      exportCode: "TOKEN_TYPE_INVALID",
      message: expect.stringContaining(
        "https://example.feishu.cn/wiki/WikiNodeToken123",
      ),
    });
  });
});
