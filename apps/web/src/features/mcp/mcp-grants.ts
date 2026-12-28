import { requiresExplicitMcpGrant } from "@core/shared/mcp-grants.js";
import { reviewDependencies } from "@core/shared/mcp-review.js";

export type McpGrants = { toolIds: string[]; skillIds: string[] };

const read = [
  "knowledge_search",
  "document_read",
  "resource_list",
  "library_children",
  "comment_list",
  "comment_thread",
] as const;

// A preset replaces the draft. Keep both lists explicit so future tools require review.
export const reviewPresets = {
  read,
  participate: [...read, "comment_create", "comment_reply"],
} as const;

export function standardGrants(catalog: {
  tools: { id: string }[];
  skills: { id: string }[];
}): McpGrants {
  return {
    toolIds: catalog.tools
      .map(({ id }) => id)
      .filter((id) => !requiresExplicitMcpGrant(id)),
    skillIds: catalog.skills.map(({ id }) => id),
  };
}

export function missingReviewReads(toolIds: readonly string[]) {
  return [...new Set(toolIds.flatMap(reviewDependencies))].filter(
    (id) => !toolIds.includes(id),
  );
}
