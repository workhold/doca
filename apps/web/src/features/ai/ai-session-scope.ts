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
