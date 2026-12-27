import { expect, it } from "vitest";
import { parseChatState } from "@server/services/ai/runtime/state.js";

it("parses empty and object chat state", () => {
  expect(parseChatState("")).toEqual({});
  expect(parseChatState(JSON.stringify({ progress: { phase: "thinking" } }))).toEqual({
    progress: { phase: "thinking" },
  });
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
