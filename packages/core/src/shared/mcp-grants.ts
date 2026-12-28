import { isReviewTool } from "./mcp-review.js";

/** These are ordinary assistant handlers with a separate MCP opt-in policy. */
export const ragToolIds = ["rag_retrieve", "document_outline"] as const;

export function isRagTool(id: string): id is (typeof ragToolIds)[number] {
  return ragToolIds.some((tool) => tool === id);
}

/** Shared by service authorization and the web snapshot of standard grants. */
export function requiresExplicitMcpGrant(id: string) {
  return isReviewTool(id) || isRagTool(id);
}
