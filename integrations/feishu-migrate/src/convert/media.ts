const markerPattern =
  /^(feishu-media|feishu-file|feishu-board|feishu-video):([A-Za-z0-9_-]{1,200})$/;

function mapNodes(
  content: unknown,
  transform: (marker: string) => string,
): unknown {
  if (Array.isArray(content))
    return content.map((child) => mapNodes(child, transform));
  if (!content || typeof content !== "object") return content;
  const node = content as Record<string, unknown>;
  const isMedia =
    node.type === "image" ||
    node.type === "attachment" ||
    node.type === "video";
  const match =
    isMedia && typeof node.path === "string" && markerPattern.test(node.path);
  return {
    ...node,
    ...(match ? { path: transform(node.path as string) } : {}),
    ...(Array.isArray(node.children)
      ? { children: mapNodes(node.children, transform) }
      : {}),
  };
}

export function mediaReferences(content: unknown): ReadonlySet<string> {
  const refs = new Set<string>();
  mapNodes(content, (marker) => {
    refs.add(marker);
    return marker;
  });
  return refs;
}

export function replaceMediaReferences(
  content: unknown,
  replacements: ReadonlyMap<string, string>,
): unknown {
  return mapNodes(content, (marker) => {
    const resolved = replacements.get(marker);
    if (!resolved) throw new Error("迁移素材尚未上传");
    return resolved;
  });
}

/** Replace media that could not be downloaded with a plain-text placeholder. */
export function replaceSkippedMedia(
  content: unknown,
  messages: ReadonlyMap<string, string>,
): unknown {
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== "object") return value;
    const node = value as Record<string, unknown>;
    const isMedia =
      node.type === "image" ||
      node.type === "attachment" ||
      node.type === "video";
    if (
      isMedia &&
      typeof node.path === "string" &&
      messages.has(node.path)
    )
      return {
        ...(typeof node.id === "string" ? { id: node.id } : {}),
        type: "paragraph",
        children: [{ text: messages.get(node.path) }],
      };
    return {
      ...node,
      ...(Array.isArray(node.children)
        ? { children: visit(node.children) }
        : {}),
    };
  };
  return visit(content);
}
