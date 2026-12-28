import { describe, expect, it } from "vitest";
import { reviewToolIds } from "@core/shared/mcp-review.js";
import {
  missingReviewReads,
  reviewPresets,
  standardGrants,
} from "@web/features/mcp/mcp-grants.js";

const catalog = {
  tools: [
    "document_read",
    "knowledge_search",
    "knowledge_book",
    "file_manage",
    "rag_retrieve",
    "document_outline",
    ...reviewToolIds,
  ].map((id) => ({ id })),
  skills: [{ id: "writing" }],
};

describe("MCP grant selection", () => {
  it("separates the existing standard grants from every opt-in tool", () => {
    expect(standardGrants(catalog)).toEqual({
      toolIds: [
        "document_read",
        "knowledge_search",
        "knowledge_book",
        "file_manage",
      ],
      skillIds: ["writing"],
    });
  });

  it("offers fixed review sets without notifications, implicit skills or mixed write tools", () => {
    const read = [
      "knowledge_search",
      "document_read",
      "resource_list",
      "library_children",
      "comment_list",
      "comment_thread",
    ];
    expect(reviewPresets.read).toEqual(read);
    expect(reviewPresets.participate).toEqual([
      ...read,
      "comment_create",
      "comment_reply",
    ]);
    expect(missingReviewReads(reviewPresets.participate)).toEqual([]);
  });

  it("reports prerequisites without silently selecting a read permission", () => {
    const write = [
      "comment_reply",
      "comment_resolve",
      "notification_mark_read",
    ];
    expect(missingReviewReads(write)).toEqual([
      "comment_thread",
      "notification_list",
    ]);
    expect(missingReviewReads([...write, "notification_list"])).toEqual([
      "comment_thread",
    ]);
    expect(write).toHaveLength(3);
  });
});
