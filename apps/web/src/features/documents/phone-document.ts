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

export function selectionMenuTop(
  top: number,
  bottom: number,
  start: number,
  end: number,
) {
  // Native selection menus occupy the area above the quote. Leave room for
  // drag handles below it, or clear the menu when the keyboard limits space.
  const height = 50;
  const below = bottom + 34;
  const above = top - height - 90;
  const limit = end - height - 8;
  return Math.max(start + 4, Math.min(limit, below <= limit ? below : above));
}

// Use the package's revision-stamped match, never the first occurrence of a quote.
export function selectedMatch(
  runtime: YjsDocument,
  anchor: RichAnchor,
  matches: EditorFindMatch[],
  comments: string[],
) {
  if (anchor.segments || anchor.kind) return;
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
    return matches.find(
      (m) =>
        m.kind === "text" &&
        m.blockId === part.blockId &&
        m.start === part.start &&
        m.end === part.end &&
        m.text === anchor.quote,
    );
  } catch {
    // If a range cannot be verified the suggestion is still available to copy.
    return;
  }
}
