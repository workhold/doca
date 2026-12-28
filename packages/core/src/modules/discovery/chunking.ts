import { graphemeSegments } from "unicode-segmenter/grapheme";
import { fileExtractText } from "../../../../db/src/file-extract-text.js";

export { fileExtractText };

/**
 * The host-side chunking contract shared by live documents and extracted files.
 *
 * Editors persist a plain-text projection in `document_states.text`. The
 * editor packages own the document model, while this module owns the search
 * representation and its stable anchors. Keeping the chunker independent from
 * the database lets a rebuild use the same output before the optional metadata
 * columns are installed.
 */

export const ONLINE_DOCUMENT_FORMATS = [
  "rich_text",
  "markdown",
  "spreadsheet",
  "presentation",
  "canvas",
] as const;

export type OnlineDocumentFormat = (typeof ONLINE_DOCUMENT_FORMATS)[number];
export type ChunkFormat = OnlineDocumentFormat | "file";

export type ChunkInput = {
  title: string;
  text: string;
  format?: ChunkFormat | string | null;
  parentKey?: string;
};

export type StructuredChunk = {
  ordinal: number;
  text: string;
  heading: string;
  anchor: string;
  format: ChunkFormat | string;
  parentKey?: string;
};

const DEFAULT_MAX_CHUNKS = 40;
const MAX_CHUNK_LENGTH = 3500;
const TARGET_CHUNK_LENGTH = 700;
const MAX_CHUNK_TARGET = 1100;

/** Stable physical parent identities used by search distinct and RAG. */
export function documentParentKey(resourceId: string) {
  return `doc:${resourceId}`;
}

export function fileParentKey(storageObjectId: string) {
  return `file_obj:${storageObjectId}`;
}

function boundedPrefix(value: string, limit: number) {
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

function headingFor(part: string, fallback: string) {
  const mark = /^(#{1,3})\s+(.+)/u.exec(part);
  return boundedPrefix(mark?.[2]?.trim() || fallback, 80);
}

/**
 * Split the text projection into deterministic, heading-aware chunks. The
 * algorithm deliberately does not inspect editor-private state. All five
 * online editors therefore share the same stable contract and file extracts
 * can use it as well.
 */
export function chunkText(input: ChunkInput): StructuredChunk[] {
  const title = boundedPrefix(input.title.trim(), 80);
  const source = (input.text || input.title).replace(/\r\n/g, "\n").trim();
  if (!source) return [];

  const headed = source
    .split(/\n(?=#{1,3} )/u)
    .map((part) => part.trim())
    .filter(Boolean);
  const parts =
    headed.length > 1
      ? headed
      : source
          .split(/\n{2,}/u)
          .map((part) => part.trim())
          .filter(Boolean);
  const chunks: StructuredChunk[] = [];
  let buffer = "";
  let heading = title;
  const flush = () => {
    let remaining = buffer.trim();
    buffer = "";
    while (remaining && chunks.length < DEFAULT_MAX_CHUNKS) {
      const text = boundedPrefix(remaining, MAX_CHUNK_LENGTH);
      const ordinal = chunks.length;
      chunks.push({
        ordinal,
        text,
        heading,
        anchor: JSON.stringify({ heading, ordinal }),
        format: input.format || "rich_text",
        ...(input.parentKey ? { parentKey: input.parentKey } : {}),
      });
      remaining = remaining.slice(text.length);
    }
  };

  for (const part of parts.length ? parts : [source]) {
    if (buffer && buffer.length + part.length > MAX_CHUNK_TARGET) flush();
    if (chunks.length >= DEFAULT_MAX_CHUNKS) break;
    if (!buffer) heading = headingFor(part, heading);
    buffer = buffer ? `${buffer}\n${part}` : part;
    if (buffer.length >= TARGET_CHUNK_LENGTH) flush();
  }
  flush();
  return chunks;
}

export function chunkDocument(
  input: Omit<ChunkInput, "format"> & { format: OnlineDocumentFormat },
) {
  return chunkText(input);
}

export function chunkFileExtract(input: {
  title: string;
  description?: string | null;
  extract?: string | null;
  storageObjectId?: string;
}) {
  const sections = [
    input.title,
    input.description?.trim(),
    fileExtractText(input.extract),
  ]
    .filter((value): value is string => !!value)
    .join("\n");
  return chunkText({
    title: input.title,
    text: sections,
    format: "file",
    ...(input.storageObjectId
      ? { parentKey: fileParentKey(input.storageObjectId) }
      : {}),
  });
}
