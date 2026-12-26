import { selectedTextRange, textRangeRects, selectionBounds, selectMediaNode, mediaSelector, selectedMediaSelector } from "@smartdoca/slate";
import { AIReferenceButton } from "@web/features/ai/ai-context.js";
import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { selectionMenuTop } from "../documents/phone-document.js";
import { Copy, MessageSquare, Sparkles } from "lucide-react";
import { useI18n } from "@web/shared/i18n.js";
import { Range } from "slate";
import type { CodeSelection, RichTextEditorHandle } from "@smartdoca/slate";
import type { YjsDocument } from "@smartdoca/slate/yjs";
import type { Comment } from "@web/shared/api.js";
import { resolveRichAnchor } from "@core/modules/documents/codecs/rich-anchor.js";
import { slatePoint } from "@smartdoca/slate";
import { richBlockElement } from "./rich-block-element.js";

export { selectedTextRange } from "@smartdoca/slate";
export function SelectionCommentAction({
  host,
  handle,
  editable,
  canComment,
  compact,
  suppressAI,
  onAsk,
  create,
}: {
  host: RefObject<HTMLElement | null>;
  handle: RefObject<RichTextEditorHandle | null>;
  editable: boolean;
  canComment: boolean;
  compact: boolean;
  suppressAI: boolean;
  onAsk?: () => void;
  create: (code?: CodeSelection) => void;
}) {
  const { t } = useI18n();
  const [toolbar, setToolbar] = useState<HTMLElement | null>(null),
    [rect, setRect] = useState<{ left: number; top: number; code?: CodeSelection } | null>(null);
  const [copyMessage, setCopyMessage] = useState("");
  useEffect(() => {
    if (!copyMessage) return;
    const timer = setTimeout(() => setCopyMessage(""), 1800);
    return () => clearTimeout(timer);
  }, [copyMessage]);
  const picked = useRef<HTMLElement | null>(null);
  const selectMedia = (el: HTMLElement) => {
    if (handle.current) selectMediaNode(handle.current.editor, el);
  };
  useEffect(() => {
    let frame = 0;
    let sourcePointer: number | null = null;
    const selectionKeys = new Set<string>();
    const update = () => {
      const h = host.current;
      const slate = handle.current;
      if (!h || !slate) return;
      const e = slate.editor;
      // A narrow selection menu is independent of the editor's formatting bar.
      if (!compact) setToolbar(h.querySelector<HTMLElement>(".sk-floating"));
      if (sourcePointer !== null || selectionKeys.size) return;
      const code = slate.getCodeSelection();
      if (code) {
        const r = code.end > code.start && slate.getCodeRangeRects(code.blockId, code.start, code.end).find(
          ({ bottom, top, left, right }) => bottom > 0 && top < window.innerHeight && right > 0 && left < window.innerWidth,
        );
        setRect(code && r
          ? {
              left: Math.max(8, Math.min(window.innerWidth - 50, r.left + r.width / 2 - 18)),
              top: r.top > 60 ? r.top - 44 : r.bottom + 8,
              code,
            }
          : null);
        return;
      }
      const held =
        picked.current && h.contains(picked.current) ? picked.current : null;
      const media = h.querySelector<HTMLElement>(selectedMediaSelector) ?? held;
      if (media) {
        const r = media.getBoundingClientRect();
        setRect(
          r.height && r.bottom > 0
            ? {
                left: Math.max(8, Math.min(window.innerWidth - 90, r.left)),
                top: r.top > 60 ? r.top - 44 : r.bottom + 8,
              }
            : null,
        );
        return;
      }
      try {
        const selection = selectedTextRange(e, h);
        if (!selection || Range.isCollapsed(selection)) {
          setRect(null);
          return;
        }
        const r = selectionBounds(e, selection);
        if (compact) {
          const viewport = window.visualViewport;
          const start = viewport?.offsetTop ?? 0;
          const dock = document.querySelector(".phone-toolbar");
          const end = Math.min(start + (viewport?.height ?? window.innerHeight),
            dock?.getBoundingClientRect().top ?? Infinity);
          setRect(r.height && r.bottom > start && r.top < end
            ? { left: (viewport?.offsetLeft ?? 0) + (viewport?.width ?? window.innerWidth) / 2,
                top: selectionMenuTop(r.top, r.bottom, start, end) }
            : null);
          return;
        }
        setRect(
          r.height && r.bottom > 0
            ? {
                left: Math.max(
                  8,
                  Math.min(window.innerWidth - 50, r.left + r.width / 2 - 18),
                ),
                top: r.top > 60 ? r.top - 44 : r.bottom + 8,
              }
            : null,
        );
      } catch {
        setRect(null);
      }
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    // The code pane stops propagation. Capture the gesture before it reaches
    // the textarea and measure its final range on the frame after release.
    const isSource = (target: EventTarget | null) =>
      target instanceof HTMLTextAreaElement && target.matches(".sk-code-editor") && host.current?.contains(target);
    const gestures = new AbortController();
    const capture = { capture: true, signal: gestures.signal };
    document.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !isSource(event.target)) return;
      selectionKeys.clear();
      sourcePointer = event.pointerId;
      picked.current = null;
      setRect(null);
    }, capture);
    const release = (event: PointerEvent) => {
      if (event.pointerId !== sourcePointer) return;
      sourcePointer = null;
      schedule();
    };
    document.addEventListener("pointerup", release, capture);
    document.addEventListener("pointercancel", release, capture);
    document.addEventListener("keydown", (event) => {
      if (!isSource(event.target) || event.isComposing) return;
      const key = event.key.toLowerCase();
      const extend = event.shiftKey && /^(arrow(left|right|up|down)|home|end|pageup|pagedown)$/.test(key);
      if (!extend && !((event.ctrlKey || event.metaKey) && key === "a")) return;
      selectionKeys.add(key);
      setRect(null);
    }, capture);
    document.addEventListener("keyup", (event) => {
      if (!selectionKeys.size) return;
      if (["Shift", "Control", "Meta"].includes(event.key)) selectionKeys.clear();
      else selectionKeys.delete(event.key.toLowerCase());
      if (!selectionKeys.size) schedule();
    }, capture);
    const reset = () => {
      sourcePointer = null;
      selectionKeys.clear();
      setRect(current => current?.code ? null : current);
    };
    window.addEventListener("blur", reset, { signal: gestures.signal });
    document.addEventListener("focusout", (event) => {
      if (isSource(event.target) && !isSource(event.relatedTarget)) reset();
    }, capture);
    const dock = compact && document.querySelector(".phone-toolbar");
    const resize = new ResizeObserver(schedule);
    if (dock) resize.observe(dock);
    const o = new MutationObserver(schedule);
    if (host.current)
      o.observe(host.current, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class"],
      });
    const chooseMedia = (event: Event) => {
      const el = (event.target as HTMLElement | null)?.closest?.<HTMLElement>(
        mediaSelector,
      );
      const h = host.current;
      if (!el || !h?.contains(el)) return;
      picked.current = el;
      // The image click focuses the editor after selecting the void, which
      // drops the selection. Put it back once that focus settles.
      requestAnimationFrame(() => {
        if (picked.current === el && host.current?.contains(el)) selectMedia(el);
      });
      schedule();
    };
    const clearMedia = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(mediaSelector) ||
        target?.closest(".selection-comment-floating") ||
        (picked.current?.matches(".sk-mermaid-figure") && target?.closest(".document-image-preview"))
      )
        return;
      if (!picked.current) return;
      picked.current = null;
      schedule();
    };
    document.addEventListener("selectionchange", schedule);
    document.addEventListener("select", schedule, true);
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
    document.addEventListener("scroll", schedule, true);
    document.addEventListener("pointerdown", clearMedia);
    host.current?.addEventListener("pointerup", chooseMedia);
    window.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("resize", schedule, capture);
    window.visualViewport?.addEventListener("scroll", schedule, capture);
    schedule();
    return () => {
      gestures.abort();
      resize.disconnect();
      o.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", schedule);
      document.removeEventListener("select", schedule, true);
      document.removeEventListener("focusin", schedule);
      document.removeEventListener("focusout", schedule);
      document.removeEventListener("scroll", schedule, true);
      document.removeEventListener("pointerdown", clearMedia);
      host.current?.removeEventListener("pointerup", chooseMedia);
      window.removeEventListener("resize", schedule);
    };
  }, [host, handle, editable, compact]);
  const button = (
    <button
      type="button"
      className="doca-comment-trigger"
      title={canComment ? t("comment.selection") : t("comment.needPermission")}
      aria-label={t("comment.selection")}
      disabled={!canComment}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => create(rect?.code)}
    >
      <MessageSquare size={16} />
      {compact && <span>{t("editor.comment")}</span>}
    </button>
  );
  const mediaSelected = Boolean(
    host.current?.querySelector(selectedMediaSelector) ||
      (picked.current && host.current?.contains(picked.current)),
  );
  const compactText = compact && !mediaSelected && !rect?.code;
  const floating = rect ? (
    <div
      className={`selection-comment-floating${compact ? " compact-selection" : ""}${rect.code ? " code-comment-floating" : ""}`}
      style={{ left: compact && !compactText ? "50%" : rect.left, top: rect.top }}
      onPointerDown={compact ? event => event.preventDefault() : undefined}
      onMouseDown={() => {
        if (!rect.code && picked.current) selectMedia(picked.current);
      }}
    >
      {button}
      {!rect.code && !suppressAI && (onAsk
        ? compactText && <button type="button" onClick={onAsk} className="phone-ask"><Sparkles size={16} /><span>{t("phone.askAI")}</span></button>
        : <AIReferenceButton />)}
      {compactText && <button type="button" aria-label={t("common.copy")} onClick={async () => {
        const text = window.getSelection()?.toString();
        try {
          if (!text) throw new Error();
          await navigator.clipboard.writeText(text);
          setCopyMessage(t("sharingUi.copied"));
        } catch {
          setCopyMessage(t("mcp.copyFailed"));
        }
      }}><Copy size={16} /><span>{t("common.copy")}</span></button>}
      {copyMessage && <span role="status">{copyMessage}</span>}
    </div>
  ) : null;
  return compact ? (floating && createPortal(floating, document.body)) : (rect?.code || mediaSelected) && floating
    ? createPortal(floating, document.body)
    : editable && toolbar
      ? createPortal(
          <span className="comment-action-divider">
            {button}
            {!suppressAI && <AIReferenceButton />}
          </span>,
          toolbar,
        )
      : !editable && floating
        ? createPortal(floating, document.body)
        : null;
}
export function CommentHighlights({
  host,
  handle,
  runtime,
  comments,
  active,
  select,
  transientAnchor,
}: {
  host: RefObject<HTMLElement | null>;
  handle: RefObject<RichTextEditorHandle | null>;
  runtime: YjsDocument;
  comments: Comment[];
  active: string | null;
  select: (id: string | null) => void;
  transientAnchor?: unknown;
}) {
  const [rects, setRects] = useState<
    { id: string; left: number; top: number; width: number; height: number }[]
  >([]);
  const latest = useRef(select);
  latest.current = select;
  useEffect(() => {
    let frame = 0;
    let hits: { id: string; rect: DOMRect; wholeBlock?: boolean }[] = [];
    const draw = () => {
      const h = host.current;
      const slate = handle.current;
      if (!h || !slate) return;
      const e = slate.editor;
      const origin = h.getBoundingClientRect();
      hits = [];
      for (const c of [...comments, ...(transientAnchor ? [{id: "ai-reference", anchor: JSON.stringify(transientAnchor)}] : [])])
        try {
          const a = JSON.parse(c.anchor!);
          for (const p of resolveRichAnchor(runtime, a)) {
            if (p.kind === "block") {
              const rect = richBlockElement(h, p.blockId)?.getBoundingClientRect();
              if (rect && rect.width > 0) hits.push({ id: c.id, rect, wholeBlock: true });
              continue;
            }
            if (p.inputRange) {
              for (const rect of slate.getCodeRangeRects(p.blockId, ...p.inputRange)) hits.push({ id: c.id, rect });
              continue;
            }
            const anchor = slatePoint(e, p.blockId, p.start),
              focus = slatePoint(e, p.blockId, p.end);
            if (!anchor || !focus) continue;
            for (const rect of textRangeRects(e, { anchor, focus }))
              if (rect.width > 0) hits.push({ id: c.id, rect });
          }
        } catch {}
      setRects(
        hits.map(({ id, rect: r }) => ({
          id,
          left: r.left - origin.left,
          top: r.top - origin.top,
          width: r.width,
          height: r.height,
        })),
      );
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    const click = (event: PointerEvent) => {
      const code = handle.current?.getCodeSelection();
      if (event.target === document.activeElement && code && code.end > code.start) return;
      // Focusing the input can rerender the host before the next measurement frame.
      if (!hits.length && (comments.length || transientAnchor)) draw();
      const candidates = hits.filter(
        (x) =>
          event.clientX >= x.rect.left &&
          event.clientX <= x.rect.right &&
          event.clientY >= x.rect.top &&
          event.clientY <= x.rect.bottom,
      );
      const found = candidates.find((candidate) => !candidate.wholeBlock) ?? candidates[0];
      if (found?.id !== "ai-reference") latest.current(found?.id ?? null);
    };
    const selectionChanged = () => {
      if (handle.current?.getCodeSelection()) return;
      const selection = window.getSelection();
      if (
        !selection?.anchorNode ||
        !host.current?.contains(selection.anchorNode)
      )
        return;
      // Keyboard navigation away from an anchor must clear both card and text.
      try {
        const range = selection.getRangeAt(0);
        const rect = range.getBoundingClientRect();
        if (
          !hits.some(
            ({ rect: r }) =>
              rect.left >= r.left &&
              rect.left <= r.right &&
              rect.top >= r.top &&
              rect.top < r.bottom,
          )
        )
          latest.current(null);
      } catch {}
    };
    const h = host.current;
    h?.addEventListener("pointerup", click);
    document.addEventListener("selectionchange", selectionChanged);
    const o = new ResizeObserver(schedule);
    if (h) o.observe(h);
    const views = new MutationObserver(schedule);
    if (h) views.observe(h, { subtree: true, attributes: true, attributeFilter: ["data-view"] });
    runtime.doc.on("update", schedule);
    document.addEventListener("scroll", schedule, true);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      o.disconnect();
      views.disconnect();
      h?.removeEventListener("pointerup", click);
      document.removeEventListener("selectionchange", selectionChanged);
      runtime.doc.off("update", schedule);
      document.removeEventListener("scroll", schedule, true);
    };
  }, [host, handle, runtime, comments, transientAnchor]);
  return (
    <div className="comment-range-layer" aria-hidden="true">
      {rects.map((r, i) => (
        <span
          key={`${r.id}:${i}`}
          className={`comment-range-mark ${active === r.id || r.id === "ai-reference" ? "active" : ""}`}
          style={{ ...r, pointerEvents: "none" }}
        />
      ))}
    </div>
  );
}
