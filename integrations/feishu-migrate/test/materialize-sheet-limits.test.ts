import { describe, expect, it, vi } from "vitest";

vi.mock("../src/config.js", () => ({
  CONFIG: {
    maxInitialImportBytes: 100,
    maxImportBodyBytes: 1024,
    maxAssetBytes: 20 * 1024 * 1024,
    maxDownloadBytes: 200 * 1024 * 1024,
    itemLeaseMs: 120_000,
    heartbeatMs: 25_000,
    activeJobsPerTick: 20,
    migrationTimeZone: "Asia/Shanghai",
  },
}));

let snapshotBytes = 200;
vi.mock("../src/feishu/xlsx.js", () => ({
  sheetBytesToSnapshot: async () => ({
    snapshot: {
      version: 1,
      sheetOrder: ["s"],
      sheets: { s: { id: "s" } },
      padding: "x".repeat(snapshotBytes),
    },
    warnings: [],
  }),
}));

import { feishuMaterializer } from "../src/feishu/materialize.js";
import type { FeishuClient } from "../src/feishu/client.js";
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

function client(): FeishuClient {
  return {
    exportSheet: async () => new Uint8Array([1]),
  } as unknown as FeishuClient;
}

describe("sheet import limits", () => {
  it("rejects a snapshot over the initial import limit", async () => {
    snapshotBytes = 200;
    await expect(
      feishuMaterializer(client(), 20 * 1024 * 1024)(item),
    ).rejects.toMatchObject({
      code: "BODY_TOO_LARGE",
      message: expect.stringContaining("初始导入上限 100"),
    });
  });

  it("rejects a snapshot over the request body limit", async () => {
    snapshotBytes = 2000;
    // Raise the initial limit above the body limit for this case.
    const config = await import("../src/config.js");
    (config.CONFIG as { maxInitialImportBytes: number }).maxInitialImportBytes =
      10_000;
    await expect(
      feishuMaterializer(client(), 20 * 1024 * 1024)(item),
    ).rejects.toMatchObject({
      code: "BODY_TOO_LARGE",
      message: expect.stringContaining("请求体上限 1024"),
    });
  });
});
