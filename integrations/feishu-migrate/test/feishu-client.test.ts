import { describe, expect, it, vi } from "vitest";
import { FeishuApiError, FeishuClient } from "../src/feishu/client.js";

type Handler = (url: URL) => unknown;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function clientWith(handler: Handler): FeishuClient {
  const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
    const url = input instanceof URL ? input : new URL(String(input));
    const payload = handler(url);
    if (payload instanceof Response) return payload;
    return jsonResponse(payload);
  });
  return new FeishuClient("token", {
    fetch: fetchMock as unknown as typeof globalThis.fetch,
    sleep: async () => {},
  });
}

describe("FeishuClient", () => {
  it("uses the optional user token only for contact lookup", async () => {
    const auth: string[] = [];
    const client = new FeishuClient("tenant-token", {
      contactAccessToken: "user-token",
      fetch: (async (input: URL | RequestInfo, init?: RequestInit) => {
        const url = input instanceof URL ? input : new URL(String(input));
        const headers = (init?.headers ?? {}) as Record<string, string>;
        auth.push(headers.Authorization ?? "");
        if (url.pathname.startsWith("/open-apis/contact/"))
          return jsonResponse({
            code: 0,
            msg: "ok",
            data: { user: { name: "袁秀磊" } },
          });
        return jsonResponse({ code: 0, msg: "ok", data: {} });
      }) as typeof globalThis.fetch,
    });
    expect(await client.getUserName("ou_x")).toBe("袁秀磊");
    expect(auth).toEqual(["Bearer user-token"]);
  });

  it("falls back to a temporary media URL when direct download returns 400", async () => {
    const client = clientWith((url) => {
      if (url.pathname.endsWith("/batch_get_tmp_download_url"))
        return {
          code: 0,
          msg: "ok",
          data: {
            tmp_download_urls: [
              {
                file_token: "img-token",
                tmp_download_url: "https://files.example/img",
              },
            ],
          },
        };
      if (url.hostname === "files.example")
        return new Response(new Uint8Array([7, 8]), { status: 200 });
      return new Response("bad", { status: 400 });
    });
    const result = await client.downloadMedia("img-token");
    expect([...result.bytes]).toEqual([7, 8]);
  });

  it("paginates document blocks", async () => {
    const client = clientWith((url) => {
      const pageToken = url.searchParams.get("page_token");
      if (!pageToken) {
        return {
          code: 0,
          msg: "ok",
          data: {
            items: [{ block_id: "a", block_type: 2 }],
            has_more: true,
            page_token: "next",
          },
        };
      }
      return {
        code: 0,
        msg: "ok",
        data: { items: [{ block_id: "b", block_type: 2 }], has_more: false },
      };
    });
    const blocks = await client.listBlocks("doc");
    expect(blocks.map((block) => block.block_id)).toEqual(["a", "b"]);
  });

  it("queries four comment combinations and de-duplicates", async () => {
    const calls = new Set<string>();
    const client = clientWith((url) => {
      const key = `${url.searchParams.get("is_whole")}-${url.searchParams.get("is_solved")}`;
      calls.add(key);
      const isWhole = key.startsWith("true");
      const item = {
        comment_id: `c-${isWhole}`,
        user_id: "ou_a",
        is_whole: isWhole,
        is_solved: false,
      };
      return { code: 0, msg: "ok", data: { items: [item] } };
    });
    const bundle = await client.listComments("doc");
    expect([...calls].filter((key) => /^(true|false)-/.test(key)).length).toBe(
      4,
    );
    expect(bundle.whole).toHaveLength(1);
    expect(bundle.partial).toHaveLength(1);
  });

  it("paginates comments within one combination", async () => {
    const seenTokens: string[] = [];
    let page = 0;
    const client = clientWith((url) => {
      const token = url.searchParams.get("page_token");
      if (
        url.searchParams.get("is_whole") === "false" &&
        url.searchParams.get("is_solved") === "false"
      ) {
        if (!token) {
          page += 1;
          return {
            code: 0,
            msg: "ok",
            data: {
              items: [{ comment_id: "c1", user_id: "u", is_whole: false }],
              has_more: true,
              page_token: "p2",
            },
          };
        }
        seenTokens.push(token);
        page += 1;
        return {
          code: 0,
          msg: "ok",
          data: {
            items: [{ comment_id: "c2", user_id: "u", is_whole: false }],
            has_more: false,
          },
        };
      }
      return { code: 0, msg: "ok", data: { items: [], has_more: false } };
    });
    const bundle = await client.listComments("doc");
    expect(page).toBe(2);
    expect(seenTokens).toEqual(["p2"]);
    expect(bundle.partial).toHaveLength(2);
  });

  it("enforces the download limit without content-length", async () => {
    const client = clientWith((url) => {
      void url;
      return { code: 0, msg: "ok", data: {} };
    });
    const fetchImpl = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("0123456789"));
            controller.close();
          },
        }),
        { status: 200 },
      );
    const limited = new (
      client.constructor as typeof import("../src/feishu/client.js").FeishuClient
    )("token", {
      fetch: fetchImpl as unknown as typeof globalThis.fetch,
      sleep: async () => {},
    });
    await expect(limited.downloadMedia("m", 4)).rejects.toMatchObject({
      status: 413,
    });
  });

  it("uses the source file type and always loads replies", async () => {
    const queries: string[] = [];
    const client = clientWith((url) => {
      queries.push(url.pathname + "?" + url.searchParams.toString());
      if (url.pathname.endsWith("/replies"))
        return {
          code: 0,
          msg: "ok",
          data: {
            items: [
              {
                reply_id: "r1",
                user_id: "ou_a",
                content: { elements: [{ text_run: { text: "回复" } }] },
              },
            ],
            has_more: false,
          },
        };
      return {
        code: 0,
        msg: "ok",
        data: {
          items: [
            {
              comment_id: "c1",
              user_id: "ou_a",
              is_whole: false,
              reply_list: { replies: [] },
            },
          ],
          has_more: false,
        },
      };
    });
    const bundle = await client.listComments("sheet-token", "sheet");
    expect(queries.some((entry) => entry.includes("file_type=sheet"))).toBe(
      true,
    );
    expect(bundle.partial[0]?.reply_list?.replies).toHaveLength(1);
  });

  it("retries on 429 and then succeeds", async () => {
    let attempt = 0;
    const client = clientWith(() => {
      attempt += 1;
      if (attempt === 1) return new Response("", { status: 429 });
      return { code: 0, msg: "ok", data: { items: [], has_more: false } };
    });
    await expect(client.listBlocks("doc")).resolves.toEqual([]);
    expect(attempt).toBe(2);
  });

  it("throws a typed error for Feishu error codes", async () => {
    const client = clientWith(() => ({ code: 99991677, msg: "token expired" }));
    await expect(client.listBlocks("doc")).rejects.toThrow(/token expired/);
  });

  it("keeps Retry-After on a Feishu rate-limit error", async () => {
    const client = new FeishuClient("token", {
      maxRetries: 0,
      fetch: (async () =>
        new Response(JSON.stringify({ code: 99991400, msg: "rate limited" }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "7" },
        })) as typeof globalThis.fetch,
    });
    await expect(client.listBlocks("doc")).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 7000,
    });
  });

  it("propagates a rate limit from name lookup instead of marking the user missing", async () => {
    const client = clientWith(() => ({}));
    client.getUserName = async () => {
      throw new FeishuApiError(-1, "rate limited", 429);
    };
    await expect(client.resolveNamesDetailed(["ou_x"])).rejects.toMatchObject({
      status: 429,
    });
  });

  it("resolves names and falls back when a user is not visible", async () => {
    const client = clientWith((url) => {
      if (url.pathname.endsWith("/ou_visible")) {
        return { code: 0, msg: "ok", data: { user: { name: "袁秀磊" } } };
      }
      return { code: 99992351, msg: "invalid id" };
    });
    const names = await client.resolveNames([
      "ou_visible",
      "ou_hidden",
      "ou_visible",
    ]);
    expect(names).toEqual({ ou_visible: "袁秀磊" });
  });
});
