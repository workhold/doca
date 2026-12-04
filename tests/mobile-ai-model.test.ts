import { expect, it } from "vitest";
import { availableChatModel } from "../apps/mobile/src/ai-model.js";

const models = ["first", "site", "personal", "session", "launch", "manual"].map((id) => ({ id }));
const options = { models, defaultModel: "site", preferences: { default_model: "personal" } };

it("prefers valid selections before the personal and site defaults", () => {
  expect(availableChatModel(options, "manual", "launch", "session")?.id).toBe("manual");
  expect(availableChatModel(options, "disabled", "launch", "session")?.id).toBe("launch");
  expect(availableChatModel(options, null, undefined, "session")?.id).toBe("session");
  expect(availableChatModel(options, "disabled")?.id).toBe("personal");
});

it("uses only models the server reports as available", () => {
  const disabledPreference = { ...options, preferences: { default_model: "disabled" } };
  expect(availableChatModel(disabledPreference, "disabled")?.id).toBe("site");
  expect(availableChatModel({ ...disabledPreference, defaultModel: "disabled" })?.id).toBe("first");
  expect(availableChatModel({ ...options, models: [] }, "manual")).toBeUndefined();
  expect(availableChatModel(undefined, "manual")).toBeUndefined();
});
