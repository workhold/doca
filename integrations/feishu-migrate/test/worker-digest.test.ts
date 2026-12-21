import { describe, expect, it } from "vitest";
import {
  sourceDigest,
  spreadsheetDigest,
} from "../src/jobs/worker.js";

function snapshot(workbookId: string, sheetId: string, value: number) {
  return {
    id: workbookId,
    name: "workbook",
    sheetOrder: [sheetId],
    sheets: {
      [sheetId]: {
        id: sheetId,
        name: "Sheet1",
        rowCount: 200,
        columnCount: 26,
        cellData: { "0": { "0": { v: value, t: 2 } } },
      },
    },
  };
}

describe("spreadsheet digest", () => {
  it("ignores regenerated workbook and sheet ids", () => {
    expect(spreadsheetDigest(snapshot("wb-a", "sheet-1", 1))).toBe(
      spreadsheetDigest(snapshot("wb-b", "sheet-2", 1)),
    );
  });

  it("changes when cell content changes", () => {
    expect(spreadsheetDigest(snapshot("wb-a", "sheet-1", 1))).not.toBe(
      spreadsheetDigest(snapshot("wb-a", "sheet-1", 2)),
    );
  });

  it("keeps source fingerprints stable across materializations", () => {
    const material = (value: number) => ({
      title: "表格",
      format: "spreadsheet" as const,
      content: snapshot(`wb-${value}`, `sheet-${value}`, value),
    });
    expect(sourceDigest(material(1))).toBe(sourceDigest(material(1)));
    expect(sourceDigest(material(1))).not.toBe(sourceDigest(material(2)));
  });
});

describe("rich text digest", () => {
  function document(time: string) {
    return {
      schemaVersion: 2,
      children: [
        { id: "body", type: "paragraph", children: [{ text: "正文" }] },
        {
          id: "footer",
          type: "paragraph",
          children: [
            {
              text: `本文档由飞书迁移工具自动迁移，迁移时间：${time}`,
            },
          ],
        },
      ],
    };
  }

  it("ignores the generated footer time across retries", () => {
    expect(
      sourceDigest({
        title: "文档",
        format: "rich_text",
        content: document("2026-12-11 09:13"),
      }),
    ).toBe(
      sourceDigest({
        title: "文档",
        format: "rich_text",
        content: document("2026-12-11 10:00"),
      }),
    );
  });

  it("still changes when the body changes", () => {
    const changed = {
      schemaVersion: 2,
      children: [
        { id: "body", type: "paragraph", children: [{ text: "正文改" }] },
        {
          id: "footer",
          type: "paragraph",
          children: [
            { text: "本文档由飞书迁移工具自动迁移，迁移时间：2026-12-11 09:13" },
          ],
        },
      ],
    };
    expect(
      sourceDigest({
        title: "文档",
        format: "rich_text",
        content: document("2026-12-11 09:13"),
      }),
    ).not.toBe(
      sourceDigest({ title: "文档", format: "rich_text", content: changed }),
    );
  });
});
