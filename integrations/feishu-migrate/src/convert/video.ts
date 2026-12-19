/**
 * Some Doca builds cannot render `video` in rich text. When configured, turn
 * video nodes into attachment nodes before the initial import; the file stays
 * downloadable and the content is not silently dropped.
 */
export function degradeVideos(content: unknown): {
  content: unknown;
  count: number;
} {
  let count = 0;
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== "object") return value;
    const node = value as Record<string, unknown>;
    if (node.type === "video") {
      count += 1;
      return {
        ...(typeof node.id === "string" ? { id: node.id } : {}),
        type: "attachment",
        name:
          typeof node.name === "string" && node.name.trim()
            ? node.name
            : "视频",
        ...(typeof node.path === "string" ? { path: node.path } : {}),
        ...(typeof node.mimeType === "string"
          ? { mimeType: node.mimeType }
          : {}),
        children: Array.isArray(node.children) ? visit(node.children) : [],
      };
    }
    return Object.fromEntries(
      Object.entries(node).map(([key, child]) => [key, visit(child)]),
    );
  };
  return { content: visit(content), count };
}
