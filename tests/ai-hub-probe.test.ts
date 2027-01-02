import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { DB } from "@db/index.js";
import type { AIModel } from "@core/modules/ai/config.js";
import { usageSummary } from "@core/modules/ai/usage.js";
import { probeHubModel } from "@server/services/ai/hub-probe.js";
import { openTestDatabase } from "./database.js";

const admin = randomUUID();
const model: AIModel = {
  id: "hub_test",
  alias: "Test model",
  model: "upstream-test",
  provider: "compatible",
  baseUrl: "https://fixture.invalid/api/v1",
  apiKey: randomUUID(),
  enabled: true,
  tools: true,
  maxInput: 8192,
  maxOutput: 512,
};
let db: DB;
beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
});
afterEach(async () => db.destroy());

function reply(content: string | null, tools?: unknown[]) {
  return Response.json({
    model: model.model,
    choices: [
      {
        index: 0,
        finish_reason: tools ? "tool_calls" : "stop",
        message: { role: "assistant", content, tool_calls: tools },
      },
    ],
    usage: {
      prompt_tokens: 15,
      completion_tokens: 3,
      total_tokens: 18,
      secret: model.apiKey,
    },
  });
}

it("leaves the provider in automatic mode when probing an opted-in Chat model", async () => {
  const bodies: object[] = [];
  const result = await probeHubModel(
    db,
    admin,
    { ...model, reasoning: true, apiMode: "chat" },
    "chat",
    async (_, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return reply(null, [
        {
          id: "probe",
          type: "function",
          function: { name: "doca_health", arguments: "{}" },
        },
      ]);
    },
  );
  expect(result.ok).toBe(true);
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).not.toHaveProperty("reasoning");
  expect(bodies[0]).not.toHaveProperty("reasoning_effort");
});

it("checks tool execution support with one non-executable synthetic function and meters only safe counts", async () => {
  let request: any;
  const result = await probeHubModel(
    db,
    admin,
    model,
    "chat",
    async (url, init) => {
      request = {
        url,
        redirect: init?.redirect,
        ...JSON.parse(String(init?.body)),
      };
      return reply(null, [
        {
          id: "call-1",
          type: "function",
          function: { name: "doca_health", arguments: "{}" },
        },
      ]);
    },
  );
  expect(result).toMatchObject({ ok: true, code: "ok" });
  expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
  expect(request).toMatchObject({
    url: model.baseUrl + "/chat/completions",
    redirect: "error",
    tools: [{ function: { name: "doca_health" } }],
  });
  const row = await db
    .selectFrom("ai_calls")
    .selectAll()
    .executeTakeFirstOrThrow();
  expect(row).toMatchObject({
    user_id: admin,
    model_id: model.id,
    state: "site_test",
    input_tokens: 15,
    output_tokens: 3,
  });
  expect((await usageSummary(db, admin)).tokens.day?.total).toBe(0);
  const evidence = JSON.stringify([result, row]);
  for (const value of [
    model.apiKey!,
    model.baseUrl,
    "doca_health",
    request.messages[0].content,
  ])
    expect(evidence).not.toContain(value);
});

it("keeps summary probes text-only and refuses text-only replies for chat and vision", async () => {
  const text = randomUUID();
  const bodies: any[] = [];
  const serve: typeof fetch = async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return reply(JSON.stringify({ claims: [{ text, citations: [1] }] }));
  };
  const summary = await probeHubModel(
    db,
    admin,
    { ...model, tools: false },
    "search_summary",
    serve,
  );
  expect(summary.ok).toBe(true);
  expect(bodies[0].tools).toBeUndefined();
  expect(bodies[0].messages[0].role).toBe("system");
  expect(JSON.parse(bodies[0].messages[1].content).evidence).toEqual([
    { id: 1, title: "Doca", text: "Doca is a document editor." },
  ]);
  expect(JSON.stringify(bodies[0])).not.toContain("image_url");
  expect((await probeHubModel(db, admin, model, "chat", serve)).ok).toBe(false);
  const vision = { ...model, vision: true };
  expect((await probeHubModel(db, admin, vision, "vision", serve)).ok).toBe(
    false,
  );
  const url = bodies[2].messages[0].content.find(
    (part: any) => part.type === "image_url",
  ).image_url.url;
  expect(url).toMatch(/^data:image\/png;base64,/);
  const image = sharp(Buffer.from(url.split(",")[1], "base64"));
  expect(await image.metadata()).toMatchObject({
    format: "png",
    width: 32,
    height: 32,
  });
  expect((await image.stats()).channels.map((channel) => channel.mean)).toEqual(
    [255, 0, 0],
  );
  expect(
    (await probeHubModel(db, admin, vision, "vision", async () => reply("RED")))
      .ok,
  ).toBe(true);
  const calls = await db.selectFrom("ai_calls").selectAll().execute();
  expect(calls).toHaveLength(4);
  expect(JSON.stringify([calls, summary])).not.toContain(text);
});

it("requires at least one verified citation to the synthetic summary evidence", async () => {
  const valid = JSON.stringify({
    claims: [{ text: "Document editor.", citations: [1] }],
  });
  for (const content of [
    "OK",
    '{"claims":[]}',
    "```json\n" + valid + "\n```",
    valid.replace("[1]", "[2]"),
    valid.replace("editor.", "editor [1]"),
    valid.replace("editor.", "editor 【1】"),
    valid.replace("editor.", "editor\\nmore"),
  ]) {
    const result = await probeHubModel(
      db,
      admin,
      model,
      "search_summary",
      async () => reply(content),
    );
    expect(result, content).toMatchObject({
      ok: false,
      code: "invalid_response",
    });
  }
});

it("probes the actual embedding protocol and checks the configured dimension", async () => {
  const embedding = {
    ...model,
    tools: false,
    embedding: true,
    embeddingDimensions: 3,
  };
  let request: any;
  const serve: typeof fetch = async (url, init) => {
    request = {
      url,
      redirect: init?.redirect,
      ...JSON.parse(String(init?.body)),
    };
    return Response.json({
      data: [{ index: 0, embedding: [1, 2, 3] }],
      usage: { input_tokens: 2 },
    });
  };
  expect(
    await probeHubModel(db, admin, embedding, "embedding", serve),
  ).toMatchObject({ ok: true, dimensions: 3 });
  expect(request).toMatchObject({
    url: model.baseUrl + "/embeddings",
    redirect: "error",
    model: model.model,
  });
  expect(request.input).toHaveLength(1);
  expect(
    (
      await probeHubModel(
        db,
        admin,
        { ...embedding, embeddingDimensions: 4 },
        "embedding",
        serve,
      )
    ).ok,
  ).toBe(false);
});

it("exercises /rerank and rejects duplicate positions or hung upstreams within the rerank budget", async () => {
  const ranker = { ...model, tools: false, rerank: true };
  const serve =
    (second: number): typeof fetch =>
    async (url, init) => {
      if (url !== model.baseUrl + "/rerank" || init?.redirect !== "error")
        throw new Error();
      return Response.json({
        results: [
          { index: 0, relevance_score: 2 },
          { index: second, relevance_score: 1 },
        ],
      });
    };
  expect((await probeHubModel(db, admin, ranker, "rerank", serve(1))).ok).toBe(
    true,
  );
  expect((await probeHubModel(db, admin, ranker, "rerank", serve(0))).ok).toBe(
    false,
  );
  let requestSignal: AbortSignal | null | undefined;
  const timeout = await probeHubModel(
    db,
    admin,
    ranker,
    "rerank",
    async (_url, init) => {
      requestSignal = init?.signal;
      return new Promise<Response>(() => {});
    },
  );
  expect(timeout).toMatchObject({ ok: false, code: "timeout" });
  expect(requestSignal?.aborted).toBe(true);
  expect(timeout.elapsedMs).toBeGreaterThanOrEqual(1900);
  expect(timeout.elapsedMs).toBeLessThan(4000);
});

it("avoids probing undeclared capabilities and never retries or leaks provider failures", async () => {
  let attempts = 0;
  const reject: typeof fetch = async () => {
    attempts++;
    return Response.json({ error: { message: model.apiKey } }, { status: 404 });
  };
  expect(await probeHubModel(db, admin, model, "vision", reject)).toMatchObject(
    { ok: false, code: "unsupported" },
  );
  expect(attempts).toBe(0);
  const result = await probeHubModel(
    db,
    admin,
    { ...model, provider: "openai" },
    "search_summary",
    reject,
  );
  expect(result.ok).toBe(false);
  expect(attempts).toBe(1);
  const rows = await db.selectFrom("ai_calls").selectAll().execute();
  expect(rows).toHaveLength(1);
  expect(JSON.stringify([rows, result])).not.toContain(model.apiKey!);
});

it("cancels an in-flight request without recording cancellation details or waiting on the transport", async () => {
  const controller = new AbortController();
  const result = await probeHubModel(
    db,
    admin,
    model,
    "search_summary",
    async () => {
      controller.abort(new Error(model.apiKey!));
      return new Promise<Response>(() => {});
    },
    controller.signal,
  );
  expect(result).toMatchObject({ ok: false, code: "cancelled" });
  const row = await db
    .selectFrom("ai_calls")
    .selectAll()
    .executeTakeFirstOrThrow();
  expect(row.state).toBe("site_test");
  expect(JSON.stringify([result, row])).not.toContain(model.apiKey!);
});

it("caps response bytes before forwarding provider JSON to the language model adapter", async () => {
  const result = await probeHubModel(
    db,
    admin,
    model,
    "search_summary",
    async () => {
      // Pad the wire envelope, leaving the short valid answer unchanged.
      const valid = reply('{"claims":[{"text":"Valid","citations":[1]}]}');
      return new Response(" ".repeat(300000) + (await valid.text()), {
        headers: valid.headers,
      });
    },
  );
  expect(result).toMatchObject({ ok: false, code: "invalid_response" });
});
