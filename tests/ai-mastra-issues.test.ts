import { expect, it } from "vitest";
import {
  aiApprovalActionDisabled,
  reconcileApprovalActionLocks,
} from "@web/features/ai/ai-progress-label.js";
import { discoverAIModels } from "../apps/server/src/services/ai/providers.js";
import {
  reasoningProfile,
  supportsReasoningRequest,
} from "../apps/server/src/services/ai/reasoning.js";
import { reasoningOptionsForRequest } from "../apps/server/src/services/ai/runner.js";

it("keeps approval actions enabled while an approval job is waiting", () => {
  expect(aiApprovalActionDisabled("awaiting_approval", false)).toBe(false);
  expect(aiApprovalActionDisabled("awaiting_approval", true)).toBe(true);
  expect(aiApprovalActionDisabled("running", false)).toBe(true);
  expect(aiApprovalActionDisabled("awaiting_approval", false, true)).toBe(true);
  expect(aiApprovalActionDisabled("awaiting_approval", true, true)).toBe(true);
});

it("keeps each approval lock until its own authoritative state is terminal", () => {
  const locks = new Set(["job-a:approval-a", "job-b:approval-b"]);
  const stillPending = reconcileApprovalActionLocks(locks, [
    {
      id: "job-a",
      progress: { approvals: [{ id: "approval-a", state: "pending" }] },
    },
    {
      id: "job-b",
      progress: { approvals: [{ id: "approval-b", state: "approved" }] },
    },
  ]);
  expect([...stillPending]).toEqual(["job-a:approval-a"]);
  expect(
    reconcileApprovalActionLocks(stillPending, [
      {
        id: "job-a",
        progress: { approvals: [{ id: "approval-a", state: "rejected" }] },
      },
    ]),
  ).toEqual(new Set());
});

it("reads DeepSeek context_window and max_output_tokens from /models", async () => {
  const catalog = await discoverAIModels(
    {
      provider: "deepseek",
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "{{SECRET_3k7xq2mv}}",
    },
    async (_url, init) => {
      expect(init?.redirect).toBe("error");
      return Response.json({
        data: [
          {
            id: "deepseek-flash",
            context_window: 1048576,
            max_output_tokens: 393216,
          },
        ],
      });
    },
  );
  expect(catalog.models).toEqual([
    {
      id: "deepseek-flash",
      name: "deepseek-flash",
      maxInput: 1048576,
      maxOutput: 393216,
    },
  ]);
});

it("leaves input limits unset for legacy model listings without a context field", async () => {
  const catalog = await discoverAIModels(
    {
      provider: "deepseek",
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "test-key",
    },
    async () =>
      Response.json({
        data: [{ id: "legacy-model", max_output_tokens: 4096 }],
      }),
  );
  expect(catalog.models).toEqual([
    {
      id: "legacy-model",
      name: "legacy-model",
      maxOutput: 4096,
    },
  ]);
});

it.each(["compatible", "openai", "azure"])(
  "%s Chat requires an explicit opt-in before forwarding compatible effort",
  (provider) => {
    const model = { provider, apiMode: "chat", reasoning: true };
    expect(reasoningOptionsForRequest(model, undefined)).toBeUndefined();
    for (const level of ["low", "medium", "high"]) {
      const request = { kind: "compatible", level };
      expect(reasoningOptionsForRequest(model, request)).toEqual({
        doca: { reasoningEffort: level },
      });
      expect(
        reasoningOptionsForRequest({ ...model, reasoning: false }, request),
      ).toBeUndefined();
      expect(
        reasoningOptionsForRequest({ ...model, apiMode: "responses" }, request),
      ).toBeUndefined();
    }
    for (const level of ["off", "auto", "xhigh", 2])
      expect(
        reasoningOptionsForRequest(model, { kind: "compatible", level }),
      ).toBeUndefined();
  },
);

it.each([
  { provider: "deepseek", model: "vendor-version" },
  { provider: "compatible", model: "deepseek-flash" },
  { provider: "compatible", model: "deepseek-v4-pro" },
  { provider: "compatible", model: "deepseek/deepseek-v4-flash" },
])(
  "admits only opted-in DeepSeek Chat levels for $provider/$model",
  (identity) => {
    const model = { ...identity, apiMode: "chat", reasoning: true };
    expect(reasoningProfile(model)).toEqual({
      kind: "compatible",
      levels: ["low", "high", "max"],
    });
    expect(reasoningProfile({ ...model, reasoning: false })).toBeNull();
    expect(reasoningProfile({ ...model, apiMode: "responses" })).toBeNull();
    expect(reasoningOptionsForRequest(model, undefined)).toBeUndefined();
    for (const level of ["low", "high", "max"]) {
      const request = { kind: "compatible", level };
      expect(supportsReasoningRequest(model, request)).toBe(true);
      expect(reasoningOptionsForRequest(model, request)).toEqual({
        doca: { reasoningEffort: level },
      });
    }
    const old = { kind: "compatible", level: "medium" };
    expect(supportsReasoningRequest(model, old)).toBe(false);
    expect(reasoningOptionsForRequest(model, old, "queued")).toEqual({
      doca: { reasoningEffort: "medium" },
    });
    expect(
      reasoningOptionsForRequest({ ...model, reasoning: false }, old, "queued"),
    ).toBeUndefined();
  },
);

it("does not infer DeepSeek support from an alias, arbitrary substring or native Chat", () => {
  for (const identity of [
    {
      provider: "compatible",
      model: "custom-deepseek-flash",
      alias: "deepseek-flash",
    },
    { provider: "compatible", model: "deepseek-v4-proxy" },
    { provider: "openai", model: "deepseek-flash" },
    { provider: "azure", model: "deepseek-flash" },
  ]) {
    const model = { ...identity, apiMode: "chat", reasoning: true };
    expect(reasoningProfile(model)?.levels).toEqual(["low", "medium", "high"]);
    expect(
      supportsReasoningRequest(model, { kind: "compatible", level: "max" }),
    ).toBe(false);
  }
});

it("maps only protocol-supported reasoning levels to provider options", () => {
  expect(
    reasoningOptionsForRequest(
      { provider: "openai", apiMode: "responses" },
      { kind: "openai", level: "high" },
    ),
  ).toEqual({
    openai: { reasoningEffort: "high" },
  });
  expect(
    reasoningOptionsForRequest(
      { provider: "openai", apiMode: "responses" },
      { kind: "openai", level: "off" },
    ),
  ).toBeUndefined();
  expect(
    reasoningOptionsForRequest(
      { provider: "openai", apiMode: "chat" },
      { kind: "openai", level: "high" },
    ),
  ).toBeUndefined();
  expect(
    reasoningOptionsForRequest(
      { provider: "anthropic" },
      { kind: "anthropic", level: "medium" },
    ),
  ).toEqual({
    anthropic: { thinking: { type: "enabled", budgetTokens: 4096 } },
  });
  expect(
    reasoningOptionsForRequest(
      { provider: "google" },
      { kind: "google", level: "high" },
    ),
  ).toEqual({
    google: {
      thinkingConfig: { includeThoughts: true, thinkingLevel: "high" },
    },
  });
  expect(
    reasoningOptionsForRequest(
      { provider: "google" },
      { kind: "google", level: "xhigh" },
    ),
  ).toBeUndefined();
});
