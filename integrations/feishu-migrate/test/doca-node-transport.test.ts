import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DocaHttpClient } from "../src/doca/http-client.js";

let server: ReturnType<typeof createServer>;
let baseUrl = "";
let host = "";
let cookie = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    host = String(req.headers.host ?? "");
    cookie = String(req.headers.cookie ?? "");
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ user: { id: "u1", display_name: "用户", admin: true } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server address unavailable");
  baseUrl = `http://127.0.0.1:${address.port}/api/v1/`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

describe("DocaHttpClient node transport", () => {
  it("sends the configured public Host while connecting to the internal base URL", async () => {
    const client = new DocaHttpClient({
      baseUrl,
      origin: "https://doca.example.test",
      sessionCookie: "session-token",
    });
    await expect(client.currentUser()).resolves.toEqual({
      id: "u1",
      displayName: "用户",
      admin: true,
    });
    expect(host).toBe("doca.example.test");
    expect(cookie).toBe("doca_session=session-token");
  });
});
