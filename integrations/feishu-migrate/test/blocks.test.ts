import { describe, expect, it } from "vitest";
import {
  blocksToEditorDocument,
  titleFromBlocks,
  withMentionNames,
} from "../src/convert/blocks.js";
import type { FeishuBlock } from "../src/types.js";

function block(
  id: string,
  type: number,
  extra: Record<string, unknown> = {},
): FeishuBlock {
  return { block_id: id, block_type: type, ...extra };
}

const blocks: FeishuBlock[] = [
  block("page", 1, {
    children: [
      "h1",
      "p1",
      "b1",
      "b2",
      "o1",
      "code",
      "table",
      "img",
      "file",
      "grid",
      "mermaid",
      "todo",
      "quote",
      "divider",
      "callout",
      "board",
      "bitable",
      "mention",
    ],
  }),
  block("h1", 3, {
    heading1: { elements: [{ text_run: { content: "标题一" } }] },
  }),
  block("p1", 2, {
    text: { elements: [{ text_run: { content: "正文段落" } }] },
  }),
  block("b1", 12, {
    bullet: { elements: [{ text_run: { content: "要点一" } }] },
    children: ["b1n"],
  }),
  block("b1n", 12, {
    bullet: { elements: [{ text_run: { content: "子要点" } }] },
  }),
  block("b2", 12, {
    bullet: { elements: [{ text_run: { content: "要点二" } }] },
  }),
  block("o1", 13, {
    ordered: { elements: [{ text_run: { content: "第一步" } }] },
  }),
  block("code", 14, {
    code: { elements: [{ text_run: { content: "const a = 1;" } }] },
  }),
  block("table", 31, {
    table: {
      cells: ["c1", "c2", "c3", "c4"],
      property: { column_size: 2, column_width: [100, 200] },
    },
  }),
  block("c1", 32, { children: ["ct1"] }),
  block("c2", 32, { children: ["ct2"] }),
  block("c3", 32, { children: ["ct3"] }),
  block("c4", 32, { children: ["ct4"] }),
  block("ct1", 2, { text: { elements: [{ text_run: { content: "A" } }] } }),
  block("ct2", 2, { text: { elements: [{ text_run: { content: "B" } }] } }),
  block("ct3", 2, { text: { elements: [{ text_run: { content: "1" } }] } }),
  block("ct4", 2, { text: { elements: [{ text_run: { content: "2" } }] } }),
  block("img", 27, { image: { token: "img-token", width: 100, height: 50 } }),
  block("file", 23, { file: { file_token: "file-token" } }),
  block("grid", 24, { grid: { column_size: 2 }, children: ["col1"] }),
  block("col1", 25, {
    grid_column: { width_ratio: 50 },
    children: ["grid-img"],
  }),
  block("grid-img", 27, {
    image: { token: "grid-token", width: 10, height: 10 },
  }),
  block("mermaid", 40, {
    add_ons: { record: JSON.stringify({ data: "flowchart LR\n A-->B" }) },
  }),
  block("todo", 17, { todo: { style: { done: true } }, elements: [] }),
  block("quote", 34, { children: ["quote-text"] }),
  block("quote-text", 2, {
    text: { elements: [{ text_run: { content: "引用内容" } }] },
  }),
  block("divider", 22, {}),
  block("callout", 19, { children: ["callout-p"] }),
  block("callout-p", 2, {
    text: { elements: [{ text_run: { content: "提示内容" } }] },
  }),
  block("board", 43, { board: { token: "board-token" } }),
  block("bitable", 18, { bitable: { token: "app-token" } }),
  block("mention", 2, {
    text: { elements: [{ mention_user: { name: "袁秀磊", user_id: "ou_a" } }] },
  }),
];

describe("blocksToEditorDocument", () => {
  const document = blocksToEditorDocument(blocks);

  it("wraps blocks in a schema version 2 document", () => {
    expect(document.schemaVersion).toBe(2);
    expect(document.children.length).toBeGreaterThan(0);
  });

  it("keeps inline link URLs and mention display names", () => {
    const source = [
      block("page", 1, { children: ["p-link"] }),
      block("p-link", 2, {
        text: {
          elements: [
            {
              text_run: {
                text: "官网",
                text_element_style: { link: { url: "https://example.com" } },
              },
            },
            { mention_user: { user_id: "ou_a" } },
          ],
        },
      }),
    ];
    const named = withMentionNames(source, { ou_a: "袁秀磊" });
    const doc = blocksToEditorDocument(named);
    const paragraph = doc.children.find((node) =>
      JSON.stringify(node).includes("官网"),
    ) as unknown as {
      children: { type?: string; url?: string; text?: string; children?: { text?: string }[] }[];
    };
    expect(paragraph.children[0]).toMatchObject({
      type: "link",
      url: "https://example.com",
      children: [{ text: "官网" }],
    });
    expect(JSON.stringify(paragraph)).toContain("@袁秀磊");
  });

  it("converts Feishu doc mentions and docs links into inline links", () => {
    const doc = blocksToEditorDocument([
      block("page", 1, { children: ["p-doc"] }),
      block("p-doc", 2, {
        text: {
          elements: [
            {
              mention_doc: {
                token: "doc-token",
                title: "经营损益报表",
                url: "https://example.feishu.cn/docx/doc-token",
              },
            },
            { text_run: { text: " 和 " } },
            {
              docs_link: {
                title: "技术设计方案",
                url: "https://example.feishu.cn/wiki/node-token",
              },
            },
          ],
        },
      }),
    ]);
    const paragraph = doc.children.find((node) =>
      JSON.stringify(node).includes("经营损益报表"),
    ) as unknown as {
      children: {
        type?: string;
        url?: string;
        text?: string;
        children?: { text?: string }[];
      }[];
    };
    expect(paragraph.children[0]).toMatchObject({
      type: "link",
      url: "https://example.feishu.cn/docx/doc-token",
      children: [{ text: "经营损益报表" }],
    });
    expect(paragraph.children[2]).toMatchObject({
      type: "link",
      url: "https://example.feishu.cn/wiki/node-token",
      children: [{ text: "技术设计方案" }],
    });
    // The interim text keeps the space between the two links.
    expect(paragraph.children[1]).toEqual({ text: " 和 " });
  });

  it("maps headings and flat list paragraphs", () => {
    const heading = document.children.find(
      (node) => node.type === "paragraph" && node.title === "h1",
    );
    expect(heading).toBeDefined();
    const bullets = document.children.filter(
      (node) => node.type === "paragraph" && node.list === "ul",
    );
    expect(bullets).toHaveLength(3);
    expect(
      bullets.map((node) => (node.children[0] as { text: string }).text),
    ).toEqual(["要点一", "子要点", "要点二"]);
    expect(bullets[1]).toMatchObject({ indentation: 1 });
  });

  it("keeps ordered lists, code and quotes", () => {
    expect(
      document.children.some(
        (node) => node.type === "paragraph" && node.list === "ol",
      ),
    ).toBe(true);
    const code = document.children.find((node) => node.type === "code-block");
    expect(code).toMatchObject({ language: "text", code: "const a = 1;" });
    const quote = document.children.find(
      (node) => node.type === "paragraph" && node.quote === true,
    );
    expect(quote).toBeDefined();
  });

  it("builds tables with rows and cells", () => {
    const table = document.children.find((node) => node.type === "table") as
      | {
          columns: unknown[];
          children: { type: string; children: unknown[] }[];
        }
      | undefined;
    expect(table?.columns).toHaveLength(2);
    expect(table?.children).toHaveLength(2);
    expect(table?.children[0]?.children).toHaveLength(2);
  });

  it("emits asset markers for images and attachments", () => {
    const json = JSON.stringify(document);
    expect(json).toContain("feishu-media:img-token");
    expect(json).toContain("feishu-media:grid-token");
    expect(json).toContain("feishu-file:file-token");
    expect(json).toContain("附件");
    expect(json).toContain("引用内容");
  });

  it("keeps Mermaid as a code block", () => {
    const mermaid = document.children.find(
      (node) => node.type === "code-block" && node.language === "mermaid",
    );
    expect(mermaid).toBeDefined();
  });

  it("renders todo and divider", () => {
    const todo = document.children.find(
      (node) => node.type === "paragraph" && node.list === "checkbox",
    );
    expect(todo).toMatchObject({ checked: true });
    const divider = document.children.find((node) => node.type === "divider");
    expect(divider).toBeDefined();
    expect(divider?.children).toEqual([{ text: "" }]);
  });

  it("renders video and audio blocks as media nodes", () => {
    const doc = blocksToEditorDocument([
      block("page", 1, { children: ["v", "a"] }),
      block("v", 25, { video: { token: "video-token", name: "演示.mp4" } }),
      block("a", 24, { audio: { token: "audio-token" } }),
    ]);
    const video = doc.children.find((node) => node.type === "video");
    expect(video).toMatchObject({ path: "feishu-video:video-token" });
    const audio = doc.children.find(
      (node) => node.type === "attachment" && node.path === "feishu-file:audio-token",
    );
    expect(audio).toBeDefined();
  });

  it("renders @mentions as @name", () => {
    expect(JSON.stringify(document)).toContain("@袁秀磊");
  });

  it("renders callout children, board images and bitable placeholders", () => {
    const json = JSON.stringify(document);
    expect(json).toContain("提示内容");
    expect(json).toContain("feishu-board:board-token");
    expect(json).toContain("多维表格，未迁移");
  });

  it("maps merged cells and replaces nested tables", () => {
    const merged = blocksToEditorDocument([
      block("page", 1, { children: ["t3"] }),
      block("t3", 31, {
        table: {
          cells: ["c1", "c2", "c3", "c4"],
          property: {
            column_size: 2,
            merge_info: [
              { row_span: 1, col_span: 2 },
              { row_span: 1, col_span: 1 },
              { row_span: 1, col_span: 1 },
              { row_span: 1, col_span: 1 },
            ],
          },
        },
      }),
      block("c1", 32, { children: ["n1"] }),
      block("c2", 32, { children: ["n2"] }),
      block("c3", 32, { children: ["n3"] }),
      block("c4", 32, { children: ["n4"] }),
      block("n1", 2, { text: { elements: [{ text_run: { content: "a" } }] } }),
      block("n2", 2, { text: { elements: [{ text_run: { content: "b" } }] } }),
      block("n3", 2, { text: { elements: [{ text_run: { content: "c" } }] } }),
      block("n4", 2, { text: { elements: [{ text_run: { content: "d" } }] } }),
    ]);
    const table = merged.children.find(
      (node) => node.type === "table",
    ) as unknown as {
      merges: { rowIds: string[]; columnIds: string[] }[];
    };
    expect(table.merges!).toHaveLength(1);
    expect(table.merges![0]!.columnIds).toHaveLength(2);
    expect(table.merges![0]!.rowIds).toHaveLength(1);
  });

  it("keeps images inside table cells", () => {
    const tableWithImage = blocksToEditorDocument([
      block("page", 1, { children: ["table2"] }),
      block("table2", 31, {
        table: { cells: ["c1"], property: { column_size: 1 } },
      }),
      block("c1", 32, { children: ["pic"] }),
      block("pic", 27, { image: { token: "cell-image" } }),
    ]);
    expect(JSON.stringify(tableWithImage)).toContain("feishu-media:cell-image");
  });

  it("keeps unknown blocks' children instead of dropping content", () => {
    const withUnknown = blocksToEditorDocument([
      block("page2", 1, { children: ["unknown"] }),
      block("unknown", 99, { children: ["unknown-text"] }),
      block("unknown-text", 2, {
        text: { elements: [{ text_run: { content: "保底内容" } }] },
      }),
    ]);
    expect(JSON.stringify(withUnknown)).toContain("保底内容");
  });

  it("fails when the page block is missing", () => {
    expect(() => blocksToEditorDocument([block("x", 2, {})])).toThrow(
      /根 block/,
    );
  });
});

describe("titleFromBlocks", () => {
  it("uses the first non-empty text and caps at 160 characters", () => {
    expect(titleFromBlocks(blocks)).toBe("标题一");
    const long = "长".repeat(300);
    const doc = [
      block("page", 1, { children: ["t"] }),
      block("t", 2, { text: { elements: [{ text_run: { content: long } }] } }),
    ];
    expect(titleFromBlocks(doc)).toHaveLength(160);
  });

  it("falls back when the document is empty", () => {
    expect(titleFromBlocks([block("page", 1, {})], "默认标题")).toBe(
      "默认标题",
    );
  });
});

describe("embedded sheet blocks", () => {
  it("renders block_type 30 as an inline marker link in a paragraph", () => {
    const document = blocksToEditorDocument([
      block("page", 1, { children: ["sheet"] }),
      block("sheet", 30, { sheet: { token: "shtcnEmbedded" } }),
    ]);
    expect(document.children).toHaveLength(1);
    const paragraph = document.children[0] as unknown as {
      type: string;
      children: {
        id?: string;
        type?: string;
        url?: string;
        children?: { text?: string }[];
      }[];
    };
    expect(paragraph.type).toBe("paragraph");
    const link = paragraph.children.find((child) => child.type === "link");
    expect(link).toMatchObject({
      url: "feishu-sheet:shtcnEmbedded",
      children: [{ text: "内嵌电子表格（待迁移）" }],
    });
    expect(link?.id).toBeTruthy();
    // Block-level links are ignored by the Doca editor.
    expect(document.children.some((node) => node.type === "link")).toBe(false);
  });

  it("rejects an embedded sheet that has no token", () => {
    expect(() => blocksToEditorDocument([
      block("page", 1, { children: ["sheet"] }),
      block("sheet", 30, { sheet: {} }),
    ])).toThrow("电子表格缺少有效的来源标识");
  });
});

describe("malformed block placeholders", () => {
  it("preserves missing media placeholders and rejects a malformed table", () => {
    const document = blocksToEditorDocument([
      block("page", 1, { children: ["img", "file"] }),
      block("img", 27, {}),
      block("file", 23, {}),
    ]);
    const json = JSON.stringify(document);
    expect(json).toContain("图片缺少素材 token");
    expect(json).toContain("附件缺少素材 token");
    expect(() => blocksToEditorDocument([
      block("page", 1, { children: ["table"] }),
      block("table", 31, {}),
    ])).toThrow("普通表格的行列数");
  });
});
