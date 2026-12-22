import { withRichBlocks } from "@smartdoca/slate";
import { createYjsAdapter, encodeStateAsUpdate } from "@smartdoca/slate/yjs";
import { createEditor, Node } from "slate";
import { withHistory } from "slate-history";
import { withReact } from "slate-react";
import { expect, it } from "vitest";
import { createRichEditorSession } from "../apps/web/src/features/documents/rich-editor-session.js";

it("undoes the first IME commit in a restored empty block without undoing a peer's edit", async () => {
  const peer = createRichEditorSession();
  peer.runtime.initialize([
    { type: "paragraph", id: "title", title: "h1", children: [{ text: "标题" }] },
    { type: "paragraph", id: "body", children: [{ text: "" }] },
  ]);
  const { runtime, doc } = createRichEditorSession();
  const editor = withRichBlocks(withHistory(withReact(createEditor())), {
    firstLineTitle: () => true,
  });
  editor.children = structuredClone(runtime.restore(encodeStateAsUpdate(peer.doc)));
  const adapter = createYjsAdapter(runtime);
  const disconnect = await adapter.connect?.(editor);
  const writes: Uint8Array[] = [];
  const stop = runtime.onLocalUpdate(update => {
    writes.push(update);
    peer.runtime.applyRemoteUpdate(update);
  });
  const assertText = (expected: string) => {
    for (const replica of [runtime, peer.runtime])
      expect(Node.string(replica.getValue()[1]!)).toBe(expected);
  };
  try {
    expect(runtime.undoManager.canUndo()).toBe(false);
    adapter.setComposing?.(true);
    const next = structuredClone(editor.children);
    next[1] = { type: "paragraph", id: "body", children: [{ text: "中文" }] };
    editor.children = next;
    adapter.onLocalChange?.(next, [
      { type: "insert_text", path: [1, 0], offset: 0, text: "中文" },
    ]);
    adapter.setComposing?.(false);
    await Promise.resolve();
    assertText("中文");
    expect(runtime.undoManager.canUndo()).toBe(true);
    runtime.applyRemoteUpdate(peer.runtime.editText("body", 2, 0, "远端"));
    assertText("中文远端");
    runtime.undo();
    assertText("远端");
    expect(runtime.undoManager.canUndo()).toBe(false);
    runtime.redo();
    assertText("中文远端");
    expect(writes).toHaveLength(3);
  } finally {
    stop();
    disconnect?.();
    runtime.destroy();
    doc.destroy();
    peer.runtime.destroy();
    peer.doc.destroy();
  }
});
