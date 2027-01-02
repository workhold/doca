import { expect, it } from "vitest";
import { locales, translate } from "@doca/i18n";
import {
  composerShortcut,
  matchingSkills,
  referenceDocuments,
  referenceSearchPath,
} from "../apps/web/src/features/ai/ai-composer-lookup.js";

it.each([
  ["@", "@", ""],
  ["\n@季度", "@", "季度"],
  ["abc /", "/", ""],
  ["内容　/创作", "/", "创作"],
  [" /abc\t@工作簿", "@", "工作簿"],
])("matches only a trailing composer token in %j", (text, trigger, query) => {
  expect(composerShortcut(text, false)).toEqual({ trigger, query });
});

it.each([
  "a@b.com",
  "https://a.com/b",
  "word/name",
  "abc@x",
  "a /foo/bar",
  "@a@",
  " @doc ",
  "不/是",
  " /a@b.com",
])("leaves ordinary text unchanged in %j", (text) => {
  expect(composerShortcut(text, false)).toBeNull();
});

it("never activates during IME composition", () => {
  for (const s of ["@", "/创", "输入 @文档"])
    expect(composerShortcut(s, true)).toBeNull();
});

it("matches skills by name or description without case sensitivity", () => {
  const skills = [
    { id: "1", name: "文档创作", description: "Draft Markdown" },
    { id: "2", name: "表格" },
  ];
  expect(matchingSkills(skills, "MARKDOWN")).toEqual([skills[0]]);
  expect(matchingSkills(skills, "表格")).toEqual([skills[1]]);
});

it("uses only scoped keyword document reads and excludes file, library and deleted hits", () => {
  expect(referenceSearchPath(" ")).toBe(
    "/search/documents?q=&mode=keyword&scope=recent",
  );
  expect(referenceSearchPath(" A&B ")).toBe(
    "/search/documents?q=A%26B&mode=keyword&scope=all",
  );
  const sheet = {
    kind: "document",
    format: "spreadsheet",
    id: "s",
    title: "Costs",
  };
  const doc = { ...sheet, format: "rich_text", id: "r" };
  expect(
    referenceDocuments([
      sheet,
      { ...sheet, kind: "file", id: "x" },
      { ...sheet, kind: "library", id: "y" },
      doc,
      { ...doc, deleted_at: "today", id: "z" },
    ]),
  ).toEqual([sheet, doc]);
});

it("names skill removal independently of deleting a session in every locale", () => {
  for (const locale of locales) {
    const label = translate(locale, "chat.removeSkill", { name: "ABC" });
    expect(label).toContain("ABC");
    expect(label).not.toContain(translate(locale, "chat.delete"));
  }
  expect(translate("zh", "chat.removeSkill", { name: "文档创作" })).toBe(
    "移除技能：文档创作",
  );
});
