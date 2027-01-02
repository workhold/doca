import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Copy, Quote } from "lucide-react";
import { useAI } from "./ai-context.js";
import "./ai-message-selection.css";

export type AIMessageSelectionLabels = {
  quote: string;
  copy: string;
};

export type AIMessageSelectionProps = {
  children: ReactNode;
  className?: string;
  labels?: Partial<AIMessageSelectionLabels>;
  onQuote?: (text: string) => void;
  onCopy?: (text: string) => void | Promise<void>;
  maxLength?: number;
};

type SelectionState = {
  text: string;
  top: number;
  left: number;
  placement: "above" | "below";
};

const defaultLabels: AIMessageSelectionLabels = {
  quote: "引用追问",
  copy: "复制",
};

function selectionWithin(root: HTMLElement, selection: Selection | null) {
  return !!(
    selection &&
    !selection.isCollapsed &&
    selection.rangeCount &&
    selection.anchorNode &&
    selection.focusNode &&
    root.contains(selection.anchorNode) &&
    root.contains(selection.focusNode)
  );
}

function selectionRect(selection: Selection) {
  const range = selection.getRangeAt(0);
  const rect = range.getBoundingClientRect();
  if (rect.width || rect.height) return { range, rect };
  const first = range.getClientRects()[0];
  return { range, rect: first ?? rect };
}

/**
 * Adds a small action bar for text selected inside an assistant message.
 *
 * This component only reads the browser selection inside its own wrapper. It
 * does not inspect an editor or manufacture document anchors. The host may
 * provide `onQuote` to attach a structured reference. Without that callback,
 * the shared AI context receives a composer draft containing the quote.
 */
export function AIMessageSelection({
  children,
  className,
  labels: suppliedLabels,
  onQuote,
  onCopy,
  maxLength = 4000,
}: AIMessageSelectionProps) {
  const ai = useAI();
  const rootRef = useRef<HTMLDivElement>(null);
  const rangeRef = useRef<Range | null>(null);
  const [selection, setSelection] = useState<SelectionState | null>(null);
  const labels = { ...defaultLabels, ...suppliedLabels };

  const clear = useCallback(() => {
    rangeRef.current = null;
    setSelection(null);
  }, []);

  const update = useCallback(() => {
    const root = rootRef.current;
    const current = window.getSelection();
    if (!root || !selectionWithin(root, current)) {
      clear();
      return;
    }
    const text = current!.toString().trim();
    if (!text) {
      clear();
      return;
    }
    const { range, rect } = selectionRect(current!);
    rangeRef.current = range.cloneRange();
    const roomAbove = rect.top >= 52;
    setSelection({
      text: text.slice(0, maxLength),
      left: Math.max(
        12,
        Math.min(window.innerWidth - 12, rect.left + rect.width / 2),
      ),
      top: roomAbove
        ? Math.max(8, rect.top - 8)
        : Math.min(window.innerHeight - 8, rect.bottom + 8),
      placement: roomAbove ? "above" : "below",
    });
  }, [clear, maxLength]);

  useEffect(() => {
    const onSelectionChange = () => update();
    const onViewportChange = () => {
      const range = rangeRef.current;
      if (!range) return;
      const rect = range.getBoundingClientRect();
      if (!rect.width && !rect.height) return;
      const roomAbove = rect.top >= 52;
      setSelection((current) =>
        current
          ? {
              ...current,
              left: Math.max(
                12,
                Math.min(window.innerWidth - 12, rect.left + rect.width / 2),
              ),
              top: roomAbove
                ? Math.max(8, rect.top - 8)
                : Math.min(window.innerHeight - 8, rect.bottom + 8),
              placement: roomAbove ? "above" : "below",
            }
          : current,
      );
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") clear();
    };
    document.addEventListener("selectionchange", onSelectionChange);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [update]);

  const copy = async () => {
    const text = selection?.text;
    if (!text) return;
    if (onCopy) await onCopy(text);
    else if (navigator.clipboard?.writeText)
      await navigator.clipboard.writeText(text);
    clear();
  };

  const quote = () => {
    const text = selection?.text;
    if (!text) return;
    if (onQuote) onQuote(text);
    else if (ai) {
      ai.setComposerDraft(`“${text}”\n\n`);
      ai.setOpen(true);
    }
    clear();
  };

  const preventSelectionLoss = (event: ReactMouseEvent) => {
    event.preventDefault();
  };

  return (
    <div
      ref={rootRef}
      className={
        className ? `ai-message-selection ${className}` : "ai-message-selection"
      }
    >
      {children}
      {selection &&
        createPortal(
          <div
            className="ai-message-selection-popover"
            data-placement={selection.placement}
            role="toolbar"
            aria-label={labels.quote}
            style={
              {
                left: selection.left,
                top: selection.top,
              } as CSSProperties
            }
            onMouseDown={preventSelectionLoss}
          >
            {!!(onQuote || ai) && (
              <button
                type="button"
                data-ai-message-selection-action="quote"
                onMouseDown={preventSelectionLoss}
                onClick={() => void quote()}
              >
                <Quote size={14} aria-hidden="true" />
                {labels.quote}
              </button>
            )}
            <button
              type="button"
              data-ai-message-selection-action="copy"
              onMouseDown={preventSelectionLoss}
              onClick={() => void copy()}
            >
              <Copy size={14} aria-hidden="true" />
              {labels.copy}
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}
