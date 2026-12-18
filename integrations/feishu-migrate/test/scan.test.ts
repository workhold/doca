import { describe, expect, it } from "vitest";
import { parseSource as parseUrl, scanFeishuSource } from "../src/feishu/scan.js";
import { FeishuSheetExportError } from "../src/feishu/client.js";
import type { FeishuClient } from "../src/feishu/client.js";

function client(overrides: Partial<Record<keyof FeishuClient, unknown>> = {}) {
  return {
    getWikiNode: async (token: string) => ({
      spaceId: "space-1",
      nodeToken: "node-root",
      objToken: token,
      objType: "docx",
      title: "根文档",
      hasChild: true,
    }),
    listWikiChildren: async (_spaceId: string, parent: string) =>
      parent === "node-root"
        ? [
            {
              nodeToken: "node-a",
              objToken: "doc-a",
              objType: "docx",
              title: "A",
              hasChild: false,
            },
            {
              nodeToken: "node-b",
              objToken: "doc-b",
              objType: "sheet",
              title: "B",
              hasChild: false,
            },
          ]
        : [],
    ...overrides,
  } as unknown as FeishuClient;
}

describe("scanFeishuSource", () => {
  it("scans children, keeps docx and supports sheets", async () => {
    const result = await scanFeishuSource(client(), {
      source: "https://example.feishu.cn/wiki/root-token",
      includeChildren: true,
    });
    expect(result.items.map((item) => item.token)).toEqual([
      "root-token",
      "doc-a",
      "doc-b",
    ]);
    expect(
      result.items.find((item) => item.token === "doc-a")?.parentToken,
    ).toBe("root-token");
    expect(result.summary.supported).toBe(3);
  });

  it("prefetches multiple child directory listings concurrently", async () => {
    let active = 0;
    let peak = 0;
    const result = await scanFeishuSource(
      client({
        listWikiChildren: async (_spaceId: string, parent: string) => {
          if (parent === "node-root")
            return ["a", "b", "c", "d"].map((suffix) => ({
              nodeToken: `node-${suffix}`,
              objToken: `doc-${suffix}`,
              objType: "docx",
              title: suffix.toUpperCase(),
              hasChild: true,
            }));
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((resolve) => setTimeout(resolve, 20));
          active -= 1;
          return [];
        },
      }),
      {
        source: "https://example.feishu.cn/wiki/root-token",
        includeChildren: true,
      },
    );
    expect(peak).toBeGreaterThan(1);
    expect(result.items.map((item) => item.token)).toEqual([
      "root-token",
      "doc-a",
      "doc-b",
      "doc-c",
      "doc-d",
    ]);
  });

  it("treats a plain docx token as a single document", async () => {
    const result = await scanFeishuSource(
      client({
        getWikiNode: async () => {
          throw new Error("not wiki");
        },
      }),
      { source: "docx-token", includeChildren: true },
    );
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.token).toBe("docx-token");
    expect(result.items[0]?.level).toBe(0);
  });

  it("flattens unsupported parents and keeps children under nearest supported node", async () => {
    const result = await scanFeishuSource(
      client({
        getWikiNode: async () => ({
          spaceId: "space-1",
          nodeToken: "node-sheet",
          objToken: "sheet-token",
          objType: "bitable",
          title: "Base",
          hasChild: true,
        }),
        listWikiChildren: async () => [
          {
            nodeToken: "n1",
            objToken: "doc-1",
            objType: "docx",
            title: "子文档",
            hasChild: false,
          },
        ],
      }),
      {
        source: "https://example.feishu.cn/wiki/node-sheet",
        includeChildren: true,
      },
    );
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      token: "doc-1",
      level: 0,
      parentToken: null,
    });
    expect(result.summary.unsupported).toBe(1);
  });
});

describe("scan hierarchy and ordering", () => {
  const tree = (overrides: Partial<Record<keyof FeishuClient, unknown>> = {}) =>
    client({
      getWikiNode: async (token: string) => ({
        spaceId: "space-1",
        nodeToken: "node-root",
        objToken: token,
        objType: "docx",
        title: "根文档",
        hasChild: true,
      }),
      listWikiChildren: async (_spaceId: string, parent: string) => {
        if (parent === "node-root")
          return [
            {
              nodeToken: "node-s1",
              objToken: "sheet-1",
              objType: "sheet",
              title: "",
              hasChild: true,
            },
            {
              nodeToken: "node-d2",
              objToken: "doc-2",
              objType: "docx",
              title: "文档二",
              hasChild: false,
            },
            {
              nodeToken: "node-b3",
              objToken: "base-3",
              objType: "bitable",
              title: "Base 三",
              hasChild: true,
            },
          ];
        if (parent === "node-s1")
          return [
            {
              nodeToken: "node-s1a",
              objToken: "sheet-1a",
              objType: "docx",
              title: "子 A",
              hasChild: false,
            },
            {
              nodeToken: "node-s1b",
              objToken: "sheet-1b",
              objType: "docx",
              title: "子 B",
              hasChild: false,
            },
          ];
        if (parent === "node-b3")
          return [
            {
              nodeToken: "node-b3c",
              objToken: "doc-b3c",
              objType: "docx",
              title: "Base 子文档",
              hasChild: false,
            },
          ];
        return [];
      },
      ...overrides,
    });

  it("keeps stable sibling order and levels across runs", async () => {
    const first = await scanFeishuSource(tree(), {
      source: "https://example.feishu.cn/wiki/root-token",
      includeChildren: true,
    });
    const second = await scanFeishuSource(tree(), {
      source: "https://example.feishu.cn/wiki/root-token",
      includeChildren: true,
    });
    const order = first.items.map((item) => item.token);
    expect(order).toEqual([
      "root-token",
      "sheet-1",
      "doc-2",
      "sheet-1a",
      "sheet-1b",
      "doc-b3c",
    ]);
    expect(second.items.map((item) => item.token)).toEqual(order);
    expect(
      first.items.map((item) => [item.token, item.level, item.parentToken]),
    ).toEqual([
      ["root-token", 0, null],
      ["sheet-1", 1, "root-token"],
      ["doc-2", 1, "root-token"],
      ["sheet-1a", 2, "sheet-1"],
      ["sheet-1b", 2, "sheet-1"],
      ["doc-b3c", 1, "root-token"],
    ]);
  });

  it("falls back to the token for empty titles", async () => {
    const result = await scanFeishuSource(tree(), {
      source: "https://example.feishu.cn/wiki/root-token",
      includeChildren: true,
    });
    expect(result.items.find((item) => item.token === "sheet-1")?.title).toBe(
      "sheet-1",
    );
  });

  it("marks Base unsupported with a reason and the wiki URL", async () => {
    const result = await scanFeishuSource(tree(), {
      source: "https://example.feishu.cn/wiki/root-token",
      includeChildren: true,
    });
    expect(result.unsupportedItems).toEqual([
      expect.objectContaining({
        token: "base-3",
        type: "bitable",
        title: "Base 三",
        parentToken: "root-token",
        url: "https://example.feishu.cn/wiki/node-b3",
        reason: expect.stringContaining("多维表格"),
      }),
    ]);
    expect(result.summary.unsupported).toBe(1);
  });
});

describe("source URL parsing", () => {
  it("accepts standalone sheet and Base URLs", () => {
    expect(
      parseUrl("https://example.feishu.cn/sheets/shtcnAbc123"),
    ).toEqual({
      token: "shtcnAbc123",
      origin: "https://example.feishu.cn",
      kind: "sheet",
    });
    expect(
      parseUrl("https://example.feishu.cn/base/appAbc123"),
    ).toEqual({
      token: "appAbc123",
      origin: "https://example.feishu.cn",
      kind: "base",
    });
    expect(
      parseUrl("https://example.feishu.cn/board/brdAbc123"),
    ).toEqual({
      token: "brdAbc123",
      origin: "https://example.feishu.cn",
      kind: "board",
    });
  });

  it("marks a standalone board URL unsupported with its URL", async () => {
    const result = await scanFeishuSource(
      client({
        getWikiNode: async () => {
          throw new Error("not wiki");
        },
      }),
      {
        source: "https://example.feishu.cn/board/brdAbc123",
        includeChildren: true,
      },
    );
    expect(result.items).toEqual([]);
    expect(result.unsupportedItems[0]).toMatchObject({
      type: "board",
      url: "https://example.feishu.cn/board/brdAbc123",
      reason: expect.stringContaining("画板"),
    });
  });

  it("detects a bare spreadsheet token without a URL", async () => {
    const result = await scanFeishuSource(
      client({
        getWikiNode: async () => {
          throw new Error("not wiki");
        },
        getSpreadsheetMeta: async () => ({ title: "裸表" }),
      }),
      { source: "shtcnRawToken", includeChildren: true },
    );
    expect(result.root).toMatchObject({
      token: "shtcnRawToken",
      type: "sheet",
      title: "裸表",
    });
    expect(result.items[0]).toMatchObject({ type: "sheet", title: "裸表" });
  });

  it("marks a bare Base token unsupported", async () => {
    const result = await scanFeishuSource(
      client({
        getWikiNode: async () => {
          throw new Error("not wiki");
        },
        getSpreadsheetMeta: async () => {
          throw new FeishuSheetExportError(
            "TOKEN_TYPE_INVALID",
            "不是独立电子表格",
            {
              code: "TOKEN_TYPE_INVALID",
              tokenPrefix: "appAbc",
              tokenLength: 12,
              detectedType: "bitable",
            },
            404,
          );
        },
      }),
      { source: "appAbcToken", includeChildren: true },
    );
    expect(result.items).toEqual([]);
    expect(result.unsupportedItems[0]).toMatchObject({
      token: "appAbcToken",
      type: "bitable",
      reason: expect.stringContaining("多维表格"),
    });
  });

  it("scans a standalone sheet URL as a supported sheet item", async () => {
    const result = await scanFeishuSource(
      client({
        getWikiNode: async () => {
          throw new Error("not wiki");
        },
        getSpreadsheetMeta: async () => ({ title: "销售数据" }),
      }),
      {
        source: "https://example.feishu.cn/sheets/shtcnAbc123",
        includeChildren: true,
      },
    );
    expect(result.root).toMatchObject({
      token: "shtcnAbc123",
      type: "sheet",
      title: "销售数据",
    });
    expect(result.items).toEqual([
      expect.objectContaining({
        token: "shtcnAbc123",
        type: "sheet",
        level: 0,
        title: "销售数据",
        url: "https://example.feishu.cn/sheets/shtcnAbc123",
      }),
    ]);
  });

  it("marks a standalone Base URL unsupported with its URL", async () => {
    const result = await scanFeishuSource(
      client({
        getWikiNode: async () => {
          throw new Error("not wiki");
        },
      }),
      {
        source: "https://example.feishu.cn/base/appAbc123",
        includeChildren: true,
      },
    );
    expect(result.items).toEqual([]);
    expect(result.unsupportedItems).toEqual([
      expect.objectContaining({
        token: "appAbc123",
        type: "bitable",
        url: "https://example.feishu.cn/base/appAbc123",
        reason: expect.stringContaining("多维表格"),
      }),
    ]);
  });
});
