import { expect, it } from "vitest";
import {
  availableSkillIds,
  updateSelectedSkills,
  emptySkipApprovals,
  composerFallbackText,
  resetSessionScopedState,
  sessionScopeKey,
} from "@web/features/ai/ai-session-scope.js";

it("shares skill selection without duplicates or exceeding the message API limit", () => {
  const selected = Array.from({ length: 20 }, (_, i) => "skill-" + i);
  expect(updateSelectedSkills(selected, "skill-3", true)).toBe(selected);
  expect(updateSelectedSkills(selected, "extra", true)).toBe(selected);
  const removed = updateSelectedSkills(selected, "skill-0", false);
  expect(updateSelectedSkills(removed, "extra", true)).toEqual([
    ...selected.slice(1),
    "extra",
  ]);
  expect(selected[0]).toBe("skill-0");
});

it("drops disabled or deleted skills when refreshing available tools", () => {
  const selected = ["personal", "disabled", "official", "deleted"];
  const enabled = [{ id: "official" }, { id: "personal" }];
  expect(availableSkillIds(selected, enabled)).toEqual([
    "personal",
    "official",
  ]);
  expect(availableSkillIds(selected, [])).toEqual([]);
});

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
