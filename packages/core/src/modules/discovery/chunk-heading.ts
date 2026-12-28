import { graphemeSegments } from "unicode-segmenter/grapheme";

export function boundedPrefix(value: string, limit: number) {
  if (value.length <= limit) return value;
  // One code point of lookahead is enough to detect a crossing grapheme.
  for (const { index, segment } of graphemeSegments(
    value.slice(0, limit + 2),
  )) {
    if (index + segment.length <= limit) continue;
    if (index > 0) return value.slice(0, index);
    // Even a single oversized grapheme must make progress without splitting
    // a surrogate pair.
    const last = value.charCodeAt(limit - 1);
    return value.slice(0, last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit);
  }
  return value;
}

/** Unheaded passages use this same label in the projection and search UI. */
export function projectedTitle(title: string) {
  return boundedPrefix(title.trim(), 80);
}
