import { describe, expect, it } from "vitest";
import {
  chunkDocument,
  chunkFileExtract,
  chunkText,
  documentParentKey,
  fileExtractText,
  fileParentKey,
  ONLINE_DOCUMENT_FORMATS,
} from "@core/modules/discovery/chunking.js";

describe("unified document chunking", () => {
  it("uses the same stable contract for all five online editor formats", () => {
    const text = [
      "# Overview",
      "",
      "Shared editor text for search. ".repeat(40),
      "",
      "# Details",
      "",
      "Second section with enough text to retain its own heading. ".repeat(40),
    ].join("\n");
    for (const format of ONLINE_DOCUMENT_FORMATS) {
      const chunks = chunkDocument({
        title: "Shared document",
        text,
        format,
        parentKey: documentParentKey("doc-1"),
      });
      expect(chunks.length).toBe(2);
      expect(chunks.map((chunk) => chunk.ordinal)).toEqual([0, 1]);
      expect(chunks.every((chunk) => chunk.format === format)).toBe(true);
      expect(chunks.every((chunk) => chunk.parentKey === "doc:doc-1")).toBe(
        true,
      );
      expect(JSON.parse(chunks[0]!.anchor)).toEqual({
        heading: "Overview",
        ordinal: 0,
      });
    }
  });

  it("includes extracted file text and uses the storage object parent", () => {
    const result = JSON.stringify({
      parserVersion: 4,
      parts: [
        {
          type: "image",
          recipe: "v4-img-0",
          mime: "image/png",
          filename: "a.png",
        },
        { type: "text", text: "Page one\n\n# Table\n\nRows and columns" },
      ],
    });
    const chunks = chunkFileExtract({
      title: "report.pdf",
      description: "Quarterly report",
      extract: result,
      storageObjectId: "object-1",
    });
    expect(fileExtractText(result)).toContain("Rows and columns");
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((chunk) => chunk.format === "file")).toBe(true);
    expect(
      chunks.every((chunk) => chunk.parentKey === fileParentKey("object-1")),
    ).toBe(true);
    expect(chunks.map((chunk) => chunk.text).join("\n")).toContain(
      "Rows and columns",
    );
  });

  it("keeps a long paragraph's tail and complete emoji at chunk boundaries", () => {
    const text = "中".repeat(3499) + "🚀" + "x".repeat(3495) + "👩‍💻" + "结尾";
    const chunks = chunkText({ title: "长文", text });
    expect(chunks.map((chunk) => chunk.text).join("")).toBe(text);
    expect(chunks.every((chunk) => chunk.text.length <= 3500)).toBe(true);
    expect(chunks.map((chunk) => chunk.ordinal)).toEqual([0, 1, 2]);
    expect(chunks[1]!.text.startsWith("🚀")).toBe(true);
    expect(chunks[2]!.text.startsWith("👩‍💻")).toBe(true);
    expect(chunks.every((chunk) => chunk.heading === "长文")).toBe(true);
  });

  it("anchors each section to its own heading when the next one triggers a flush", () => {
    const chunks = chunkText({
      title: "Report",
      text: "# First\n" + "a".repeat(550) + "\n## Second\n" + "b".repeat(650),
    });
    expect(chunks.map((chunk) => JSON.parse(chunk.anchor))).toEqual([
      { heading: "First", ordinal: 0 },
      { heading: "Second", ordinal: 1 },
    ]);
    expect(chunks.map((chunk) => chunk.heading)).toEqual(["First", "Second"]);
  });

  it("clips title and heading labels without breaking surrogate pairs", () => {
    const prefix = "x".repeat(79);
    const title = prefix + "🚀";
    const plain = chunkText({ title, text: "Body" });
    const headed = chunkText({
      title: "Report",
      text: "# " + title + "\nBody",
    });
    for (const [chunk] of [plain, headed]) {
      expect(chunk!.heading).toBe(prefix);
      expect(JSON.parse(chunk!.anchor).heading).toBe(prefix);
    }
  });

  it("keeps the existing forty-chunk bound for very large extracts", () => {
    const chunks = chunkFileExtract({
      title: "long.pdf",
      extract: JSON.stringify({
        parts: [{ type: "text", text: "x".repeat(150000) }],
      }),
    });
    expect(chunks).toHaveLength(40);
    expect(chunks.at(-1)!.ordinal).toBe(39);
    expect(chunks.every((chunk) => chunk.text.length === 3500)).toBe(true);
  });

  it("rejects malformed extract JSON without changing the source", () => {
    expect(fileExtractText("not-json")).toBe("");
    expect(
      fileExtractText(JSON.stringify({ parts: [{ type: "image" }] })),
    ).toBe("");
    expect(
      chunkText({ title: "Empty", text: "", format: "rich_text" }),
    ).toEqual([expect.objectContaining({ text: "Empty", ordinal: 0 })]);
  });
});
