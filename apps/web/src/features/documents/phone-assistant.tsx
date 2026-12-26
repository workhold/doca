import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Copy, Sparkles, X } from "lucide-react";
import { locales, localeNames, type Locale, type MessageKey } from "@doca/i18n";
import type { EditorFindMatch } from "@smartdoca/slate";
import type { RichAnchor } from "@core/modules/documents/codecs/rich-anchor.js";
import { api } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";

const rewrites = [
  "shorten",
  "polish",
  "correct",
  "expand",
  "translate",
] as const;
const reading = ["summary", "todos"] as const;
type Action =
  (typeof rewrites)[number] | (typeof reading)[number] | "custom" | "ask";
type Suggestion = { text: string; canReplace: boolean };
export type WritingTarget = {
  anchor?: RichAnchor;
  match?: EditorFindMatch;
  revision: number;
  invalid?: boolean;
};

// Keep the composer and confirmation visible when the OS moves the keyboard.
export function useSheetViewport(open: boolean) {
  const [style, setStyle] = useState<React.CSSProperties>();
  useEffect(() => {
    const view = window.visualViewport;
    if (!open || !view) return;
    const measure = () =>
      setStyle({
        bottom: Math.max(0, innerHeight - view.height - view.offsetTop),
        maxHeight: Math.floor(view.height * (view.height < 470 ? 0.79 : 0.6)),
        left: view.offsetLeft,
        width: view.width,
      });
    measure();
    view.addEventListener("resize", measure);
    view.addEventListener("scroll", measure);
    return () => {
      view.removeEventListener("resize", measure);
      view.removeEventListener("scroll", measure);
    };
  }, [open]);
  return open ? style : undefined;
}

export function PhoneAssistant({
  id,
  title,
  target,
  stale,
  synced,
  editable,
  close,
  replace,
}: {
  id: string;
  title: string;
  target: WritingTarget;
  stale: boolean;
  synced: boolean;
  editable: boolean;
  close: () => void;
  replace: (text: string) => boolean;
}) {
  const { t, locale } = useI18n();
  const [instruction, setInstruction] = useState("");
  const [answer, setAnswer] = useState<Suggestion>();
  const [action, setAction] = useState<Action>();
  const [translate, setTranslate] = useState(false);
  const [language, setLanguage] = useState<Locale>(
    locale === "en" ? "zh" : "en",
  );
  const [error, setError] = useState<MessageKey>();
  const [notice, setNotice] = useState<MessageKey>();
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const style = useSheetViewport(true);
  const { anchor } = target;
  const changed = stale || target.invalid || error === "phone.changed";
  const disabled = busy || !synced || changed;
  useEffect(() => () => request.current?.abort(), []);
  function discardAnswer() {
    setAnswer(undefined);
    setAction(undefined);
    setNotice(undefined);
  }
  async function run(next: Action) {
    if (disabled || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setAction(next);
    setNotice(undefined);
    setError(undefined);
    setAnswer(undefined);
    try {
      const value = await api<Suggestion>(
        "/ai/document-suggestion",
        "POST",
        {
          resourceId: id,
          anchor,
          action: next,
          locale,
          instruction:
            next === "translate"
              ? localeNames[language]
              : next === "custom" || next === "ask"
                ? instruction.trim()
                : undefined,
        },
        controller.signal,
      );
      if (!controller.signal.aborted) setAnswer(value);
    } catch (e) {
      if (controller.signal.aborted) return;
      const status = (e as { status?: number }).status;
      setError(
        status === 409
          ? "phone.changed"
          : status === 413
            ? "phone.tooLong"
            : "phone.failed",
      );
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return createPortal(
    <section
      role="dialog"
      aria-label={t("nav.assistant")}
      className="phone-assistant"
      style={style}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing) close();
      }}
    >
      <header>
        <Sparkles size={18} />
        {t("nav.assistant")}
        <button type="button" aria-label={t("dialog.close")} onClick={close}>
          <X size={20} />
        </button>
      </header>
      <blockquote>{anchor?.quote ?? title}</blockquote>
      <div className="phone-ai-choices">
        {(anchor ? rewrites : reading).map((item) => (
          <button
            type="button"
            key={item}
            disabled={disabled}
            aria-pressed={
              item === "translate" ? translate : !translate && action === item
            }
            onClick={() => {
              discardAnswer();
              setTranslate(item === "translate" && !translate);
              if (item !== "translate") void run(item);
            }}
          >
            {t(`phone.${item}`)}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!translate && !instruction.trim()) return;
          void run(translate ? "translate" : anchor ? "custom" : "ask");
        }}
      >
        {translate ? (
          <select
            disabled={busy}
            aria-label={t("phone.translate")}
            value={language}
            onChange={(e) => {
              discardAnswer();
              setLanguage(e.target.value as Locale);
            }}
          >
            {locales.map((key) => (
              <option key={key} value={key}>
                {localeNames[key]}
              </option>
            ))}
          </select>
        ) : (
          <input
            disabled={busy}
            maxLength={2000}
            value={instruction}
            onChange={(e) => {
              discardAnswer();
              setInstruction(e.target.value);
            }}
            placeholder={t(anchor ? "phone.instruction" : "phone.question")}
            aria-label={t(anchor ? "phone.instruction" : "phone.question")}
          />
        )}
        <button
          type="submit"
          disabled={disabled || (!translate && !instruction.trim())}
          aria-label={t("common.send")}
        >
          <ArrowUp size={20} />
        </button>
      </form>
      {busy && <p role="status">{t("chat.sending")}</p>}
      {answer && <div className="phone-ai-answer">{answer.text}</div>}
      {(changed || error || !synced) && (
        <p role="alert">
          {t(
            changed ? "phone.changed" : (error ?? "editor.sync.synchronizing"),
          )}
        </p>
      )}
      {answer &&
        anchor &&
        !changed &&
        (!editable || !answer.canReplace || !target.match) && (
          <p>{t("phone.copyOnly")}</p>
        )}
      {notice && <p role="status">{t(notice)}</p>}
      {answer && (
        <div className="phone-ai-confirm">
          <button type="button" onClick={close}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(answer.text);
                setNotice("sharingUi.copied");
              } catch {
                setNotice("mcp.copyFailed");
              }
            }}
          >
            <Copy size={16} />
            {t("common.copy")}
          </button>
          {answer.canReplace && target.match && editable && (
            <button
              type="button"
              className="primary"
              disabled={disabled || answer.text === anchor?.quote}
              onClick={() => {
                if (replace(answer.text)) close();
                else setError("phone.changed");
              }}
            >
              {t("phone.replace")}
            </button>
          )}
        </div>
      )}
    </section>,
    document.body,
  );
}
