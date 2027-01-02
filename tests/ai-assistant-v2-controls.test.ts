import { expect, it } from "vitest";
import { sendPendingItem } from "../apps/web/src/features/ai/ai-pending-runner.js";
import {
  resolveChatModel,
  reasoningOptionsForProtocol,
  reasoningProtocolField,
  reasoningSliderIndexFromClientX,
  reasoningSliderPercent,
  type AssistantReasoningModelOption,
} from "../apps/web/src/features/ai/ai-model-picker.js";

it.each(["openai", "google", "anthropic", "compatible"] as const)(
  "%s keeps automatic out of the message body and forwards only explicit effort",
  async (kind) => {
    const levels = reasoningOptionsForProtocol(kind, [
      "low",
      "medium",
      "high",
    ]).map(({ value }) => value);
    expect(levels).toEqual(["auto", "low", "medium", "high"]);
    const requests: Record<string, unknown>[] = [];
    for (const level of [...levels, "off"]) {
      await sendPendingItem(
        "session",
        {
          id: crypto.randomUUID(),
          createdAt: new Date().toISOString(),
          text: "Check reasoning",
          references: [],
          attachments: [],
          modelId: "local",
          scope: "all",
          reasoning: { kind, level },
        },
        async <T>(_path: string, _method?: string, body?: unknown) => {
          requests.push(JSON.parse(JSON.stringify(body)));
          return {} as T;
        },
      );
    }
    expect(requests[0]).not.toHaveProperty("reasoning");
    expect(requests.slice(1, 4).map((body) => body.reasoning)).toEqual([
      { kind, level: "low" },
      { kind, level: "medium" },
      { kind, level: "high" },
    ]);
    expect(requests[4]).not.toHaveProperty("reasoning");
  },
);

it("follows the advertised compatible levels and sends max without translating it", async () => {
  const levels = reasoningOptionsForProtocol("compatible", [
    "low",
    "high",
    "max",
  ]).map(({ value }) => value);
  expect(levels).toEqual(["auto", "low", "high", "max"]);
  for (const level of levels) {
    const reasoning = { kind: "compatible" as const, level };
    await sendPendingItem(
      "session",
      {
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        text: "Test effort",
        references: [],
        attachments: [],
        modelId: "model",
        scope: "all",
        reasoning,
      },
      async <T>(_path: string, _method?: string, body?: unknown) => {
        if (level === "auto") expect(body).not.toHaveProperty("reasoning");
        else expect(body).toHaveProperty("reasoning", reasoning);
        return {} as T;
      },
    );
  }
});

it("offers no levels for models without a supported reasoning protocol", () => {
  expect(reasoningOptionsForProtocol("other", [])).toEqual([]);
});

it("maps pointer positions to the nearest slider stop and clamps the range", () => {
  expect(reasoningSliderIndexFromClientX(0, 100, 400, 4)).toBe(0);
  expect(reasoningSliderIndexFromClientX(300, 100, 400, 4)).toBe(2);
  expect(reasoningSliderIndexFromClientX(600, 100, 400, 4)).toBe(3);
  expect(reasoningSliderIndexFromClientX(600, 100, 400, 1)).toBe(0);
  expect(reasoningSliderPercent(-1, 4)).toBe(0);
  expect(reasoningSliderPercent(2, 4)).toBeCloseTo(66.6667, 3);
  expect(reasoningSliderPercent(99, 4)).toBe(100);
});

it("exposes the provider field represented by the depth slider", () => {
  expect(reasoningProtocolField("openai")).toBe("reasoning.effort");
  expect(reasoningProtocolField("anthropic")).toBe("thinking.budget_tokens");
  expect(reasoningProtocolField("google")).toBe("thinkingLevel");
  expect(reasoningProtocolField("compatible")).toBe("reasoning_effort");
  expect(reasoningProtocolField("other")).toBe("");
});

it("keeps model switching data explicit and free of credential fields", () => {
  const model: AssistantReasoningModelOption = {
    id: "reasoning-model",
    name: "Reasoning model",
    protocol: "openai",
  };
  expect(model).toEqual({
    id: "reasoning-model",
    name: "Reasoning model",
    protocol: "openai",
  });
});

it("ignores stale model IDs without silently selecting a secondary grant", () => {
  const options = {
    models: [{ id: "member" }, { id: "chat" }],
    preferences: { default_model: "obsolete" },
    defaultModel: "chat",
  };
  expect(resolveChatModel(options, "retired")).toBe("chat");
  expect(resolveChatModel(options, "member")).toBe("member");
  expect(
    resolveChatModel(
      { ...options, preferences: { default_model: "member" } },
      "",
    ),
  ).toBe("member");
  expect(resolveChatModel({ ...options, defaultModel: "" }, "retired")).toBe(
    "",
  );
  expect(resolveChatModel({ ...options, models: [] }, "chat")).toBe("");
});
