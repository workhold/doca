import type { EditorPlugin, RichTextEditorHandle } from "@smartdoca/slate";
import type { UndoManager } from "yjs";
import { Braces, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { ReactEditor } from "slate-react";
import { notifyFeedback } from "@web/shared/components/feedback.js";
import { useI18n } from "@web/shared/i18n.js";
import {
  convertMarkdownPaste,
  currentMarkdownPasteRange,
  readMarkdownPaste,
  replaceMarkdownPaste,
  trackMarkdownPaste,
  type PastedMarkdown,
} from "./markdown-paste.js";

type Offer = PastedMarkdown & { id: number; converting: boolean };

export function useMarkdownPaste(
  handle: RefObject<RichTextEditorHandle | null>,
  contentHost: RefObject<HTMLDivElement | null>,
  editable: boolean,
  revision: number,
  undoManager: UndoManager,
) {
  const { t } = useI18n();
  const pasteEvents = useRef(
    new WeakMap<
      DataTransfer,
      NonNullable<ReturnType<typeof readMarkdownPaste>>
    >(),
  );
  const pending = useRef<Offer | null>(null);
  const nextId = useRef(0);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [converting, setConverting] = useState(false);

  const dispose = useCallback(() => {
    pending.current?.range.unref();
    pending.current = null;
  }, []);
  const dismiss = useCallback(() => {
    if (!pending.current) return;
    dispose();
    setOffer(null);
    setConverting(false);
  }, [dispose]);
  useEffect(() => dispose, [dispose]);
  useEffect(() => {
    const paste = pending.current;
    if (paste && (!editable || !currentMarkdownPasteRange(paste))) dismiss();
  }, [dismiss, editable, revision]);

  const plugin = useMemo<EditorPlugin>(
    () => ({
      key: "markdown-paste-prompt",
      withEditor(editor) {
        const insertTextData = editor.insertTextData;
        editor.insertTextData = (data) => {
          const markdown = pasteEvents.current.get(data);
          if (!markdown) return insertTextData(data);
          pasteEvents.current.delete(data);
          return trackMarkdownPaste(
            editor,
            markdown,
            () => insertTextData(data),
            (paste) => {
              dispose();
              const next = {
                ...paste,
                id: ++nextId.current,
                converting: false,
              };
              pending.current = next;
              setOffer(next);
              setConverting(false);
            },
          );
        };
        return editor;
      },
    }),
    [dispose],
  );

  const capture = useCallback(
    (event: ClipboardEvent | InputEvent) => {
      dismiss();
      const target = event.target;
      if (
        !editable ||
        !(target instanceof HTMLElement) ||
        target.closest("input, textarea, select")
      )
        return;
      const surface = target.closest('[data-slate-editor="true"]');
      const anchor = target.ownerDocument.getSelection()?.anchorNode;
      // A cell click can move DOM focus before Slate reconciles its selection.
      if (
        !surface ||
        !anchor ||
        !surface.contains(anchor) ||
        anchor.parentElement?.closest("td, th")
      )
        return;
      const data =
        "clipboardData" in event ? event.clipboardData : event.dataTransfer;
      if (!data) return;
      const markdown = readMarkdownPaste(data);
      if (markdown) pasteEvents.current.set(data, markdown);
    },
    [dismiss, editable],
  );

  useEffect(() => {
    const host = contentHost.current;
    if (!editable || !host) return;
    // Native rich pastes can reach Slate through beforeinput with a separate DataTransfer.
    const beforeInput = (event: InputEvent) => {
      if (event.inputType === "insertFromPaste" && !event.defaultPrevented)
        capture(event);
    };
    host.addEventListener("beforeinput", beforeInput, true);
    return () => host.removeEventListener("beforeinput", beforeInput, true);
  }, [capture, contentHost, editable]);

  async function confirm() {
    const paste = pending.current;
    const editorHandle = handle.current;
    if (
      !editable ||
      !paste ||
      !editorHandle ||
      paste.converting ||
      editorHandle.editor !== paste.editor
    )
      return;
    paste.converting = true;
    setConverting(true);
    try {
      if (!currentMarkdownPasteRange(paste)) return;
      const value = await convertMarkdownPaste(paste.markdown);
      if (
        pending.current !== paste ||
        handle.current !== editorHandle ||
        ReactEditor.isReadOnly(paste.editor)
      )
        return;
      const range = currentMarkdownPasteRange(paste);
      if (!range || !value.length) return;
      replaceMarkdownPaste(paste.editor, range, value, undoManager);
      editorHandle.commands.focus();
    } catch {
      if (pending.current === paste)
        notifyFeedback(t("editor.markdownPaste.failed"), "warning");
    } finally {
      if (pending.current === paste) dismiss();
    }
  }

  return {
    plugin,
    capture,
    dismiss,
    notice: editable && offer && (
      <MarkdownPasteNotice
        key={offer.id}
        confirm={confirm}
        dismiss={dismiss}
        converting={converting}
      />
    ),
  };
}

function MarkdownPasteNotice({
  confirm,
  dismiss,
  converting,
}: {
  confirm: () => Promise<void>;
  dismiss: () => void;
  converting: boolean;
}) {
  const { t } = useI18n();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const remaining = useRef(8_000);
  useEffect(() => {
    if (hovered || focused || converting) return;
    const start = performance.now();
    const timer = setTimeout(dismiss, remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(
        0,
        remaining.current - (performance.now() - start),
      );
    };
  }, [converting, dismiss, focused, hovered]);

  return (
    <div className="markdown-paste-position">
      <div
        className="markdown-paste-notice"
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setFocused(false);
        }}
      >
        <Braces size={16} aria-hidden="true" />
        <span role="status">{t("editor.markdownPaste.detected")}</span>
        <button
          type="button"
          className="primary markdown-paste-convert"
          disabled={converting}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void confirm()}
        >
          {t("editor.markdownPaste.convert")}
        </button>
        <button
          type="button"
          className="markdown-paste-dismiss"
          aria-label={t("fileManager.closeNotice")}
          onMouseDown={(event) => event.preventDefault()}
          onClick={dismiss}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
