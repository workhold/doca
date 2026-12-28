/** Shared document search scopes. Web discovery keeps its own route policy. */
export const documentSearchScopes = [
  "all",
  "personal",
  "public",
  "owned",
  "shared",
  "favorites",
  "recent",
] as const;

type ContentMode = "all" | "documents" | "files";

/** Only explicit controls narrow the sources. A format describes a document. */
export function searchResultLayout(contentMode: ContentMode, format = "") {
  const documents = contentMode !== "files";
  const all = contentMode === "all" && !format;
  return {
    showDocuments: documents,
    showFileHits: !documents || all,
    nestFiles: all,
    format: documents && format ? format : undefined,
  };
}

/** Explicit title matches outrank semantic neighbours. Ignore decoration and
 * spacing, but require the whole topic rather than one shared brand token. */
export function titleMatchTier(title: string, topic: string) {
  const compact = (value: string) =>
    value
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, "");
  const needle = compact(topic),
    haystack = compact(title);
  if (needle.length < 2) return 0;
  if (haystack === needle) return 2;
  return haystack.includes(needle) ? 1 : 0;
}
