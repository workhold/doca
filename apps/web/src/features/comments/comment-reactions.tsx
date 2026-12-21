import { createContext, useContext, useRef, useState } from "react";
import { Popover } from "antd";
import { ChevronDown, ThumbsUp } from "lucide-react";
import {
  commentEmoji,
  type CommentReaction,
} from "@core/modules/interactions/comment-emoji.js";
import { useI18n } from "@web/shared/i18n.js";

export const CommentReactionContext = createContext<
  ((commentId: string, emoji: string, enabled: boolean) => Promise<void>) | null
>(null);

export function useCommentReactions(
  id: string,
  reactions: CommentReaction[],
  editable: boolean,
) {
  const { t } = useI18n();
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
      afterOpenChange={(visible) => {
        if (visible)
          grid.current?.querySelector("button")?.focus({ preventScroll: true });
      }}
      content={
        <div
          ref={grid}
          className={
            expanded ? "comment-emoji-grid" : "comment-emoji-grid is-quick"
          }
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
          {commentEmoji
            .slice(0, expanded ? commentEmoji.length : 6)
            .map((emoji) => (
              <button
                type="button"
                key={emoji}
                aria-label={emoji}
                aria-pressed={reactions.some(
                  (r) => r.emoji === emoji && r.mine,
                )}
                onClick={() => void toggle(emoji)}
              >
                {emoji}
              </button>
            ))}
          {!expanded && (
            <button
              type="button"
              aria-label={t("comment.moreEmoji")}
              onClick={() => {
                setExpanded(true);
                requestAnimationFrame(() =>
                  grid.current?.querySelectorAll("button")[6]?.focus(),
                );
              }}
            >
              <ChevronDown size={16} />
            </button>
          )}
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
            const people = names.join(", ");
            return (
              <button
                key={emoji}
                type="button"
                aria-pressed={mine}
                title={[people, label].filter(Boolean).join(" · ")}
                disabled={!canReact || pending}
                onClick={() => void toggle(emoji)}
              >
                <span>{emoji}</span>
                {people && <span className="reaction-names">{people}</span>}
                {(count > 1 || !people) && <span>{count}</span>}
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
