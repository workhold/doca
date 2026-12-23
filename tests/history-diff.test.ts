import { expect, it } from "vitest";
import { historyDiff } from "@web/features/documents/history-diff.js";

it("aligns changed paragraphs without shifting later lines", () => {
  const result = historyDiff(
    "标题\n周一发布\n结尾",
    "标题\n周三发布\n新增\n结尾",
  );
  expect(result).toMatchObject({
    added: 2,
    removed: 1,
    rows: [
      {
        before: { number: 1, text: "标题" },
        after: { number: 1, text: "标题" },
      },
      {
        before: { number: 2, text: "周一发布" },
        after: { number: 2, text: "周三发布" },
        marks: [
          { value: "周" },
          { removed: true, value: "一" },
          { added: true, value: "三" },
          { value: "发布" },
        ],
      },
      { before: undefined, after: { number: 3, text: "新增" } },
      {
        before: { number: 3, text: "结尾" },
        after: { number: 4, text: "结尾" },
      },
    ],
  });
});

it("preserves whole graphemes, including joined emoji and accents", () => {
  const result = historyDiff("a 👩‍💻 e\u0301", "a 👩‍🚀 e");
  expect(result?.rows[0]).toMatchObject({
    marks: [
      { value: "a " },
      { value: "👩‍💻", removed: true },
      { value: "👩‍🚀", added: true },
      { value: " " },
      { value: "e\u0301", removed: true },
      { value: "e", added: true },
    ],
  });
});

it("distinguishes identical text, empty documents and blank lines", () => {
  expect(historyDiff("", "")).toEqual({ rows: [], added: 0, removed: 0 });
  expect(historyDiff("same", "same")?.rows).toEqual([]);
  expect(historyDiff("", "foo")).toMatchObject({ added: 1, removed: 0 });
  expect(historyDiff("foo", "")).toMatchObject({ added: 0, removed: 1 });
  expect(historyDiff("x", "x\n")?.rows[1]).toMatchObject({
    after: { text: "", number: 2 },
  });
  expect(historyDiff("x  ", "x")?.rows[0]).toMatchObject({
    marks: [{ value: "x" }, { removed: true, value: "  " }],
  });
});

it("keeps line numbers accurate across hidden context and deletions", () => {
  const group = Array.from({ length: 10 }, (_, i) => String(i)).join("\n");
  const result = historyDiff(
    [group, "a", group, "b", group].join("\n"),
    [group, group, "c", group].join("\n"),
  );
  expect(result?.rows.filter((row) => "skipped" in row)).toEqual([
    { skipped: 8 },
    { skipped: 6 },
    { skipped: 8 },
  ]);
  expect(result?.rows).toContainEqual(
    expect.objectContaining({
      before: { number: 22, text: "b" },
      after: { number: 21, text: "c" },
    }),
  );
});

it("bounds large comparisons without silently truncating changes", () => {
  expect(historyDiff("x".repeat(2_000_001), "y")).toBeNull();
  expect(historyDiff("\n".repeat(50_000), "")).toBeNull();
  expect(historyDiff("a\n".repeat(1600), "b")).toBeNull();
  const long = "段".repeat(15_000);
  expect(historyDiff(long, "x")?.rows).toMatchObject([
    { before: { text: long }, after: { text: "x" }, marks: undefined },
  ]);
});
