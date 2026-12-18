import { describe, expect, it } from "vitest";
import {
  replaceEmbeddedSheetTables,
  sheetTableNode,
} from "../src/convert/embedded.js";

describe("embedded sheet inline tables", () => {
  it("builds an editable Doca table and drops trailing empty cells", () => {
    const table = sheetTableNode(
      [
        ["编号", "内容", ""],
        ["1", "正文", ""],
        ["", "", ""],
      ],
      [{ startRowIndex: 0, endRowIndex: 0, startColumnIndex: 0, endColumnIndex: 1 }],
    );
    expect(table.type).toBe("table");
    expect(table.columns).toHaveLength(2);
    expect(table.children).toHaveLength(2);
    expect(table.merges).toHaveLength(1);
    expect(JSON.stringify(table)).toContain("正文");
    expect(JSON.stringify(table)).not.toContain("undefined");
  });

  it("replaces the block_type 30 marker paragraph with a table", () => {
    const table = sheetTableNode([["A", "B"]]);
    const document = {
      schemaVersion: 2 as const,
      children: [
        { id: "p1", type: "paragraph", children: [{ text: "正文" }] },
        {
          id: "p2",
          type: "paragraph",
          children: [
            {
              id: "l1",
              type: "link",
              url: "feishu-sheet:book_sheet",
              children: [{ text: "内嵌电子表格（待迁移）" }],
            },
          ],
        },
      ],
    };
    const result = replaceEmbeddedSheetTables(
      document,
      new Map([["feishu-sheet:book_sheet", table]]),
    );
    expect(result.children[1]?.type).toBe("table");
    expect(JSON.stringify(result)).not.toContain("feishu-sheet:");
  });
});
