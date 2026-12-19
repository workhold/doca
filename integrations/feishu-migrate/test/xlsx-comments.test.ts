import { readFile } from "node:fs/promises";
import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { sheetBytesToSnapshot } from "../src/feishu/xlsx.js";

async function workbookWith(
  extra: Record<string, string>,
): Promise<Uint8Array> {
  const bytes = new Uint8Array(
    await readFile(new URL("./fixtures/feishu-sample.xlsx", import.meta.url)),
  );
  const files = { ...unzipSync(bytes) };
  for (const [name, xml] of Object.entries(extra))
    files[name] = strToU8(xml);
  return zipSync(files);
}

interface HistorySheet {
  name: string;
  rowCount: number;
  columnCount: number;
  cellData: Record<string, Record<string, { v: string }>>;
}

function historySheet(snapshot: unknown): HistorySheet | undefined {
  const sheets = (snapshot as { sheets?: Record<string, HistorySheet> }).sheets;
  return Object.values(sheets ?? {}).find((sheet) => sheet.name === "历史评论");
}

function rows(sheet: HistorySheet | undefined): string[][] {
  if (!sheet) return [];
  return Object.keys(sheet.cellData)
    .sort((a, b) => Number(a) - Number(b))
    .map((row) =>
      Object.keys(sheet.cellData[row] ?? {})
        .sort((a, b) => Number(a) - Number(b))
        .map((column) => sheet.cellData[row]?.[column]?.v ?? ""),
    );
}

const PERSONS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<personList xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments">
  <person displayName="张三" id="{p1}" userId="u1" providerId="None"/>
  <person displayName="王五" id="{p2}" userId="u2" providerId="None"/>
</personList>`;

const THREADED = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments">
  <threadedComment ref="A1" dT="2026-12-01T10:00:00Z" personId="{p1}" id="{c1}" done="0">
    <text>需要确认</text>
  </threadedComment>
  <threadedComment ref="A1" dT="2026-12-01T11:00:00Z" personId="{p2}" id="{c2}" parentId="{c1}" done="1">
    <text>已确认</text>
  </threadedComment>
</ThreadedComments>`;

const LEGACY = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <authors><author>李四</author></authors>
  <commentList>
    <comment ref="C3" authorId="0"><text><r><t>旧版批注</t></r></text></comment>
  </commentList>
</comments>`;

describe("xlsx sheet comments", () => {
  it("appends a 历史评论 sheet for threaded and legacy comments", async () => {
    const bytes = await workbookWith({
      "xl/persons/person.xml": PERSONS,
      "xl/threadedComments/threadedComment1.xml": THREADED,
      "xl/comments1.xml": LEGACY,
    });
    const { snapshot, commentCount } = await sheetBytesToSnapshot(bytes);
    expect(commentCount).toBe(3);
    const sheet = historySheet(snapshot);
    expect(sheet).toBeDefined();
    expect(sheet?.columnCount).toBe(7);
    const values = rows(sheet);
    expect(values[0]).toEqual([
      "序号",
      "单元格",
      "作者",
      "内容",
      "状态",
      "时间",
      "工作表",
    ]);
    expect(values.slice(1)).toEqual(
      expect.arrayContaining([
        ["1", "A1", "张三", "需要确认", "未解决", "2026-12-01 18:00", "-"],
        ["2", "A1", "王五", "已确认", "已解决", "2026-12-01 19:00", "-"],
        ["3", "C3", "李四", "旧版批注", "未解决", "-", "-"],
      ]),
    );
  });

  it("writes a placeholder when comment parts exist but cannot be parsed", async () => {
    const bytes = await workbookWith({
      "xl/threadedComments/threadedComment1.xml":
        '<?xml version="1.0"?><ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"/>',
    });
    const { snapshot } = await sheetBytesToSnapshot(bytes);
    const sheet = historySheet(snapshot);
    expect(sheet).toBeDefined();
    expect(JSON.stringify(rows(sheet))).toContain("未能");
  });

  it("does not add the history sheet when the workbook has no comments", async () => {
    const bytes = await workbookWith({});
    const { snapshot } = await sheetBytesToSnapshot(bytes);
    expect(historySheet(snapshot)).toBeUndefined();
  });
});
