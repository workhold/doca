import { describe, expect, it } from "vitest";
import { blocksToEditorDocument } from "../src/convert/blocks.js";
import type { FeishuBlock } from "../src/types.js";

function block(id: string, type: number, extra: Record<string, unknown> = {}): FeishuBlock {
  return { block_id: id, block_type: type, ...extra };
}

describe("table cell list content", () => {
  it("keeps nested bullet text visible after conversion", () => {
    const doc = blocksToEditorDocument([
      block("page", 1, { children: ["table"] }),
      block("table", 31, {
        table: { cells: ["cell"], property: { column_size: 1 } },
      }),
      block("cell", 32, { children: ["p", "list"] }),
      block("p", 2, { text: { elements: [{ text_run: { content: "已完成：" } }] } }),
      block("list", 12, { bullet: { elements: [{ text_run: { content: "项目一" } }] } }),
    ]);
    const table = doc.children.find((node) => node.type === "table");
    const cell = (table?.children as any[])[0]?.children[0];
    expect(JSON.stringify(cell)).toContain("• ");
    expect(JSON.stringify(cell)).toContain("项目一");
    expect(JSON.stringify(cell)).not.toContain('"list"');
  });
});
