import { createAtomicInlineExtension } from "@smartdoca/slate";
import { DocaYjsDocument, mentionCodec, referenceCodec } from "@core/modules/documents/codecs/rich-runtime.js";
import { resolveRichAnchor } from "@core/modules/documents/codecs/rich-anchor.js";
import { captureRichSelection } from "@web/features/comments/rich-selection-anchor.js";
import { expect, it } from "vitest";
import { createEditor } from "slate";
import { Doc, YjsDocument } from "@smartdoca/slate/yjs";
import { blockOffset, slatePoint } from "@smartdoca/slate/headless";

it("maps marked leaves, emoji UTF-16 offsets and mention object markers without using visible name length", () => {
  const editor = createEditor();
  editor.isInline = (n) => String(n.type) === "mention";
  editor.children = [
    {
      id: "p",
      type: "paragraph",
      children: [
        { text: "你好🙂", bold: true },
        {
          id: "m",
          type: "mention",
          userId: "u",
          name: "很长的用户名称",
          children: [{ text: "" }],
        },
        { text: "后半段" },
      ],
    },
  ] as unknown as typeof editor.children;
  expect(blockOffset(editor, { path: [0, 2], offset: 2 })).toEqual({
    blockId: "p",
    offset: 7,
  });
  expect(slatePoint(editor, "p", 7)).toEqual({ path: [0, 2], offset: 2 });
  expect(slatePoint(editor, "missing", 0)).toBeNull();
});

it("a cursor relative point follows concurrent text inserted before it", () => {
  const doc = new Doc(),
    runtime = new YjsDocument(doc);
  try {
    runtime.initialize([
      { id: "p", type: "paragraph", children: [{ text: "abcdef" }] },
    ]);
    const cursor = runtime.createCommentAnchor("p", 3, 3);
    runtime.editText("p", 0, 0, "你好");
    expect(runtime.resolveCommentAnchor(cursor).start).toBe(5);
  } finally {
    runtime.destroy();
    doc.destroy();
  }
});

it.each([mentionCodec, referenceCodec])("roundtrips the character after $type in both comments and presence", (codec) => {
  const editor = createEditor();
  const doc = new Doc();
  const runtime = new DocaYjsDocument(doc);
  try {
    const { plugin } = createAtomicInlineExtension({
      ...codec, decode: (data,identity) => codec.decode(data,identity) as import("@smartdoca/slate").CustomElement,
      render: () => null,
    });
    editor.isInline = node => !!plugin.isInline?.(node);
    editor.isVoid = node => !!plugin.isVoid?.(node);
    const key = codec === mentionCodec ? "userId" : "documentId";
    const atom = codec.decode({ [key]: crypto.randomUUID(), label: "Alice" }, { id: crypto.randomUUID() });
    editor.children = [{id:"p", type:"paragraph", children:[{text:"A"}, atom, {text:"BC"}]}] as typeof editor.children;
    runtime.initialize(editor.children);
    let writes = 0;
    doc.on("update", () => writes++);
    const anchor = { path:[0,2],offset:0 }, focus = { path:[0,2],offset:1 };
    const comment = captureRichSelection(editor,runtime,{anchor,focus});
    const [part] = resolveRichAnchor(runtime,comment);
    expect(comment.quote).toBe("B");
    expect([part!.start,part!.end]).toEqual([2,3]);
    for (const [point,offset] of [[anchor,2],[focus,3]] as const) {
      expect(blockOffset(editor,point)).toEqual({blockId:"p", offset});
      expect(slatePoint(editor,"p",offset)).toEqual(point);
    }
    expect(writes).toBe(0);
  } finally { runtime.destroy(); doc.destroy(); }
});
