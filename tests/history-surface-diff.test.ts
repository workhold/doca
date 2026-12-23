import { expect, it } from "vitest";
import { createPresentation, createTextElement } from "@smartdoca/slides/core";
import type {
  SpreadsheetCellRange,
  SpreadsheetCommentAnchor,
  WorkbookSnapshot,
} from "@smartdoca/sheet";
import {
  canvasIndex,
  sheetIndex,
  slideIndex,
  surfaceChanges,
} from "@web/features/documents/history-surface-diff.js";

function workbook(row: number, formula: string, cached: number) {
  return {
    sheetOrder: ["sheet"],
    styles: { blue: { cl: { rgb: "#3370ff" } } },
    sheets: {
      sheet: {
        name: "预算",
        rowCount: 100,
        columnCount: 40,
        cellData: { [row]: { 26: { f: formula, v: cached, s: "blue" } } },
      },
    },
  } as unknown as WorkbookSnapshot;
}

const capture = ({
  sheetId,
}: SpreadsheetCellRange): SpreadsheetCommentAnchor => ({
  version: 4,
  epochId: "e",
  sheetId,
  rowIds: ["row"],
  columnIds: ["column"],
  startRowId: "row",
  endRowId: "row",
  startColumnId: "column",
  endColumnId: "column",
});

it("matches stable cells after reordering and ignores cached recalculation", () => {
  const first = sheetIndex(workbook(0, "=1+2", 3), capture);
  const reordered = sheetIndex(workbook(6, "=1+2", 4), capture);
  expect(surfaceChanges(first, reordered)).toEqual([]);
  const edited = sheetIndex(workbook(6, "=3+3", 6), capture);
  expect(surfaceChanges(first, edited)).toMatchObject([
    {
      before: { label: "预算 · AA1", value: "=1+2" },
      after: { label: "预算 · AA7", value: "=3+3" },
    },
  ]);
  expect(() => sheetIndex(workbook(0, "=1", 1), () => null)).toThrow();
});

it("detects a style edit with an unchanged value and a renamed sheet", () => {
  const book = workbook(1, "=2+2", 4);
  const first = sheetIndex(book, capture);
  book.sheets.sheet!.name = "调整";
  book.styles.blue = { cl: { rgb: "#ee2211" } };
  expect(surfaceChanges(first, sheetIndex(book, capture))).toMatchObject([
    { before: { label: "预算" }, after: { label: "调整" } },
    { before: { value: "=2+2" }, after: { value: "=2+2" } },
  ]);
});

it("marks a nested canvas object once, keeping insertions separate from layer moves", () => {
  const title = { id: "t", tag: "Text", text: "标题" };
  const card = { id: "c", tag: "Rect", x: 40, fill: "red" };
  const old = canvasIndex({
    children: [{ id: "group", children: [card, title] }],
  });
  const next = canvasIndex({
    children: [
      {
        id: "group",
        children: [
          { id: "extra", tag: "Line" },
          { ...card, x: 50, fill: "green" },
          title,
        ],
      },
    ],
  });
  expect(surfaceChanges(old, next)).toMatchObject([
    {
      before: { target: { id: "c" } },
      after: { target: { id: "c" } },
      moved: true,
    },
    { after: { target: { id: "extra" } } },
  ]);
  const reversed = canvasIndex({
    children: [{ id: "group", children: [title, card] }],
  });
  expect(surfaceChanges(old, reversed).map((c) => c.moved)).toEqual([
    true,
    true,
  ]);
  expect(() => canvasIndex({ children: [title, title] })).toThrow();
});

it("keeps slide identity across page insertion and points deleted elements to the old page", () => {
  const deck = createPresentation();
  const slideId = deck.slideOrder[0]!;
  const slide = deck.slides[slideId]!;
  const el = createTextElement("原始文字");
  slide.elements[el.id] = el;
  slide.elementOrder.push(el.id);
  const first = slideIndex(structuredClone(deck));
  deck.slideOrder.unshift("new");
  deck.slides.new = { id: "new", elements: {}, elementOrder: [] };
  el.paragraphs[0]!.children[0]!.text = "修改内容";
  const second = slideIndex(deck);
  expect(surfaceChanges(first, second)).toMatchObject([
    {
      before: { page: 1, value: "原始文字" },
      after: { page: 2, value: "修改内容" },
      moved: false,
    },
    { after: { page: 1, target: { slideId: "new" } } },
  ]);
  delete slide.elements[el.id];
  slide.elementOrder.pop();
  const changes = surfaceChanges(second, slideIndex(deck));
  expect(changes).toHaveLength(1);
  expect(changes[0]!.after).toBeUndefined();
  expect(changes[0]!.before?.target).toEqual({
    kind: "slide",
    slideId,
    elementId: el.id,
  });
});
