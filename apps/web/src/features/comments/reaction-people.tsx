import { useEffect, useRef, useState } from "react";
import { Popover } from "antd";
import type { CommentReaction } from "@core/modules/interactions/comment-emoji.js";
import { api } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";

type Page = { items: string[]; nextCursor: string | null };

function ReactionPeople({ path, label }: { path: string; label: string }) {
  const { t } = useI18n();
  const [names, setNames] = useState<string[]>([]);
  const [cursor, setCursor] = useState("");
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    const url = cursor ? path + "&cursor=" + encodeURIComponent(cursor) : path;
    void api<Page>(url, "GET", undefined, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        setNames((previous) =>
          cursor ? [...previous, ...page.items] : page.items,
        );
        setNext(page.nextCursor);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(error.status)) setNames([]);
        setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, cursor, attempt]);

  return (
    <div
      className="reaction-people"
      onClick={(event) => event.stopPropagation()}
    >
      <strong>{label}</strong>
      <ul
        aria-label={label}
        aria-busy={loading}
        onScroll={({ currentTarget: list }) => {
          if (
            next &&
            !loading &&
            !failed &&
            list.scrollHeight - list.scrollTop - list.clientHeight <= 48
          ) {
            setNext(null);
            setCursor(next);
          }
        }}
      >
        {names.map((name, i) => (
          <li key={i}>{name}</li>
        ))}
      </ul>
      {loading && <div role="status">{t("common.loading")}</div>}
      {failed && (
        <button
          type="button"
          onClick={() => {
            if (!names.length) setCursor("");
            setAttempt((n) => n + 1);
          }}
        >
          {t("shell.retry")}
        </button>
      )}
    </div>
  );
}

export function ReactionGroup({
  reaction,
  messagePath,
  disabled,
  toggle,
}: {
  reaction: CommentReaction;
  messagePath: string;
  disabled: boolean;
  toggle(): void;
}) {
  const { t, locale } = useI18n();
  const { emoji, count, names, mine } = reaction;
  const label = t("comment.reactionCount", { emoji, count });
  const people = names.join(
    locale.startsWith("zh") || locale === "ja" ? "、" : ", ",
  );
  const path = `${messagePath}/reaction-people?emoji=${encodeURIComponent(emoji)}`;
  const [open, setOpen] = useState(false);
  const popup = useRef<HTMLDivElement>(null);

  return (
    <Popover
      trigger={["hover", "focus"]}
      placement="topLeft"
      mouseEnterDelay={0.3}
      mouseLeaveDelay={0.2}
      open={open}
      onOpenChange={setOpen}
      classNames={{ root: "comment-popover" }}
      styles={{ container: { padding: 0 } }}
      content={
        <div
          ref={popup}
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
          }}
        >
          {open && (
            <ReactionPeople key={path + count} path={path} label={label} />
          )}
        </div>
      }
    >
      <button
        type="button"
        aria-pressed={mine}
        aria-label={[people, label].filter(Boolean).join(" · ")}
        aria-disabled={disabled}
        aria-expanded={open}
        onKeyDown={(event) => {
          if (!open) return;
          if (event.key === "Escape") {
            event.stopPropagation();
            setOpen(false);
            return;
          }
          // Keep focus on the trigger. Moving it to the portal dismisses the popover.
          const list = popup.current?.querySelector("ul");
          if (!list) return;
          const step = {
            ArrowDown: 32,
            ArrowUp: -32,
            PageDown: list.clientHeight,
            PageUp: -list.clientHeight,
          }[event.key];
          if (step) {
            event.preventDefault();
            event.stopPropagation();
            list.scrollBy({ top: step });
          }
        }}
        onClick={() => {
          if (disabled) return;
          setOpen(false);
          toggle();
        }}
      >
        <span className="reaction-emoji">{emoji}</span>
        <span className="reaction-names">{people || count}</span>
        {people && count > names.length && (
          <span className="reaction-more">+{count - names.length}</span>
        )}
      </button>
    </Popover>
  );
}
