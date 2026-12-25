import { expect, it } from "vitest";
import { summarizeCommentRows } from "@smartdoca/sheet/interactions";
import {
  createExlsxBaseline,
  restoreExlsxDocument,
  createExlsxCollaborationSession,
} from "@smartdoca/sheet/yjs";
import { projectExlsxWorkbook } from "@smartdoca/sheet/model";
import type { CollaborationContext, WorkbookSnapshot } from "@smartdoca/sheet";

it("uses current row numbers after insertion and counts disjoint records once", async () => {
  const snapshot = {
    id: "rows-test",
    name: "rows",
    styles: {},
    sheetOrder: ["sheet"],
    sheets: {
      sheet: {
        id: "sheet",
        name: "Sheet",
        rowCount: 100,
        columnCount: 26,
        cellData: {},
      },
    },
  } as unknown as WorkbookSnapshot;
  const bundle = await createExlsxBaseline(snapshot, "rows-epoch");
  const doc = await restoreExlsxDocument(bundle);
  const session = await createExlsxCollaborationSession({
    doc,
    baseline: bundle.baseline,
    sessionId: "rows-tab",
  });
  try {
    const context: CollaborationContext = {
      // Headless model test: these native UI handles are never used by the session.
      runtime: {} as CollaborationContext["runtime"],
      workbook: {} as CollaborationContext["workbook"],
      workbookId: snapshot.id,
      initialSnapshot: snapshot,
      getSnapshot: () => snapshot,
      onLocalMutation() {
        return () => {};
      },
      async applyRemoteMutation() {
        return true;
      },
    };
    await session.connect(context);
    await session.ready;
    const capture = (endRow = 0) =>
      session.captureCellAnchor!({
        sheetId: "sheet",
        startRow: 0,
        endRow,
        startColumn: 0,
        endColumn: 1,
      })!;
    const rows = (anchor: ReturnType<typeof capture>) =>
      summarizeCommentRows(session.resolveCellAnchorRanges!(anchor));
    const first = capture();
    expect(rows(first)).toEqual({ start: 1, end: 1 });
    const insert = (axis: "row" | "column", index: number) =>
      session.editStructure!({
        sheetId: "sheet",
        axis,
        index,
        action: "insert",
        count: 1,
      });
    await insert("row", 0);
    expect(rows(first)).toEqual({ start: 2, end: 2 });
    expect(rows(capture())).toEqual({ start: 1, end: 1 });
    const both = capture(1);
    await insert("row", 1);
    await insert("column", 1);
    expect(rows(both)).toEqual({ count: 2 });
    expect(rows({ ...both, epochId: "unrelated" })).toBeNull();
  } finally {
    session.dispose();
    doc.destroy();
  }
});
