/** The availability probe only controls the entry point. It cannot prove how
 * an individual request was executed, particularly during a rebuild. */
export async function semanticSearchHint(
  check: () => Promise<{ status: string }>,
) {
  try {
    const { status } = await check();
    switch (status) {
      case "ready":
        return null;
      case "disabled":
        return "search.semanticDisabled";
      case "pending":
        return "search.semanticPending";
      case "building":
        return "search.semanticBuilding";
      default:
        return "search.aiDown";
    }
  } catch (error) {
    // Older servers accept the same search requests without a status route.
    return (error as { status?: number } | null)?.status === 404
      ? null
      : "search.aiDown";
  }
}

export function searchMatchLabel(
  page: { mode?: string; items: readonly unknown[] },
  semanticRequested: boolean,
  source: "documents" | "files",
) {
  if (semanticRequested && page.mode === "keyword")
    return source === "files"
      ? "search.fileFallback"
      : "search.documentFallback";
  if (!page.items.length) return null;
  if (page.mode === "ai") return "search.sortSemantic";
  if (page.mode === "keyword") return "search.sortKeyword";
  return null;
}
