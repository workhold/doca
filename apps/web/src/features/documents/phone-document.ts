import type { EditorFindMatch } from "@smartdoca/slate";
import type { YjsDocument } from "@smartdoca/slate/yjs";
import {
  quotedRichAnchor,
  resolveRichAnchor,
  type RichAnchor,
} from "@core/modules/documents/codecs/rich-anchor.js";

export function phonePresentation(
  surface: { embedded: boolean; touch: boolean; narrow: boolean; dsh: boolean },
  options: { editor: boolean; ai: boolean },
) {
  const phone =
    !surface.dsh && (surface.embedded || (surface.touch && surface.narrow));
  return {
    phone,
    editor: phone && options.editor,
    ai: phone && options.ai,
    dsh: surface.dsh,
  };
}
export type PhonePresentation = ReturnType<typeof phonePresentation>;

// Use the package's revision-stamped match, never the first occurrence of a quote.
export function selectedMatch(
  runtime: YjsDocument,
  anchor: RichAnchor,
  match: EditorFindMatch | null,
  comments: string[],
) {
  if (anchor.segments || anchor.kind || match?.kind !== "text") return;
  try {
    const [part] = resolveRichAnchor(runtime, anchor);
    if (!part || part.kind || quotedRichAnchor(runtime, part) !== anchor.quote)
      return;
    for (const value of comments) {
      const ranges = resolveRichAnchor(runtime, JSON.parse(value));
      if (
        ranges.some(
          (r) =>
            r.blockId === part.blockId &&
            r.start < part.end &&
            r.end > part.start,
        )
      )
        return;
    }
    if (
      match.blockId === part.blockId &&
      match.start === part.start &&
      match.end === part.end &&
      match.text === anchor.quote
    ) return match;
  } catch {
    // If a range cannot be verified the suggestion is still available to copy.
    return;
  }
}
