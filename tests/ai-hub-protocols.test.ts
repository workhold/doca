import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { addHubEntry, createHubEntry, hubModel } from "@core/modules/ai/hub.js";
import { createUser } from "@core/modules/identity/passwords.js";
import type { DB } from "@db/index.js";
import { probeHubModel } from "@server/services/ai/hub-probe.js";
import { createAIModel } from "@server/services/ai/providers.js";
import { responsesResponse } from "./ai-mock.js";
import { openTestDatabase } from "./database.js";

const origin = "https://gateway.invalid",
  base = origin + "/api/v1",
  apiKey = randomUUID();
let db: DB, admin: string;
beforeAll(async () => {
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", origin);
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  admin = (
    await createUser(
      db,
      { login: "owner", password: randomUUID(), displayName: "Owner" },
      { bootstrap: true },
    )
  ).id;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await db.destroy();
});

async function target(
  gateway: string,
  slot: "chat" | "embedding" | "rerank",
  extra: object = {},
) {
  const { id } = await addHubEntry(
    db,
    admin,
    createHubEntry.parse({
      provider: "compatible",
      source: "gateway",
      gateway,
      origin,
      basePath: "/api/v1/",
      apiKey,
      alias: "Fixture",
      capabilities: [slot],
      model: slot === "embedding" ? "doubao-embedding-vision" : "fixture",
      ...(slot === "embedding" && { dimensions: 3 }),
      ...extra,
    }),
  );
  return hubModel(db, id, slot);
}

function reply(responses: boolean, name = "doca_health") {
  const fn = { name, arguments: "{}" };
  const message = {
    role: "assistant",
    content: null,
    tool_calls: [{ id: "call_1", type: "function", function: fn }],
  };
  if (responses) return responsesResponse(message, "fixture", false);
  return Response.json({
    choices: [{ index: 0, finish_reason: "tool_calls", message }],
  });
}

it.each(["magpie", "new-api", "bifrost", "litellm", "openai-compatible"])(
  "%s uses standard wire formats for exactly the declared capabilities",
  async (gateway) => {
    const sent: {
      url: string;
      body: any;
      auth: boolean;
      redirect?: RequestRedirect;
    }[] = [];
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input),
        body = JSON.parse(String(init?.body));
      sent.push({
        url: init?.method + " " + url,
        body,
        auth:
          new Headers(init?.headers).get("authorization") ===
          "Bearer " + apiKey,
        redirect: init?.redirect,
      });
      if (url === base + "/responses") return reply(true);
      if (url === base + "/chat/completions") return reply(false);
      if (url === base + "/embeddings")
        return Response.json({ data: [{ index: 0, embedding: [1, 2, 3] }] });
      if (url === base + "/rerank")
        return Response.json({
          results: [
            { index: 1, relevance_score: 1 },
            { index: 0, relevance_score: 0 },
          ],
        });
      throw new Error("Unexpected route");
    };
    const agent = await target(gateway, "chat");
    await expect(hubModel(db, agent.id, "rerank")).rejects.toMatchObject({
      status: 400,
    });
    for (const [model, slot] of [
      [agent, "chat"],
      [await target(gateway, "chat", { apiMode: "responses" }), "chat"],
      [await target(gateway, "embedding"), "embedding"],
      [await target(gateway, "rerank"), "rerank"],
    ] as const) {
      expect(model.provider).toBe("compatible");
      expect(
        await probeHubModel(db, admin, model, slot, fetcher),
      ).toMatchObject({ ok: true });
    }
    expect(sent.map((r) => r.url)).toEqual(
      ["/chat/completions", "/responses", "/embeddings", "/rerank"].map(
        (path) => "POST " + base + path,
      ),
    );
    expect(sent.every((r) => r.auth && r.redirect === "error")).toBe(true);
    expect(sent[0]!.body.tool_choice).toEqual({
      type: "function",
      function: { name: "doca_health" },
    });
    expect(sent[1]!.body.tool_choice).toEqual({
      type: "function",
      name: "doca_health",
    });
    expect(sent[2]!.body).toEqual({
      model: "doubao-embedding-vision",
      input: ["Doca"],
      encoding_format: "float",
    });
    expect(sent[3]!.body).toEqual({
      model: "fixture",
      query: "Doca",
      documents: ["Doca", "Example"],
      top_n: 2,
    });
  },
);

it.each(["chat", "responses"])(
  "does not downgrade %s when named tool choice is rejected",
  async (apiMode) => {
    const model = await target("magpie", "chat", { apiMode });
    let calls = 0;
    const result = await probeHubModel(db, admin, model, "chat", async () => {
      calls++;
      return Response.json(
        { error: { message: "Unsupported tool_choice " + apiKey } },
        { status: 400 },
      );
    });
    expect(result).toMatchObject({ ok: false, code: "request_failed" });
    expect(JSON.stringify(result)).not.toContain(apiKey);
    expect(calls).toBe(1);
    const ignored = await probeHubModel(db, admin, model, "chat", async () => {
      calls++;
      return reply(apiMode === "responses", "unexpected_tool");
    });
    expect(ignored).toMatchObject({ ok: false, code: "invalid_response" });
    expect(calls).toBe(2);
  },
);

it.each([400, 422])(
  "keeps a Hub %i to one wire attempt without altering legacy reasoning adaptation",
  async (status) => {
    const model = await target("new-api", "chat", {
      provider: "openai",
      model: "gpt-5-" + status,
    });
    const sent: unknown[] = [];
    const reject: typeof fetch = async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)).reasoning);
      return Response.json({ error: { message: "Rejected" } }, { status });
    };
    const prompt = [
      {
        role: "user" as const,
        content: [{ type: "text" as const, text: "Hello" }],
      },
    ];
    const method = status === 400 ? "doGenerate" : "doStream";
    await expect(
      createAIModel(model, reject)[method]({ prompt }),
    ).rejects.toMatchObject({ statusCode: status });
    expect(sent).toEqual([undefined]);
    // Same endpoint/model, separate ordinary vendor. It must still try the
    // optional summary once and remember that the endpoint rejected it.
    const legacy = {
      ...model,
      id: "legacy",
      vendorId: "legacy",
      gateway: false,
    };
    const client = createAIModel(legacy, reject);
    for (let n = 0; n < 2; n++)
      await expect(client[method]({ prompt })).rejects.toMatchObject({
        statusCode: status,
      });
    expect(sent.slice(1)).toEqual([{ summary: "auto" }, undefined, undefined]);
  },
);
