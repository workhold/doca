import { describe, expect, it } from "vitest";
import {
  extractLegacySheetLinks,
  findLegacySheetCandidates,
  legacySheetTargetIds,
} from "../src/legacy-sheets.js";

const targetId = "11111111-1111-4111-8111-111111111111";
const sheetId = "22222222-2222-4222-8222-222222222222";
const parentId = "33333333-3333-4333-8333-333333333333";

const linkContent = {
  children: [
    {
      type: "paragraph",
      children: [
        {
          type: "link",
          url: `#/r/${sheetId}`,
          children: [{ text: `内嵌电子表格：#/r/${sheetId}` }],
        },
      ],
    },
  ],
};

const mapping = {
  sourceObjectToken: "doc-1",
  sourceObjectType: "docx",
  targetLibraryId: "lib-1",
  docaResourceId: targetId,
  migrateJobId: "job-1",
};

describe("legacy sheet detection", () => {
  it("extracts only the old plugin-generated embedded-sheet links", () => {
    expect(extractLegacySheetLinks(linkContent)).toEqual([
      { id: sheetId, text: `内嵌电子表格：#/r/${sheetId}` },
    ]);
    expect(
      extractLegacySheetLinks({
        children: [
          {
            type: "link",
            url: `#/r/${sheetId}`,
            children: [{ text: "普通链接" }],
          },
        ],
      }),
    ).toEqual([]);
  });

  it("detects old sheets that are siblings of the mapped target", () => {
    const result = findLegacySheetCandidates({
      mappings: [mapping],
      tree: [
        { id: parentId, title: "父目录", parentId: null, format: "rich_text" },
        { id: targetId, title: "目标", parentId, format: "rich_text" },
        { id: sheetId, title: "内嵌电子表格", parentId, format: "spreadsheet" },
      ],
      contentByTarget: new Map([[targetId, linkContent]]),
    });
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      sourceObjectToken: "doc-1",
      targetResourceId: targetId,
      targetParentId: parentId,
      legacyChildIds: [sheetId],
      requiresConfirmation: false,
    });
    expect(result.candidates[0]?.targetSubtreeIds).toEqual([]);
  });

  it("handles top-level targets and sheets with a null parent", () => {
    const result = findLegacySheetCandidates({
      mappings: [{ ...mapping, docaResourceId: targetId }],
      tree: [
        { id: targetId, title: "目标", parentId: null, format: "rich_text" },
        { id: sheetId, title: "内嵌电子表格", parentId: null, format: "spreadsheet" },
      ],
      contentByTarget: new Map([[targetId, linkContent]]),
    });
    expect(result.candidates).toHaveLength(1);
    expect(legacySheetTargetIds([mapping], [
      { id: targetId, title: "目标", parentId: null, format: "rich_text" },
      { id: sheetId, title: "内嵌电子表格", parentId: null, format: "spreadsheet" },
    ], false).targets).toEqual([targetId]);
  });

  it("keeps a deleted-sheet link as unconfirmed evidence", () => {
    const result = findLegacySheetCandidates({
      mappings: [mapping],
      tree: [
        { id: parentId, title: "父目录", parentId: null, format: "rich_text" },
        { id: targetId, title: "目标", parentId, format: "rich_text" },
      ],
      contentByTarget: new Map([[targetId, linkContent]]),
    });
    expect(result.candidates[0]?.legacyChildIds).toEqual([sheetId]);
    expect(result.candidates[0]?.requiresConfirmation).toBe(true);
  });

  it("drops a descendant candidate when its ancestor is selected", () => {
    const childId = "44444444-4444-4444-8444-444444444444";
    const childSheetId = "55555555-5555-4555-8555-555555555555";
    const result = findLegacySheetCandidates({
      mappings: [
        mapping,
        { ...mapping, sourceObjectToken: "doc-2", docaResourceId: childId },
      ],
      tree: [
        { id: parentId, title: "父目录", parentId: null, format: "rich_text" },
        { id: targetId, title: "目标", parentId, format: "rich_text" },
        { id: sheetId, title: "内嵌电子表格", parentId, format: "spreadsheet" },
        { id: childId, title: "子目标", parentId: targetId, format: "rich_text" },
        {
          id: childSheetId,
          title: "内嵌电子表格",
          parentId: targetId,
          format: "spreadsheet",
        },
      ],
      contentByTarget: new Map<string, unknown>([
        [targetId, linkContent],
        [
          childId,
          {
            children: [
              {
                type: "link",
                url: `#/r/${childSheetId}`,
                children: [{ text: `内嵌电子表格：#/r/${childSheetId}` }],
              },
            ],
          },
        ],
      ]),
    });
    expect(result.candidates.map((candidate) => candidate.targetResourceId)).toEqual([
      targetId,
    ]);
  });

  it("prefilters targets by suspicious sibling spreadsheets unless deep", () => {
    const tree = [
      { id: parentId, title: "父目录", parentId: null, format: "rich_text" },
      { id: targetId, title: "目标", parentId, format: "rich_text" },
      { id: sheetId, title: "内嵌电子表格", parentId, format: "spreadsheet" },
    ];
    expect(legacySheetTargetIds([mapping], tree, false)).toMatchObject({
      targets: [targetId],
      suspiciousParents: 1,
    });
    expect(legacySheetTargetIds([mapping], tree, true).targets).toEqual([targetId]);
  });
});
