import { graphemeSegments } from "unicode-segmenter";

const segmenter =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("zh-CN", { granularity: "word" })
    : null;

/**
 * Small, deterministic tokenizer shared by the database fallback and callers
 * constructing FTS queries. CJK characters are emitted individually because
 * SQLite's unicode61 tokenizer does not split a run of Han text.
 */
export function searchTokens(value: string): string[] {
  const normalized = value.normalize("NFKC").toLowerCase();
  const tokens = tokenizeParts(normalized);
  return [...new Set(tokens)].filter((token) => token.length > 0).slice(0, 32);
}

function tokenizeParts(normalized: string): string[] {
  const tokens: string[] = [];
  const add = (part: string) => {
    const clean = part.trim();
    if (!clean) return;
    if (/^[\p{Script=Han}]+$/u.test(clean)) {
      for (const part of graphemeSegments(clean)) tokens.push(part.segment);
    } else if (/^[\p{L}\p{N}_-]+$/u.test(clean)) tokens.push(clean);
  };
  if (segmenter) {
    for (const { segment, isWordLike } of segmenter.segment(normalized)) {
      if (!isWordLike) continue;
      // Intl.Segmenter can keep "notes.txt" together as one word.
      if (segment.includes(".")) {
        for (const word of segment.split(".")) add(word);
      } else add(segment);
    }
  } else {
    for (const part of normalized.split(/[^\p{L}\p{N}_-]+/u)) add(part);
  }
  return tokens;
}

/** SQLite FTS5 MATCH input. Every concrete token is required. */
export function searchQuery(value: string): string {
  return searchTokens(value)
    .map((token) => `"${token.replaceAll('"', '""')}"`)
    .join(" AND ");
}

/** Plain text query for PostgreSQL plainto_tsquery. */
export function postgresSearchQuery(value: string): string {
  return searchTokens(value).join(" ");
}

/** Text indexed by SQLite FTS5 and PostgreSQL to_tsvector. */
export function tokenizeSearchText(value: string): string {
  // Index text keeps order, repeated terms and the complete document. Query
  // terms are deduplicated and bounded separately in searchTokens().
  return tokenizeParts(value.normalize("NFKC").toLowerCase()).join(" ");
}
