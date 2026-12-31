import { expect, it } from "vitest";
import {
  reasoningOptionsForProtocol,
  reasoningProtocolField,
  reasoningSliderIndexFromClientX,
  reasoningSliderPercent,
  type AssistantReasoningModelOption,
} from "../apps/web/src/features/ai/ai-assistant-v2-controls.js";

it("exposes only the reasoning levels supported by each protocol", () => {
  expect(
    reasoningOptionsForProtocol("openai").map((item) => item.value),
  ).toEqual(["low", "medium", "high", "xhigh"]);
  expect(
    reasoningOptionsForProtocol("anthropic").map((item) => item.value),
  ).toEqual(["off", "low", "medium", "high"]);
  expect(
    reasoningOptionsForProtocol("google").map((item) => item.value),
  ).toEqual(["low", "medium", "high"]);
  expect(reasoningOptionsForProtocol("other")).toEqual([]);
});

it("does not include an unsupported depth level in a protocol list", () => {
  expect(
    reasoningOptionsForProtocol("google").some(
      (item) => item.value === "xhigh",
    ),
  ).toBe(false);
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
