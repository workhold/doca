import type { Editor, Element, Range } from "slate";
import { selectionSegments } from "@smartdoca/slate/headless";
import type { YjsDocument } from "@smartdoca/slate/yjs";
import {
  combineRichAnchors,
  encodeRichAnchorPart,
  type RichAnchorPart,
  RICH_BLOCK_ANCHOR_TYPES,
  richBlockQuote,
} from "@core/modules/documents/codecs/rich-anchor.js";

function blockPart(block: Element): RichAnchorPart {
  const record = block as unknown as Record<string, unknown>;
  return { kind: "block", blockId: String(block.id), quote: richBlockQuote(record), start: "", end: "" };
}

/** One anchor per selected text or atomic block, in document order. */
export function captureRichSelection(editor: Editor, runtime: YjsDocument, selection: Range, epochId?: string) {
  const parts: RichAnchorPart[] = [];
  for (const part of selectionSegments(editor, selection, RICH_BLOCK_ANCHOR_TYPES)) {
    parts.push("block" in part ? blockPart(part.block) :
      encodeRichAnchorPart(runtime.createCommentAnchor(part.blockId, part.from, part.to)));
  }
  if (!parts.length) throw Error("comment_need_selection");
  return combineRichAnchors(parts, epochId);
}
