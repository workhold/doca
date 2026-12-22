import { Doc } from "@smartdoca/slate/yjs";
import { DocaYjsDocument } from "@core/modules/documents/codecs/rich-runtime.js";

export function createRichEditorSession() {
  const doc = new Doc();
  const runtime = new DocaYjsDocument(doc);
  // An IME commit can create and write a paragraph's first Y.Text in one
  // transaction, before the adapter discovers it. Keep the SDK's local origins.
  runtime.undoManager.addToScope(doc);
  return { doc, runtime };
}
