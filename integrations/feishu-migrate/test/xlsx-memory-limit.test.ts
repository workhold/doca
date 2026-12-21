import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  xlsxToSnapshot: vi.fn(async () => ({
    snapshot: { sheetOrder: ["s"], sheets: { s: { name: "Sheet1" } } },
    warnings: [],
  })),
}));

vi.mock("@smartdoca/sheet/xlsx", () => ({
  xlsxToSnapshot: mocks.xlsxToSnapshot,
}));
vi.mock("fflate", () => ({
  unzipSync: () => ({}),
  zipSync: () => new Uint8Array([1]),
  strFromU8: () => "",
  strToU8: () => new Uint8Array([1]),
}));
vi.mock("../src/feishu/sheet-comments.js", () => ({
  parseSheetComments: () => ({ present: false, records: [] }),
  appendHistorySheet: (workbook: unknown) => workbook,
  decodeXmlText: (value: string) => value,
}));

import { CONFIG } from "../src/config.js";
import { sheetBytesToSnapshot } from "../src/feishu/xlsx.js";

describe("large Feishu XLSX limits", () => {
  it("passes the raised parser memory limit explicitly", async () => {
    mocks.xlsxToSnapshot.mockClear();
    await sheetBytesToSnapshot(new Uint8Array([1]));

    expect(CONFIG.xlsxMaxEstimatedMemoryBytes).toBeGreaterThanOrEqual(
      512 * 1024 * 1024,
    );
    expect(mocks.xlsxToSnapshot).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      expect.any(String),
      expect.objectContaining({
        limits: expect.objectContaining({
          maxEstimatedMemoryBytes: CONFIG.xlsxMaxEstimatedMemoryBytes,
        }),
      }),
    );
  });
});
