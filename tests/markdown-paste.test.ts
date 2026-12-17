import {
  withRichBlocks,
  type EditorValue,
  type RichEditor,
} from "@smartdoca/slate";
import { createYjsAdapter, Doc, YjsDocument } from "@smartdoca/slate/yjs";
import { createEditor, Editor, Element, Node, Transforms } from "slate";
import { withHistory } from "slate-history";
import { withReact } from "slate-react";
import { describe, expect, it } from "vitest";
import {
  convertMarkdownPaste,
  currentMarkdownPasteRange,
  readMarkdownPaste,
  replaceMarkdownPaste,
  trackMarkdownPaste,
  type PastedMarkdown,
} from "../apps/web/src/features/documents/markdown-paste.js";

const markdown = [
  "## Heading",
  "",
  "| Single column |",
  "| --- |",
  "| **Cell** |",
  "",
  "| Left | Right |",
  "| --- | --- |",
  "| 1 | 2 |",
  "",
  "```js",
  "  const n = 1;",
  "```",
].join("\n");

function clipboard(source: string, types = ["text/plain"]): DataTransfer {
  return { types, getData: () => source } as unknown as DataTransfer;
}

function editorWithBody(body: string) {
  const source: EditorValue = [
    {
      type: "paragraph",
      id: "title",
      title: "h1",
      children: [{ text: "Document" }],
    },
    { type: "paragraph", id: "body", children: [{ text: body }] },
    {
      type: "paragraph",
      id: "following",
      children: [{ text: "Following paragraph" }],
    },
  ];
  const editor = withRichBlocks(withHistory(withReact(createEditor())), {
    firstLineTitle: () => true,
  });
  editor.children = source;
  Editor.normalize(editor, { force: true });
  return editor;
}

function pasteIntoBody(editor: RichEditor, offset: number, end = offset) {
  Transforms.select(editor, {
    anchor: { path: [1, 0], offset },
    focus: { path: [1, 0], offset: end },
  });
  const data = clipboard(markdown);
  const input = readMarkdownPaste(data);
  if (!input) throw new Error("Expected Markdown fixture to be recognized");
  let paste: PastedMarkdown | undefined;
  trackMarkdownPaste(
    editor,
    input,
    () => editor.insertTextData(data),
    (result) => {
      paste = result;
    },
  );
  if (!paste) throw new Error("Expected the pasted range to be captured");
  return paste;
}

describe("rich-text Markdown paste", () => {
  it("offers conversion for structural plain text and skips ambiguous or incomplete source", () => {
    expect(readMarkdownPaste(clipboard("# configuration"))).toBeNull();
    expect(readMarkdownPaste(clipboard("## Heading\n\n- Task"))).not.toBeNull();
    expect(readMarkdownPaste(clipboard("```sh\n# comment"))).toBeNull();
    expect(
      readMarkdownPaste(clipboard(markdown.replace(/\n/g, "\r\n")))?.source,
    ).toBe(markdown);
  });

  it("recognizes Markdown with other clipboard representations and skips native fragments and files", () => {
    const source = "## 是事实";
    expect(
      readMarkdownPaste(
        clipboard(source, ["text/plain", "text/html", "text/rtf"]),
      )?.source,
    ).toBe(source);
    expect(
      readMarkdownPaste(
        clipboard(source, ["text/plain", "application/vnd.code.copy"]),
      )?.source,
    ).toBe(source);
    expect(readMarkdownPaste(clipboard(source, ["text/html"]))).toBeNull();
    expect(
      readMarkdownPaste(
        clipboard(source, ["text/plain", "text/html", "application/x-slate-fragment"]),
      ),
    ).toBeNull();
    expect(readMarkdownPaste(clipboard(source, ["text/plain", "Files"]))).toBeNull();
  });

  it("recognizes one pasted Markdown heading and converts it to a native block", async () => {
    const source = "## 是事实";
    const input = readMarkdownPaste(clipboard(source));
    expect(input?.source).toBe(source);
    expect(await convertMarkdownPaste(input!)).toEqual([
      expect.objectContaining({
        type: "paragraph",
        title: "h2",
        children: [{ text: "是事实" }],
      }),
    ]);
    expect(readMarkdownPaste(clipboard("##是事实"))).toBeNull();
  });

  it("replaces an expanded paste in place and undoes only the conversion", async () => {
    const paste = pasteIntoBody(
      editorWithBody("Before remove this After"),
      7,
      19,
    );
    const { editor } = paste;
    const snapshot = structuredClone(editor.children);
    const range = currentMarkdownPasteRange(paste);
    expect(range).not.toBeNull();
    expect(
      snapshot.some((node) => Node.string(node).includes("## Heading")),
    ).toBe(true);
    const converted = await convertMarkdownPaste(paste.markdown);
    replaceMarkdownPaste(editor, range!, converted);
    expect(
      editor.children.map((node) => Element.isElement(node) && node.type),
    ).toEqual([
      "paragraph",
      "paragraph",
      "paragraph",
      "table",
      "table",
      "code-block",
      "paragraph",
      "paragraph",
    ]);
    expect(editor.children[2]).toMatchObject({ title: "h2" });
    expect(editor.children[3]).toMatchObject({
      columns: [{ width: 180 }],
      children: [
        {
          children: [{ children: [{ children: [{ text: "Single column" }] }] }],
        },
        {
          children: [
            { children: [{ children: [{ text: "Cell", bold: true }] }] },
          ],
        },
      ],
    });
    expect(editor.children[4]).toMatchObject({ columns: [{}, {}] });
    expect(editor.children[5]).toMatchObject({
      language: "js",
      code: "  const n = 1;",
    });
    expect(Node.string(editor.children[1]!)).toBe("Before ");
    expect(Node.string(editor.children[6]!)).toBe("After");
    editor.undo();
    expect(editor.children).toEqual(snapshot);
    paste.range.unref();
  });

  it("replaces complete pasted paragraphs without leaving a leading blank paragraph", async () => {
    const paste = pasteIntoBody(editorWithBody(""), 0);
    replaceMarkdownPaste(
      paste.editor,
      currentMarkdownPasteRange(paste)!,
      await convertMarkdownPaste(paste.markdown),
    );
    expect(paste.editor.children[1]).toMatchObject({ title: "h2" });
    paste.range.unref();
  });

  it("undoes immediate confirmation separately in the live Yjs history", async () => {
    const document = new Doc();
    const runtime = new YjsDocument(document);
    const editor = editorWithBody("");
    runtime.initialize(structuredClone(editor.children));
    const adapter = createYjsAdapter(runtime);
    const disconnect = await adapter.connect?.(editor);
    editor.onChange = () =>
      adapter.onLocalChange?.(editor.children, editor.operations);
    try {
      const input = readMarkdownPaste(clipboard(markdown))!;
      const converted = await convertMarkdownPaste(input);
      const paste = pasteIntoBody(editor, 0);
      await Promise.resolve();
      const justPasted = structuredClone(runtime.getValue());
      expect(runtime.undoManager.undoStack).toHaveLength(1);
      replaceMarkdownPaste(
        editor,
        currentMarkdownPasteRange(paste)!,
        converted,
        runtime.undoManager,
      );
      await Promise.resolve();
      expect(runtime.undoManager.undoStack).toHaveLength(2);
      editor.undo();
      expect(runtime.getValue()).toEqual(justPasted);
      paste.range.unref();
    } finally {
      disconnect?.();
      runtime.destroy();
      document.destroy();
    }
  });

  it("tracks edits outside the paste and rejects changes to its contents", () => {
    const paste = pasteIntoBody(editorWithBody("Prefix Suffix"), 7);
    Transforms.insertText(paste.editor, "Start ", {
      at: { path: [1, 0], offset: 0 },
    });
    const range = currentMarkdownPasteRange(paste);
    expect(range?.anchor.offset).toBe(13);
    Transforms.insertText(paste.editor, "changed", {
      at: { ...range!.anchor, offset: 14 },
    });
    expect(currentMarkdownPasteRange(paste)).toBeNull();
    paste.range.unref();
  });
});
