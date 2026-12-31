import { expect, it } from "vitest";
import { aiApprovalActionDisabled } from "@web/features/ai/ai-progress-label.js";
import { discoverAIModels } from "../apps/server/src/services/ai/providers.js";

it("keeps approval actions enabled while an approval job is waiting", () => {
  expect(aiApprovalActionDisabled("awaiting_approval", false)).toBe(false);
  expect(aiApprovalActionDisabled("awaiting_approval", true)).toBe(true);
  expect(aiApprovalActionDisabled("running", false)).toBe(true);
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
