/** Host-owned, opt-in MCP tools. Keep browser-safe for the service settings UI. */
export const reviewReadIds = [
  "resource_list",
  "library_children",
  "comment_list",
  "comment_thread",
  "notification_list",
] as const;
export const reviewWriteIds = [
  "comment_create",
  "comment_reply",
  "comment_resolve",
  "comment_reopen",
  "notification_mark_read",
] as const;
export const reviewToolIds = [...reviewReadIds, ...reviewWriteIds] as const;
export type ReviewToolId = (typeof reviewToolIds)[number];
export function isReviewTool(id: string): id is ReviewToolId {
  return reviewToolIds.some((candidate) => candidate === id);
}

export function isReviewWrite(id: string): id is (typeof reviewWriteIds)[number] {
  return reviewWriteIds.some((candidate) => candidate === id);
}

/** A requested write must also be verifiable. Never infer an extra grant. */
export function reviewDependencies(id: string): readonly string[] {
  if (id === "notification_mark_read") return ["notification_list"];
  if (isReviewWrite(id)) return ["comment_thread"];
  return [];
}
