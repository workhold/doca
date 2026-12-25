import { useEffect, useState, type RefObject } from "react";
import type { Point } from "slate";
import { blockOffset, slatePoint, activeCodePositions, codeCaret, textCaret, textRangeRects } from "@smartdoca/slate";
import { ReactEditor } from "slate-react";
import type { RichTextEditorHandle } from "@smartdoca/slate";
import type { YjsDocument } from "@smartdoca/slate/yjs";
import { realtime, toBase64, fromBase64 } from "@web/features/documents/realtime.js";

type TextPosition = { blockId: string; position: string; kind?: "text" };
type CodePosition = {
  blockId: string;
  kind: "code";
  offset: number;
  fingerprint: string;
};
type Position = TextPosition | CodePosition;
type Peer = {
  connectionId: string;
  name: string;
  color: string;
  selection: { anchor: Position; focus: Position };
};

export function RemoteCursors({
  id,
  handle,
  runtime,
  editable,
  visible,
  host,
}: {
  id: string;
  handle: RefObject<RichTextEditorHandle | null>;
  runtime: YjsDocument;
  editable: boolean;
  visible: boolean;
  host: RefObject<HTMLElement | null>;
}) {
  const [marks, setMarks] = useState<
    {
      id: string;
      name: string;
      color: string;
      caret: { left: number; top: number; height: number };
      rects: { left: number; top: number; width: number; height: number }[];
      flip: boolean;
    }[]
  >([]);
  useEffect(() => {
    let peers: Peer[] = [],
      previous = "",
      frame = 0;
    function position(point: Point): Position {
      const p = blockOffset(handle.current!.editor, point);
      const a = runtime.createCommentAnchor(p.blockId, p.offset, p.offset);
      return { blockId: p.blockId, position: toBase64(a.start) };
    }
    function resolve(p: TextPosition) {
      const a = runtime.resolveCommentAnchor({
        blockId: p.blockId,
        quote: "",
        start: fromBase64(p.position),
        end: fromBase64(p.position),
      });
      // A collapsed anchor is marked orphaned by the comment API by definition.
      // Resolve its point only if the block still exists in the current Slate tree.
      return slatePoint(handle.current!.editor, p.blockId, a.start);
    }
    function draw() {
      const editor = handle.current?.editor,
        container = host.current;
      if (!editable || !editor || !container) {
        setMarks([]);
        return;
      }
      const origin = container.getBoundingClientRect();
      const scroller = container.closest(".main-scroll");
      const ceiling = scroller ? scroller.getBoundingClientRect().top : 0;
      const flip = (caretTop: number) =>
        origin.top + caretTop - 21 < ceiling + 2;
      const rect = (r: DOMRect) => ({
        left: r.left - origin.left,
        top: r.top - origin.top,
        width: r.width,
        height: r.height,
      });
      setMarks(
        peers.flatMap((p) => {
          try {
            if (p.selection.focus.kind === "code") {
              const r = codeCaret(container, p.selection.focus);
              return r
                ? [
                    {
                      id: p.connectionId,
                      name: p.name,
                      color: p.color,
                      caret: rect(r),
                      rects: [],
                      flip: flip(r.top - origin.top),
                    },
                  ]
                : [];
            }
            if (p.selection.anchor.kind === "code") return [];
            const anchor = resolve(p.selection.anchor),
              focus = resolve(p.selection.focus);
            if (!anchor || !focus) return [];
            const r = textCaret(editor, focus);
            if (!r) return [];
            return [
              {
                id: p.connectionId,
                name: p.name,
                color: p.color,
                caret: rect(r),
                rects: textRangeRects(editor, { anchor, focus })
                  .filter((r) => r.width > 0)
                  .map(rect),
                flip: flip(r.top - origin.top),
              },
            ];
          } catch {
            return [];
          }
        }),
      );
    }
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    const unsubscribe = realtime.subscribe((m) => {
      if (m.type === "disconnected") {
        peers = [];
        previous = "";
        schedule();
      }
      if (m.room === id && m.type === "cursors") {
        peers = m.sessions;
        schedule();
      }
      if (m.room === id && ["update", "sync-response"].includes(m.type))
        schedule();
    });
    // Rate limited, selection-only messages; never serialize/rewrite document content.
    const timer = setInterval(() => {
      const editor = handle.current?.editor;
      let selection = null;
      try {
        const code = editable && activeCodePositions(host.current);
        if (code) selection = code;
        else if (
          editable &&
          editor?.selection &&
          ReactEditor.isFocused(editor)
        )
          selection = {
            anchor: position(editor.selection.anchor),
            focus: position(editor.selection.focus),
          };
      } catch {
        /* No valid caret in independent diagram/widget inputs. */
      }
      const next = JSON.stringify(selection);
      if (
        next !== previous &&
        realtime.send({
          type: "cursor",
          room: id,
          id: crypto.randomUUID(),
          selection,
        })
      )
        previous = next;
    }, 150);
    const observer = new ResizeObserver(schedule);
    if (host.current) observer.observe(host.current);
    const editableArea = host.current?.querySelector(".sk-page > [data-slate-editor]");
    if (editableArea) observer.observe(editableArea);
    document.addEventListener("scroll", schedule, true);
    runtime.doc.on("update", schedule);
    schedule();
    return () => {
      clearInterval(timer);
      cancelAnimationFrame(frame);
      observer.disconnect();
      unsubscribe();
      document.removeEventListener("scroll", schedule, true);
      runtime.doc.off("update", schedule);
      realtime.send({
        type: "cursor",
        room: id,
        id: crypto.randomUUID(),
        selection: null,
      });
    };
  }, [id, runtime, editable, handle, host]);
  if (!visible) return null;
  return (
    <div className="remote-cursors" aria-hidden="true">
      {editable &&
        marks.map((m) => (
          <div key={m.id}>
            {m.rects.map((r, i) => (
              <i
                key={i}
                className="remote-selection"
                style={{ ...r, background: m.color }}
              />
            ))}
            <span
              className="remote-caret"
              style={{ ...m.caret, borderColor: m.color }}
            >
              {m.name.trim() && <span
                className={m.flip ? "flip" : undefined}
                style={{ background: m.color }}
              >
                {m.name.trim()}
              </span>}
            </span>
          </div>
        ))}
    </div>
  );
}
