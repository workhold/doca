import { describe, expect, it } from "vitest";
import { FeishuClient } from "../src/feishu/client.js";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("FeishuClient token fallback", () => {
  it("retries a rejected tenant token with the saved user token", async () => {
    const auth: string[] = [];
    const client = new FeishuClient("tenant-token", {
      fallbackAccessToken: "user-token",
      fetch: (async (input: URL | RequestInfo, init?: RequestInit) => {
        const url = input instanceof URL ? input : new URL(String(input));
        const authorization = String(
          (init?.headers as Record<string, string> | undefined)?.Authorization,
        );
        auth.push(authorization);
        if (authorization === "Bearer tenant-token")
          return response({ code: 99991672, msg: "no document access" }, 403);
        if (url.pathname.endsWith("/authen/v1/user_info"))
          return response({ code: 0, msg: "ok", data: { name: "张三", open_id: "ou_1" } });
        return response({ code: 0, msg: "ok", data: {} });
      }) as typeof globalThis.fetch,
    });

    await expect(client.verifyToken()).resolves.toEqual({
      name: "张三",
      openId: "ou_1",
    });
    expect(auth).toEqual(["Bearer tenant-token", "Bearer user-token"]);
  });

  it("does not loop when the fallback token is also rejected", async () => {
    const client = new FeishuClient("tenant-token", {
      fallbackAccessToken: "user-token",
      fetch: (async () =>
        response({ code: 99991672, msg: "no document access" }, 403)) as typeof globalThis.fetch,
    });
    await expect(client.verifyToken()).rejects.toMatchObject({ status: 403 });
  });
});
