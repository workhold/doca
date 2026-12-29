import { afterEach, expect, it, vi } from "vitest";
import { gatewayTransport } from "@core/modules/ai/gateway.js";
import { resolveGatewayAccess } from "@core/modules/ai/hub.js";
import type { DB } from "@db/index.js";
import type { AIModel } from "@core/modules/ai/config.js";

const host = "https://proxy.invalid";
const transient = {
  gateway: "magpie",
  origin: "https://PROXY.invalid:443/",
  apiKey: "fixture",
};
const resolve = (basePath?: string, origin = transient.origin) =>
  resolveGatewayAccess({} as DB, { ...transient, origin, basePath });

afterEach(() => vi.unstubAllEnvs());

it("checks operator trust in both the exact origin and custom inference base", async () => {
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", host);
  vi.stubEnv("DOCA_AI_HUB_GATEWAY_BASES", "");
  for (const base of ["", "/", "/api/v1", "/v1beta/", "/v1", "/v2"]) {
    expect((await resolve(base)).baseUrl).toBe(host + base.replace(/\/$/, ""));
  }
  expect((await resolve()).baseUrl).toBe(host + "/v1");
  await expect(resolve("/gateway/v1")).rejects.toMatchObject({ status: 400 });
  vi.stubEnv(
    "DOCA_AI_HUB_GATEWAY_BASES",
    "https://PROXY.invalid:443/gateway/v1/",
  );
  expect((await resolve("/gateway/v1/")).baseUrl).toBe(host + "/gateway/v1");
  for (const other of ["/other/v1", "/gateway/v2", "/Gateway/v1"])
    await expect(resolve(other)).rejects.toMatchObject({ status: 400 });
  vi.stubEnv(
    "DOCA_AI_HUB_ALLOWED_ORIGINS",
    "https://proxy.invalid:8443,https://other.invalid",
  );
  await expect(resolve("/gateway/v1")).rejects.toMatchObject({ status: 400 });
  await expect(
    resolve("/gateway/v1", "https://other.invalid"),
  ).rejects.toMatchObject({ status: 400 });
});

it("never turns even explicitly listed management or ambiguous paths into inference routes", async () => {
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", host);
  for (const origin of [
    host + "/?",
    host + "#",
    host + "/.",
    "https://user@proxy.invalid",
    "https://@proxy.invalid",
    host + "/%2f",
    "file://proxy.invalid",
  ])
    await expect(resolve("/v1", origin)).rejects.toMatchObject({ status: 400 });
  for (const path of [
    "/admin/v1",
    "/Admin/v1",
    "/key/v1",
    "/keys/v1",
    "/api/channel/v1",
    "/billing/v1",
    "/management/v1",
    "/api-key/v1",
    "/admin-api/v1",
    "/key",
    "/gateway/../v1",
    "/gateway//v1",
    "/gateway%2fadmin/v1",
    "/%2e%2e/v1",
    "/relay\\api/v1",
    "/gateway/v1#",
    "/gateway/v1?",
    "/gateway/v1/models",
    "/gateway/v1//",
  ]) {
    vi.stubEnv("DOCA_AI_HUB_GATEWAY_BASES", host + path);
    await expect(resolve(path), path).rejects.toMatchObject({ status: 400 });
  }
});

it("permits only the declared inference operation at send time, even after resolution", async () => {
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", host);
  const baseUrl = host + "/v1";
  const transport = vi.fn(async () => Response.json({}));
  for (const [fields, suffix] of [
    [{ apiMode: "chat" }, "/chat/completions"],
    [{ apiMode: "responses" }, "/responses"],
    [{ embedding: true }, "/embeddings"],
    [{ rerank: true }, "/rerank"],
  ] as const) {
    const send = gatewayTransport(
      { ...fields, gateway: true, baseUrl } as AIModel,
      transport as typeof fetch,
    );
    const url = baseUrl + suffix;
    await send(url, { method: "POST" });
    expect(transport).toHaveBeenLastCalledWith(url, {
      method: "POST",
      redirect: "error",
    });
    for (const invalid of [
      url + "?key",
      url + "#",
      baseUrl + "/admin",
      baseUrl + "/models",
      host + suffix,
    ])
      await expect(send(invalid, { method: "POST" })).rejects.toThrow();
    await expect(send(url, { method: "GET" })).rejects.toThrow();
    vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", "");
    await expect(send(url, { method: "POST" })).rejects.toThrow();
    vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", host);
  }
  expect(transport).toHaveBeenCalledTimes(4);
});
