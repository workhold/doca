import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { normalizeFeishuXlsx, sheetBytesToSnapshot } from "../src/feishu/xlsx.js";

describe("xlsx conversion", () => {
  it("converts a normal xlsx into a workbook snapshot", async () => {
    const bytes = new Uint8Array(
      await readFile(new URL("./fixtures/feishu-sample.xlsx", import.meta.url)),
    );
    const normalized = normalizeFeishuXlsx(bytes);
    const result = await sheetBytesToSnapshot(normalized);
    const snapshot = result.snapshot as {
      sheetOrder: string[];
      sheets: Record<string, unknown>;
    };
    expect(snapshot.sheetOrder.length).toBeGreaterThan(0);
    expect(Object.keys(snapshot.sheets).length).toBeGreaterThan(0);
  });
});
