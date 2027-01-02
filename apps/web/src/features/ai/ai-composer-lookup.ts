export type ComposerShortcut = { trigger: "@" | "/"; query: string };
export type ComposerSkill = { id: string; name: string; description?: string };

export function composerShortcut(
  beforeCaret: string,
  composing: boolean,
): ComposerShortcut | null {
  if (composing) return null;
  const token = /(?:^|\s)([@/])([^\s@/]{0,500})$/u.exec(beforeCaret);
  return token
    ? { trigger: token[1] === "/" ? "/" : "@", query: token[2]! }
    : null;
}

export function matchingSkills(
  skills: readonly ComposerSkill[],
  query: string,
) {
  const term = query.toLowerCase();
  return skills.filter(
    (skill) =>
      skill.name.toLowerCase().includes(term) ||
      skill.description?.toLowerCase().includes(term),
  );
}

export function referenceSearchPath(input: string) {
  const q = input.trim();
  return (
    "/search/documents?" +
    new URLSearchParams({ q, mode: "keyword", scope: q ? "all" : "recent" })
  );
}

export function referenceDocuments<
  T extends { kind: string; deleted_at?: string | null; id: string },
>(hits: readonly T[]): T[] {
  return hits.filter((r) => r.kind === "document" && !r.deleted_at && !!r.id);
}
