import { describe, expect, it } from "vitest";
import {
  buildLegacyRebuildPlan,
  LegacyRebuildError,
} from "../src/legacy-repair.js";

const parentId = "11111111-1111-4111-8111-111111111111";
const targetId = "22222222-2222-4222-8222-222222222222";
const childTargetId = "33333333-3333-4333-8333-333333333333";
const sheetId = "44444444-4444-4444-8444-444444444444";

const content = {
  children: [
    {
      type: "link",
      url: `#/r/${sheetId}`,
      children: [{ text: `内嵌电子表格：#/r/${sheetId}` }],
    },
  ],
};

const mappings = [
  {
    sourceObjectToken: "doc-root",
    sourceObjectType: "docx",
    targetLibraryId: "lib-1",
    docaResourceId: targetId,
    migrateJobId: "job-1",
  },
  {
    sourceObjectToken: "doc-child",
    sourceObjectType: "docx",
    targetLibraryId: "lib-1",
    docaResourceId: childTargetId,
    migrateJobId: "job-1",
  },
];

const items = [
  {
    migrateItemId: "item-1",
    migrateJobId: "job-1",
    sourceObjectToken: "doc-root",
    sourceObjectType: "docx",
    sourceObjectTitle: "根文档",
    sourceUrl: "https://example.feishu.cn/wiki/root-node",
    status: "succeeded" as const,
    retryCnt: 0,
    level: 2,
    parentToken: "parent-outside",
  },
  {
    migrateItemId: "item-2",
    migrateJobId: "job-1",
    sourceObjectToken: "doc-child",
    sourceObjectType: "docx",
    sourceObjectTitle: "子文档",
    sourceUrl: "https://example.feishu.cn/wiki/child-node",
    status: "succeeded" as const,
    retryCnt: 0,
    level: 3,
    parentToken: "doc-root",
  },
];

describe("legacy repair plan", () => {
  it("rebuilds the target subtree and normalizes the root for the new job", () => {
    const plan = buildLegacyRebuildPlan({
      targetLibraryId: "lib-1",
      sourceObjectToken: "doc-root",
      sourceObjectType: "docx",
      targetResourceId: targetId,
      tree: [
        { id: parentId, title: "父目录", parentId: null, format: "rich_text" },
        { id: targetId, title: "旧根", parentId, format: "rich_text" },
        { id: childTargetId, title: "旧子文档", parentId: targetId, format: "rich_text" },
        { id: sheetId, title: "内嵌电子表格", parentId, format: "spreadsheet" },
      ],
      mappings,
      content,
      oldJobItems: new Map([["job-1", items]]),
    });
    expect(plan.targetParentId).toBe(parentId);
    expect(plan.targetSubtreeIds).toEqual([childTargetId]);
    expect(plan.legacySheetIds).toEqual([sheetId]);
    expect(plan.items.map((item) => item.sourceObjectToken)).toEqual([
      "doc-root",
      "doc-child",
    ]);
    expect(plan.items[0]).toMatchObject({ level: 0, parentToken: null });
    expect(plan.items[1]).toMatchObject({ level: 1, parentToken: "doc-root" });
  });

  it("allows legacy spreadsheet descendants inside the rebuilt target subtree", () => {
    const plan = buildLegacyRebuildPlan({
      targetLibraryId: "lib-1",
      sourceObjectToken: "doc-root",
      sourceObjectType: "docx",
      targetResourceId: targetId,
      tree: [
        { id: parentId, title: "父目录", parentId: null, format: "rich_text" },
        { id: targetId, title: "旧根", parentId, format: "rich_text" },
        { id: childTargetId, title: "旧子文档", parentId: targetId, format: "rich_text" },
        { id: sheetId, title: "内嵌电子表格", parentId, format: "spreadsheet" },
        { id: "66666666-6666-4666-8666-666666666666", title: "内嵌电子表格", parentId: targetId, format: "spreadsheet" },
      ],
      mappings,
      content,
      oldJobItems: new Map([["job-1", items]]),
    });
    expect(plan.descendantLegacySheetIds).toEqual([
      "66666666-6666-4666-8666-666666666666",
    ]);
  });

  it("refuses a target subtree node without a source mapping", () => {
    expect(() =>
      buildLegacyRebuildPlan({
        targetLibraryId: "lib-1",
        sourceObjectToken: "doc-root",
        sourceObjectType: "docx",
        targetResourceId: targetId,
        tree: [
          { id: parentId, title: "父目录", parentId: null, format: "rich_text" },
          { id: targetId, title: "旧根", parentId, format: "rich_text" },
          { id: childTargetId, title: "手工文档", parentId: targetId, format: "rich_text" },
          { id: sheetId, title: "内嵌电子表格", parentId, format: "spreadsheet" },
        ],
        mappings: [mappings[0]!],
        content,
        oldJobItems: new Map([["job-1", items]]),
      }),
    ).toThrow(LegacyRebuildError);
  });
});
