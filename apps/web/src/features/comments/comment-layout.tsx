import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { ReactEditor } from "slate-react";
import type { RichTextEditorHandle } from "@smartdoca/slate";
import type { YjsDocument } from "@smartdoca/slate/yjs";
import { slatePoint } from "@web/features/documents/editor-presence.js";
import { resolveRichAnchor } from "@core/modules/documents/codecs/rich-anchor.js";
import { placeCommentCards } from "@web/features/comments/comment-position.js";
import { richBlockElement } from "./rich-block-element.js";

/** Each root thread stays a separate card, aligned to its own live CRDT anchor. */
export function CommentCards({
  children,
  handle,
  contentHost,
  runtime,
}: {
  children: ReactNode;
  handle: RefObject<RichTextEditorHandle | null>;
  contentHost: RefObject<HTMLElement | null>;
  runtime: YjsDocument;
}) {
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0;
    function layout() {
      const host = rail.current;
      const slate = handle.current;
      if (!host || !slate) return;
      const editor = slate.editor;
      const cards = Array.from(host.children) as HTMLElement[];
      // Cards and anchors share the document scrollport in every layout.
      const top = host.getBoundingClientRect().top;
      const positions = cards
        .map((card) => {
          // Measure at the final rail width, including expanded replies/images.
          card.style.width = "100%";
          let target = 0;
          try {
            const a = JSON.parse(card.dataset.anchor!);
            const p = resolveRichAnchor(runtime, a)[0];
            if (p?.kind === "block" || p?.inputRange) {
              const el = richBlockElement(contentHost.current, p.blockId);
              const codeRect = p.inputRange
                ? slate.getCodeRangeRects(p.blockId, ...p.inputRange)[0]
                : undefined;
              if (el?.clientWidth) target = (codeRect ?? el.getBoundingClientRect()).top - top;
            } else {
              const point = p && slatePoint(editor, p.blockId, p.start);
              if (point) {
                const range = ReactEditor.toDOMRange(editor, {
                  anchor: point,
                  focus: point,
                });
                target = (range.getClientRects()[0]?.top ?? top) - top;
              }
            }
          } catch {
            /* Deleted anchors remain separate, accessible cards. */
          }
          return { card, target };
        })
        .sort((a, b) => a.target - b.target);
      let bottom = 0;
      const placed = placeCommentCards(
        positions.map(({ card, target }, order) => ({
          id: String(order),
          order,
          target,
          height: card.offsetHeight,
        })),
      );
      for (const { id, top: y } of placed) {
        const card = positions[Number(id)]!.card;
        card.style.position = "absolute";
        card.style.top = `${y}px`;
        bottom = y + card.offsetHeight + 16;
      }
      host.style.height = `${bottom}px`;
    }
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(layout);
    };
    const codeScrolled = (event: Event) => {
      if (event.target instanceof HTMLTextAreaElement && event.target.matches(".sk-code-editor"))
        schedule();
    };
    const observer = new ResizeObserver(schedule);
    if (rail.current) {
      Array.from(rail.current.children).forEach((c) => observer.observe(c));
      const editor = rail.current
        .closest(".editor-columns")
        ?.querySelector(".editor-content");
      if (editor) observer.observe(editor);
    }
    runtime.doc.on("update", schedule);
    const content = contentHost.current;
    const views = new MutationObserver(schedule);
    if (content) views.observe(content, { subtree: true, attributes: true, attributeFilter: ["data-view"] });
    content?.addEventListener("scroll", codeScrolled, true);
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      views.disconnect();
      runtime.doc.off("update", schedule);
      content?.removeEventListener("scroll", codeScrolled, true);
      window.removeEventListener("resize", schedule);
    };
  }, [children, contentHost, handle, runtime]);
  return (
    <div className="comment-cards" ref={rail}>
      {children}
    </div>
  );
}
