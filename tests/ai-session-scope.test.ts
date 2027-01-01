import { expect, it } from "vitest";
import {
  emptySkipApprovals,
  composerFallbackText,
  resetSessionScopedState,
  sessionScopeKey,
} from "@web/features/ai/ai-session-scope.js";

it("creates a distinct scope for every session and resource", () => {
  expect(sessionScopeKey("user-1", "session-a", "doc-a")).not.toBe(
    sessionScopeKey("user-1", "session-b", "doc-a"),
  );
  expect(sessionScopeKey("user-1", "session-a", "doc-a")).not.toBe(
    sessionScopeKey("user-1", "session-a", "doc-b"),
  );
  expect(sessionScopeKey("user-1", null, null)).toBe("user-1:new:global");
});

it("uses a task prompt instead of the skills heading when only a skill is selected", () => {
  expect(
    composerFallbackText({
      typed: "",
      hasAttachments: false,
      hasFolders: false,
      hasSkills: true,
      labels: {
        attachments: "附件",
        folders: "文件夹",
        skills: "按已选技能处理",
      },
    }),
  ).toBe("按已选技能处理");
});

it("resets approval bypass and selected skills without mutating the previous object", () => {
  const previous = {
    skipApprovals: { create: true, delete: false, modify: true },
    skillIds: ["writing"],
  };
  const next = resetSessionScopedState(previous);
  expect(next).toEqual({ skipApprovals: emptySkipApprovals, skillIds: [] });
  expect(previous).toEqual({
    skipApprovals: { create: true, delete: false, modify: true },
    skillIds: ["writing"],
  });
});
