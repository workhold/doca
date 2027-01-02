export type SkipApprovalsState = {
  create: boolean;
  delete: boolean;
  modify: boolean;
};

export const emptySkipApprovals: SkipApprovalsState = Object.freeze({
  create: false,
  delete: false,
  modify: false,
});

export type SessionScopedState = {
  skipApprovals: SkipApprovalsState;
  skillIds: readonly string[];
};

// The message route accepts at most 20 skill IDs across all entry points.
export const composerSkillLimit = 20;

export function updateSelectedSkills(
  ids: string[],
  id: string,
  checked: boolean,
) {
  if (ids.includes(id) === checked) return ids;
  if (!checked) return ids.filter((item) => item !== id);
  return ids.length < composerSkillLimit ? [...ids, id] : ids;
}

export function availableSkillIds(
  ids: string[],
  skills: readonly { id: string }[],
) {
  const kept = ids.filter((id) => skills.some((skill) => skill.id === id));
  return kept.length === ids.length ? ids : kept;
}

export function sessionScopeKey(
  userId: string | undefined,
  sessionId: string | null | undefined,
  resourceId: string | null | undefined,
) {
  return `${userId ?? "anonymous"}:${sessionId ?? "new"}:${resourceId ?? "global"}`;
}

export function resetSessionScopedState(_previous: SessionScopedState): {
  skipApprovals: SkipApprovalsState;
  skillIds: string[];
} {
  return { skipApprovals: { ...emptySkipApprovals }, skillIds: [] };
}

export function composerFallbackText(input: {
  typed: string;
  hasAttachments: boolean;
  hasFolders: boolean;
  hasSkills: boolean;
  labels: {
    attachments: string;
    folders: string;
    skills: string;
  };
}) {
  if (input.typed.trim()) return input.typed.trim();
  if (input.hasAttachments) return input.labels.attachments;
  if (input.hasFolders) return input.labels.folders;
  if (input.hasSkills) return input.labels.skills;
  return "";
}
