import { describe, expect, it, vi } from "vitest";
import {
  DocaImportError,
  linkifyFileItems,
  replaceAssetMarkers,
} from "../src/doca/import-port.js";
import { DocaHttpClient } from "../src/doca/http-client.js";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function client(fetchMock: unknown): DocaHttpClient {
  return new DocaHttpClient({
    baseUrl: "https://doca.example/api/v1/",
    sessionCookie: "session",
    fetch: fetchMock as typeof globalThis.fetch,
    maxRetries: 0,
  });
}

describe("DocaHttpClient", () => {
  it("creates a document, uploads an asset and imports content", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(
      async (input: URL | RequestInfo, init?: RequestInit) => {
        const url = input instanceof URL ? input : new URL(String(input));
        calls.push(`${init?.method ?? "GET"} ${url.pathname}${url.search}`);
        if (url.pathname.endsWith("/resources"))
          return response({ id: "doc-1" });
        if (url.pathname.endsWith("/assets"))
          return response({ id: "asset-1" });
        if (url.pathname.endsWith("/import-initial"))
          return response({ ok: true });
        if (url.pathname.endsWith("/resources/doc-1"))
          return response({ resource: { version: 1 } });
        if (url.pathname.endsWith("/trash")) return response({ ok: true });
        return response({}, 404);
      },
    );
    const port = client(fetchMock);
    const { resourceId } = await port.createDocument({
      format: "rich_text",
      title: "标题",
      libraryId: "lib-1",
    });
    const assetId = await port.uploadAsset(resourceId, {
      marker: "feishu-media:t",
      name: "a.png",
      mimeType: "image/png",
      bytes: new Uint8Array([1]),
    });
    await port.importContent(resourceId, {
      format: "rich_text",
      content: { path: assetId },
    });
    expect(assetId).toEqual({ kind: "asset", id: "asset-1" });
    expect(calls[0]).toContain("POST /api/v1/resources");
    expect(calls[1]).toContain("POST /api/v1/assets");
    expect(calls[2]).toContain("import-initial");
  });

  it("creates an incomplete-confirmation comment with a null parent", async () => {
    let body: unknown;
    const fetchMock = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = input instanceof URL ? input : new URL(String(input));
      if (url.pathname.endsWith("/resources/doc-1/comments")) {
        body = JSON.parse(String(init?.body));
        return response({ ok: true });
      }
      return response({}, 404);
    });
    await client(fetchMock).addComment("doc-1", "核对说明");
    expect(body).toMatchObject({ parentId: null });
  });

  it("does not retry document creation", async () => {
    let attempts = 0;
    const fetchMock = vi.fn(async () => {
      attempts += 1;
      return response({}, 500);
    });
    await expect(
      client(fetchMock).createDocument({
        format: "rich_text",
        title: "t",
        libraryId: "l",
      }),
    ).rejects.toBeInstanceOf(DocaImportError);
    expect(attempts).toBe(1);
  });

  it("falls back to files/items above 20 MiB", async () => {
    const paths: string[] = [];
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      const url = input instanceof URL ? input : new URL(String(input));
      paths.push(url.pathname);
      return response({ id: "file-1" });
    });
    const uploaded = await client(fetchMock).uploadAsset("doc-1", {
      marker: "m",
      name: "big.bin",
      mimeType: "application/octet-stream",
      bytes: new Uint8Array(21 * 1024 * 1024),
    });
    expect(uploaded).toEqual({ kind: "fileItem", id: "file-1" });
    expect(paths[0]).toContain("/api/v1/files/items");
  });

  it("uses the markdown endpoint for markdown content", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      const url = input instanceof URL ? input : new URL(String(input));
      calls.push(url.pathname);
      return response({ ok: true });
    });
    await client(fetchMock).importContent("doc-1", {
      format: "markdown",
      content: "# 标题",
    });
    expect(calls).toContain("/api/v1/resources/doc-1/import-markdown-initial");
  });

  it("reports 409 so the caller can reconcile instead of retrying", async () => {
    const fetchMock = vi.fn(async () => new Response("", { status: 409 }));
    const port = new DocaHttpClient({
      baseUrl: "https://doca.example/api/v1",
      sessionCookie: "s",
      fetch: fetchMock as unknown as typeof globalThis.fetch,
      maxRetries: 0,
    });
    await expect(
      port.importContent("doc-1", { format: "rich_text", content: {} }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("normalizes a base URL without a trailing slash", async () => {
    const paths: string[] = [];
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      const url = input instanceof URL ? input : new URL(String(input));
      paths.push(url.pathname);
      return response({ id: "doc-1" });
    });
    const port = new DocaHttpClient({
      baseUrl: "https://doca.example/api/v1",
      sessionCookie: "s",
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    });
    await port.createDocument({
      format: "rich_text",
      title: "t",
      libraryId: "l",
    });
    expect(paths[0]).toBe("/api/v1/resources");
  });

  it("reports an expired session", async () => {
    const valid = client(async () => response({ user: { id: "u" } }));
    await expect(valid.sessionValid()).resolves.toBe(true);
    const expired = client(async () =>
      response({ message: "unauthorized" }, 401),
    );
    await expect(expired.sessionValid()).resolves.toBe(false);
  });

  it("trashes a document using its current version", async () => {
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      const url = input instanceof URL ? input : new URL(String(input));
      if (url.pathname.endsWith("/resources/doc-1"))
        return response({ resource: { version: 3 } });
      if (url.pathname.endsWith("/trash")) return response({ ok: true });
      return response({}, 404);
    });
    await expect(
      client(fetchMock).trashDocument("doc-1"),
    ).resolves.toBeUndefined();
  });
});

describe("replaceAssetMarkers", () => {
  it("replaces markers in nested content without mutating the input", () => {
    const content = {
      type: "image",
      path: "feishu-media:t",
      nested: ["feishu-file:f"],
    };
    const result = replaceAssetMarkers(
      content,
      new Map([
        ["feishu-media:t", "asset-1"],
        ["feishu-file:f", "asset-2"],
      ]),
    );
    expect(result).toEqual({
      type: "image",
      path: "asset-1",
      nested: ["asset-2"],
    });
    expect(content.path).toBe("feishu-media:t");
  });
});

describe("linkifyFileItems", () => {
  it("turns an oversized attachment into a paragraph with an inline link", () => {
    const content = {
      schemaVersion: 2,
      children: [
        {
          id: "f1",
          type: "attachment",
          name: "大附件.pdf",
          path: "feishu-file:file-token",
          children: [{ text: "" }],
        },
      ],
    };
    const result = linkifyFileItems(
      content,
      new Map([
        [
          "feishu-file:file-token",
          { url: "/api/v1/files/items/f1/content", label: "大附件.pdf" },
        ],
      ]),
    ) as {
      children: {
        type: string;
        children: { type?: string; url?: string; text?: string }[];
      }[];
    };
    const paragraph = result.children[0]!;
    expect(paragraph.type).toBe("paragraph");
    expect(paragraph.children[0]).toEqual({ text: "大附件.pdf：" });
    expect(paragraph.children[1]).toMatchObject({
      type: "link",
      url: "/api/v1/files/items/f1/content",
      children: [{ text: "/api/v1/files/items/f1/content" }],
    });
  });
});
