import { Doc } from "@smartdoca/slate/yjs";
import { DocaYjsDocument } from "@core/modules/documents/codecs/rich-runtime.js";

export function createRichEditorSession() {
  const doc = new Doc();
  const runtime = new DocaYjsDocument(doc);
  // Slate scopes new composition text before its first local update.
  return { doc, runtime };
}
