import { expect, it } from "vitest";
import {
  defaultAIConversationPreferences,
  readAIConversationPreferences,
  writeAIConversationPreferences,
} from "../apps/web/src/features/ai/ai-user-settings.js";

it("uses safe defaults when browser storage is unavailable", () => {
  expect(readAIConversationPreferences()).toEqual(defaultAIConversationPreferences);
});

it("persists the three conversation preferences without backend fields", () => {
  const previous = globalThis.localStorage;
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    },
  });
  const next = { autoDocument: false, showSteps: true, completionSound: true };
  writeAIConversationPreferences(next);
  expect(readAIConversationPreferences()).toEqual(next);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: previous,
  });
});
