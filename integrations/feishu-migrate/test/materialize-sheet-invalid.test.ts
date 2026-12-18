import { describe, expect, it, vi } from "vitest";

vi.mock("../src/feishu/xlsx.js", () => ({
  sheetBytesToSnapshot: async () => {
    throw new Error("invalid zip");
  },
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

describe("feishuMaterializer sheet parsing", () => {
  it("reports xlsx parsing failures as a diagnosable interruption", async () => {
    const client = {
      exportSheet: async () => new Uint8Array([1]),
    } as unknown as FeishuClient;
    await expect(
      feishuMaterializer(client, 20 * 1024 * 1024)(item),
    ).rejects.toMatchObject({
      code: "XLSX_INVALID",
      message: expect.stringContaining("invalid zip"),
    });
  });
});
