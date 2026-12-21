import { createContext, useContext, useRef, useState } from "react";
import { Popover } from "antd";
import { ChevronDown, ThumbsUp } from "lucide-react";
import {
  commentEmoji,
  type CommentReaction,
} from "@core/modules/interactions/comment-emoji.js";
import { useI18n } from "@web/shared/i18n.js";

const quickEmoji = commentEmoji.slice(0, 6);
const moreEmoji = commentEmoji.slice(quickEmoji.length);

export const CommentReactionContext = createContext<
  ((commentId: string, emoji: string, enabled: boolean) => Promise<void>) | null
>(null);

export function useCommentReactions(
  id: string,
  reactions: CommentReaction[],
  editable: boolean,
) {
  const { t, locale } = useI18n();
  const update = useContext(CommentReactionContext);
  const grid = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const canReact = editable && !!update;

  async function toggle(emoji: string) {
    if (!canReact || pending) return;
    setOpen(false);
    setPending(true);
    setFailed(false);
    try {
      await update(
        id,
        emoji,
        !reactions.some((r) => r.emoji === emoji && r.mine),
      );
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  const emojiButton = (emoji: string) => (
    <button
      type="button"
      key={emoji}
      aria-label={emoji}
      aria-pressed={reactions.some((r) => r.emoji === emoji && r.mine)}
      onClick={() => void toggle(emoji)}
    >
      {emoji}
    </button>
  );

  const picker = canReact && (
    <Popover
      trigger="click"
      placement="top"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setExpanded(false);
      }}
      classNames={{ root: "comment-popover" }}
      styles={{ container: { padding: 0 } }}
      afterOpenChange={(visible) => {
        if (visible)
          grid.current?.querySelector("button")?.focus({ preventScroll: true });
      }}
      content={
        <div
          ref={grid}
          className="comment-emoji-grid"
          role="group"
          aria-label={t("comment.react")}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") {
              setOpen(false);
              trigger.current?.focus({ preventScroll: true });
            }
          }}
        >
          {expanded && (
            <div className="comment-emoji-more">
              {moreEmoji.map(emojiButton)}
            </div>
          )}
          <div className="comment-emoji-quick">
            {quickEmoji.map(emojiButton)}
            {!expanded && (
              <button
                type="button"
                aria-label={t("comment.moreEmoji")}
                onClick={() => {
                  setExpanded(true);
                  requestAnimationFrame(() =>
                    grid.current
                      ?.querySelector("button")
                      ?.focus({ preventScroll: true }),
                  );
                }}
              >
                <ChevronDown size={14} />
              </button>
            )}
          </div>
        </div>
      }
    >
      <button
        type="button"
        ref={trigger}
        title={t("comment.react")}
        aria-label={t("comment.react")}
        aria-expanded={open}
        disabled={pending}
      >
        <ThumbsUp size={15} />
      </button>
    </Popover>
  );
  const summary = (
    <>
      {reactions.length > 0 && (
        <div className="comment-reactions" aria-busy={pending}>
          {reactions.map(({ emoji, count, names, mine }) => {
            const label = t("comment.reactionCount", { emoji, count });
            const people = names.join(
              locale.startsWith("zh") || locale === "ja" ? "、" : ", ",
            );
            const description = [people, label].filter(Boolean).join(" · ");
            return (
              <button
                key={emoji}
                type="button"
                aria-pressed={mine}
                aria-label={description}
                title={description}
                disabled={!canReact || pending}
                onClick={() => void toggle(emoji)}
              >
                <span className="reaction-emoji">{emoji}</span>
                <span className="reaction-names">{people || count}</span>
                {people && count > names.length && (
                  <span className="reaction-more">+{count - names.length}</span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {failed && (
        <p role="alert" className="error">
          {t("comment.reactionFailed")}
        </p>
      )}
    </>
  );
  return { picker, summary };
}
