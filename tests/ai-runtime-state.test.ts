import { expect, it } from "vitest";
import { parseChatState, retryContext } from "@server/services/ai/runtime/state.js";

it("parses empty and object chat state", () => {
  expect(parseChatState("")).toEqual({});
  expect(parseChatState(JSON.stringify({ progress: { phase: "thinking" } }))).toEqual({
    progress: { phase: "thinking" },
  });
});

it("does not resurrect an older wait when switching back to a previous model", () => {
  const previous = (modelId: string, state: string) => JSON.stringify({
    checkpoint: {
      modelId, round: 2, stage: "review", artifacts: ["saved-document"],
      messages: [{ role: "tool", content: "old wait" }], feedback: { summary: "old wait" },
    },
    progress: { text: "old wait", approvals: [{ action: "create", state }] },
  });
  const original = previous("A", "rejected");
  const resolved = previous("B", "approved");
  const retried = retryContext("A", [resolved, original]);
  expect(retried.expired).toEqual([]);
  expect(retried.checkpoint).toMatchObject({
    modelId: "A", stage: "execute", round: 2, artifacts: ["saved-document"], messages: [],
  });
  expect(retried.checkpoint?.feedback).toBeUndefined();
  expect(retried.text).toBe("");
  expect(retryContext("B", ["{}", original]).expired).toMatchObject([{ state: "rejected" }]);
});

it("keeps the ordinary retry checkpoint and review text when no approval expired", () => {
  const checkpoint = {
    modelId: "A", round: 1, stage: "review", artifacts: ["saved-document"],
    messages: [{ role: "assistant", content: "saved" }],
  };
  const previous = JSON.stringify({ checkpoint, progress: { text: "saved" } });
  expect(retryContext("A", [previous])).toMatchObject({ checkpoint, text: "saved", expired: [] });
});

it.each(["{", "null", "[]", "\"text\"", "42"])(
  "rejects malformed or non-object persisted chat state %s",
  (raw) => {
    try {
      parseChatState(raw);
      throw new Error("expected parseChatState to reject");
    } catch (error) {
      expect(error).toMatchObject({ status: 409 });
      expect(String(error)).toContain("任务结果损坏");
    }
  },
);
