import { expect, it } from "vitest";
import { reasoningOptionsForProtocol } from "../apps/web/src/features/ai/ai-assistant-v2-controls.js";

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
