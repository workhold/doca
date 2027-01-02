import { expect, it } from "vitest";
import type { AIModel } from "@core/modules/ai/config.js";
import { createAIModel } from "@server/services/ai/providers.js";
import { completionResponse, responsesResponse } from "./ai-mock.js";

const fixture: AIModel = {
  id: "hub:transport-fixture",
  provider: "compatible",
  apiMode: "chat",
  model: "chat-fixture",
  alias: "Isolated chat",
  baseUrl: "https://fixture.invalid/v1",
  apiKey: "mock-only",
  enabled: true,
  tools: true,
  maxInput: 64000,
  maxOutput: 4096,
  reasoning: true,
};

// Capture the installed SDK's serialized payload, including the streaming path
// used by the assistant. The transport never opens a network connection.
async function capture(
  patch: Partial<AIModel>,
  providerOptions: Record<string, Record<string, string>>,
  stream = false,
) {
  const model = { ...fixture, ...patch };
  const requests: Record<string, unknown>[] = [];
  const sdk = createAIModel(model, async (url, init) => {
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    const path = new URL(String(url)).pathname;
    if (model.apiMode === "responses") {
      expect(path).toMatch(/\/responses$/);
      return responsesResponse({ content: "ok" }, model.model, stream);
    }
    expect(path).toMatch(/\/chat\/completions$/);
    return completionResponse(
      {
        id: "mock-chat",
        object: "chat.completion",
        model: model.model,
        created: 1,
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: { role: "assistant", content: "ok" },
          },
        ],
        usage: { prompt_tokens: 8, completion_tokens: 2 },
      },
      stream,
    );
  });
  const options = {
    prompt: [
      {
        role: "user" as const,
        content: [{ type: "text" as const, text: "Probe" }],
      },
    ],
    providerOptions,
  };
  if (stream) {
    const result = await sdk.doStream(options);
    await result.stream.pipeTo(new WritableStream());
  } else {
    await sdk.doGenerate(options);
  }
  expect(requests).toHaveLength(1);
  return requests[0]!;
}

it.each(["compatible", "openai", "azure"] as const)(
  "sends the selected Chat effort through the %s SDK and omits automatic effort",
  async (provider) => {
    const cache: Record<string, Record<string, string>> = provider ===
    "compatible"
      ? {}
      : { openai: { promptCacheKey: "mock-cache" } };
    for (const effort of [undefined, "low", "medium", "high"]) {
      const options = effort
        ? { ...cache, doca: { reasoningEffort: effort } }
        : cache;
      const original = structuredClone(options);
      const body = await capture({ provider }, options, effort === "medium");
      if (effort) expect(body.reasoning_effort).toBe(effort);
      else expect(body).not.toHaveProperty("reasoning_effort");
      expect(body).not.toHaveProperty("reasoning");
      expect(body).not.toHaveProperty("reasoningEffort");
      if (provider !== "compatible")
        expect(body.prompt_cache_key).toBe("mock-cache");
      expect(options).toEqual(original);
    }
  },
);

it("sends DeepSeek Chat effort verbatim and leaves its automatic default untouched", async () => {
  const direct = { model: "deepseek-flash", provider: "deepseek" as const };
  for (const level of [undefined, "low", "high", "max"]) {
    const body = await capture(
      direct,
      level ? { doca: { reasoningEffort: level } } : {},
      true,
    );
    if (level) expect(body.reasoning_effort).toBe(level);
    else expect(body).not.toHaveProperty("reasoning_effort");
    expect(body).not.toHaveProperty("reasoning");
    expect(body).not.toHaveProperty("thinking");
  }
});

it.each(["doubao-seed-2-1-pro-260915", "kimi-k3"])(
  "leaves automatic effort to the upstream for opted-in %s",
  async (model) => {
    const direct = {
      model,
      provider: "doubao" as const,
      baseUrl: "https://ark.cn-beijing.volces.com/api/plan/v3",
    };
    expect(await capture(direct, {})).not.toHaveProperty("reasoning_effort");
    expect(
      (await capture({ ...direct, reasoning: false }, {})).reasoning_effort,
    ).toBe("low");
  },
);

it("does not apply the Chat adapter to a disabled model or native Responses", async () => {
  const doca = { reasoningEffort: "high" };
  const chat = await capture(
    { provider: "openai", reasoning: false },
    { doca },
  );
  expect(chat).not.toHaveProperty("reasoning_effort");
  const response = await capture(
    { provider: "openai", apiMode: "responses", model: "gpt-5" },
    { doca, openai: { reasoningEffort: "low" } },
  );
  expect(response.reasoning).toMatchObject({ effort: "low" });
  expect(response).not.toHaveProperty("reasoning_effort");
});
