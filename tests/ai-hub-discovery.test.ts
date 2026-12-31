import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addHubEntry, createHubEntry, gateways } from "@core/modules/ai/hub.js";
import { createUser } from "@core/modules/identity/passwords.js";
import type { DB } from "@db/index.js";
import { discoverHubModels } from "@server/services/ai/hub-discovery.js";
import { openTestDatabase } from "./database.js";

const origin = "https://models.invalid",
  apiKey = randomUUID();
const input = { gateway: "litellm", origin, apiKey };
const reply = () => Response.json({ data: [{ id: "alpha" }] });
let db: DB, admin: string;
beforeEach(async () => {
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", origin);
  vi.stubEnv("DOCA_AI_HUB_GATEWAY_BASES", origin + "/gateway/v1");
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  admin = (
    await createUser(
      db,
      { login: "owner", displayName: "Owner", password: randomUUID() },
      { bootstrap: true },
    )
  ).id;
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await db.destroy();
});
function run(
  fetcher: typeof fetch,
  body: unknown = input,
  signal = new AbortController().signal,
) {
  return discoverHubModels(db, admin, body, fetcher, signal);
}
const audit = () =>
  db
    .selectFrom("security_audit")
    .selectAll()
    .where("action", "=", "ai.hub_discover")
    .execute();

it("uses one fixed GET on all five presets and exposes only distinct model IDs", async () => {
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({
      data: [
        { id: "Beta", api_key: apiKey, url: origin },
        { id: "A/B", name: apiKey },
        { id: "Beta" },
        { id: apiKey },
        { id: "prefix-" + apiKey },
        { id: "../admin" },
        { id: 3 },
        { id: "x".repeat(161) },
      ],
    }),
  );
  expect(gateways).toEqual([
    "magpie",
    "new-api",
    "bifrost",
    "litellm",
    "openai-compatible",
  ]);
  for (const gateway of gateways) {
    expect(await run(fetcher, { ...input, gateway })).toEqual({
      models: [{ id: "A/B" }, { id: "Beta" }],
      truncated: false,
    });
  }
  expect(fetcher).toHaveBeenCalledTimes(5);
  for (const [url, options] of fetcher.mock.calls) {
    expect(url).toBe(origin + "/v1/models");
    expect(options).toMatchObject({
      method: "GET",
      redirect: "error",
      signal: expect.any(AbortSignal),
    });
    expect(new Headers(options?.headers).get("authorization")).toBe(
      "Bearer " + apiKey,
    );
    expect(options?.body).toBeUndefined();
  }
  const entries = await audit();
  expect(entries).toHaveLength(5);
  expect(JSON.parse(entries[0]!.details)).toMatchObject({
    ok: true,
    attempts: 1,
    count: 2,
  });
  for (const value of [origin, apiKey, "Beta"])
    expect(JSON.stringify(entries)).not.toContain(value);
  for (const table of [
    "ai_calls",
    "ai_hub_catalog",
    "ai_hub_credentials",
    "ai_hub_slots",
  ] as const)
    expect(await db.selectFrom(table).selectAll().execute()).toEqual([]);
});

it("resolves sealed gateway credentials at their original reverse proxy base only", async () => {
  const params = {
    ...input,
    provider: "compatible",
    basePath: "/gateway/v1/",
    model: "demo",
    alias: "Demo",
    capabilities: ["chat"],
  };
  const gateway = await addHubEntry(
    db,
    admin,
    createHubEntry.parse({ ...params, source: "gateway" }),
  );
  const direct = await addHubEntry(
    db,
    admin,
    createHubEntry.parse({
      ...params,
      gateway: undefined,
      basePath: "/v1",
      source: "direct",
    }),
  );
  const request = vi.fn<typeof fetch>(async () => reply());
  expect((await run(request, { modelId: gateway.id })).models).toEqual([
    { id: "alpha" },
  ]);
  expect(request.mock.calls[0]?.[0]).toBe(origin + "/gateway/v1/models");
  expect(
    new Headers(request.mock.calls[0]?.[1]?.headers).get("authorization"),
  ).toBe("Bearer " + apiKey);
  for (const body of [
    { modelId: direct.id },
    { modelId: gateway.id, origin },
    { ...input, modelId: gateway.id },
    { ...input, basePath: "/admin" },
    { ...input, path: "/models" },
    { ...input, gateway: "other" },
  ]) {
    await expect(run(request, body)).rejects.toMatchObject({ status: 400 });
  }
  vi.stubEnv("DOCA_AI_HUB_GATEWAY_BASES", "");
  await expect(run(request, { modelId: gateway.id })).rejects.toMatchObject({
    status: 400,
  });
  expect(request).toHaveBeenCalledTimes(1);
});

it("applies the 500 row cap after ID validation and deduplication", async () => {
  const ids = Array.from({ length: 501 }, (_, n) => ({
    id: "m" + String(n).padStart(3, "0"),
  }));
  const result = await run(async () =>
    Response.json({ data: [ids[0], ...ids] }),
  );
  expect(result).toEqual({ models: ids.slice(0, 500), truncated: true });
});

it("allows exactly one retry for a temporary read failure but no retry for policy or payload errors", async () => {
  for (const status of [0, 502, 503, 504]) {
    const request = vi
      .fn<typeof fetch>(async () => reply())
      .mockImplementationOnce(async () => {
        if (status === 0)
          throw Object.assign(new Error(apiKey), { code: "ECONNRESET" });
        return new Response(apiKey, { status });
      });
    expect((await run(request)).models).toEqual([{ id: "alpha" }]);
    expect(request).toHaveBeenCalledTimes(2);
  }
  const down = vi.fn<typeof fetch>(
    async () => new Response(apiKey, { status: 503 }),
  );
  await expect(run(down)).rejects.toMatchObject({
    status: 502,
    message: "ai_hub_discovery_failed",
  });
  expect(down).toHaveBeenCalledTimes(2);
  for (const response of [
    ...[302, 400, 401, 403, 404, 422, 429, 500].map(
      (status) => new Response(apiKey, { status }),
    ),
    new Response(
      new ReadableStream({
        cancel() {
          throw Object.assign(new Error(apiKey), { code: "ECONNRESET" });
        },
      }),
      { status: 429 },
    ),
    new Response(apiKey),
    Response.json({ models: [{ id: "private" }] }),
    Response.json({ data: [{}] }),
    new Response(new Uint8Array(1024 * 1024 + 1)),
    new Response("{}", { headers: { "content-length": "1048577" } }),
  ]) {
    const request = vi.fn<typeof fetch>(async () => response);
    await expect(run(request)).rejects.toMatchObject({
      status: 502,
      message: "ai_hub_discovery_failed",
    });
    expect(request).toHaveBeenCalledTimes(1);
  }
  const entries = await audit();
  expect(entries.map((r) => JSON.parse(r.details))).toContainEqual(
    expect.objectContaining({ ok: false, attempts: 2 }),
  );
  expect(JSON.stringify(entries)).not.toContain(apiKey);
});

it.each([200, 503])(
  "rechecks administrator and origin before retry or returning HTTP %i",
  async (status) => {
    const disallow = vi.fn<typeof fetch>(async () => {
      // An explicit non-matching allowlist exercises the policy rejection.
      // An empty allowlist intentionally permits administrator-entered
      // loopback, LAN and public origins in the current contract.
      vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", "https://other.invalid");
      return status === 200 ? reply() : new Response(null, { status });
    });
    await expect(run(disallow)).rejects.toMatchObject({ status: 400 });
    expect(disallow).toHaveBeenCalledTimes(1);
    vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", origin);
    const revoke = vi.fn<typeof fetch>(async () => {
      await db
        .updateTable("users")
        .set({ admin: 0 })
        .where("id", "=", admin)
        .execute();
      return status === 200 ? reply() : new Response(null, { status });
    });
    await expect(run(revoke)).rejects.toMatchObject({ status: 403 });
    await expect(run(revoke)).rejects.toMatchObject({ status: 403 });
    expect(revoke).toHaveBeenCalledTimes(1);
  },
);

it("shares a 15 second deadline across attempts and does not leak cancellation reasons", async () => {
  const cancel = new AbortController(),
    deadline = new AbortController();
  const timeout = vi
    .spyOn(AbortSignal, "timeout")
    .mockReturnValueOnce(deadline.signal);
  const ignored = vi
    .fn<typeof fetch>(async () => {
      deadline.abort();
      return new Promise<Response>(() => {});
    })
    .mockImplementationOnce(async () => new Response(null, { status: 503 }));
  await expect(run(ignored)).rejects.toMatchObject({
    status: 504,
    message: "ai_hub_discovery_timeout",
  });
  expect(timeout).toHaveBeenCalledWith(15000);
  expect(ignored).toHaveBeenCalledTimes(2);
  expect(ignored.mock.calls[0]?.[1]?.signal).toBe(
    ignored.mock.calls[1]?.[1]?.signal,
  );
  const aborting = vi.fn<typeof fetch>(async () => {
    cancel.abort(new Error(apiKey));
    return reply();
  });
  await expect(run(aborting, input, cancel.signal)).rejects.toMatchObject({
    status: 499,
    message: "ai_hub_discovery_cancelled",
  });
  await expect(run(aborting, input, cancel.signal)).rejects.toMatchObject({
    status: 499,
  });
  expect(aborting).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(await audit())).not.toContain(apiKey);
});

it("projects protocol candidates only from the requested model directory", async () => {
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({
      models: [
        { name: "models/gemini-test", apiKey },
        { name: "models/" + apiKey },
      ],
    }),
  );
  const result = await run(fetcher, {
    ...input,
    protocol: "gemini",
    providerFamily: "google",
    basePath: "/v1beta",
  });
  expect(result).toEqual({
    models: [{ id: "gemini-test" }],
    truncated: false,
    protocols: ["gemini"],
  });
  const [url, opts] = fetcher.mock.calls[0]!;
  expect(url).toBe(origin + "/v1beta/models");
  expect(new Headers(opts?.headers).get("x-goog-api-key")).toBe(apiKey);
  expect(JSON.stringify(result)).not.toContain(apiKey);
  const openai = await run(async () => reply(), {
    ...input,
    protocol: "openai_compatible",
    providerFamily: "compatible",
  });
  expect(openai).toMatchObject({
    protocols: ["openai_compatible", "openai_responses"],
  });
});
it("allows a keyless local directory without ever sending an empty credential", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => reply());
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", "");
  const local = {
    gateway: "openai-compatible",
    origin: "http://127.0.0.1:7997",
    protocol: "openai_compatible",
    providerFamily: "compatible",
  };
  expect(await run(fetcher, local)).toMatchObject({
    models: [{ id: "alpha" }],
  });
  expect(
    new Headers(fetcher.mock.calls[0]?.[1]?.headers).has("authorization"),
  ).toBe(false);
  await expect(run(fetcher, { ...local, origin })).rejects.toMatchObject({
    status: 400,
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
