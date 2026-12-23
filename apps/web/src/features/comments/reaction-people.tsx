import { useEffect, useRef, useState } from "react";
import { Popover } from "antd";
import type { CommentReaction } from "@core/modules/interactions/comment-emoji.js";
import { api } from "@web/shared/api.js";
import { UserBadge } from "@web/shared/components/user-badge.js";
import { useI18n } from "@web/shared/i18n.js";

type Participant = { name: string; userId: string | null };
type Page = { items: Participant[]; nextCursor: string | null };
type Profile = { id: string; name: string; rect: DOMRect };

function ReactionPeople({
  path,
  label,
  showProfile,
}: {
  path: string;
  label: string;
  showProfile(profile: Profile | null): void;
}) {
  const { t } = useI18n();
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [cursor, setCursor] = useState("");
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const profileScrollTop = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    const url = cursor ? path + "&cursor=" + encodeURIComponent(cursor) : path;
    void api<Page>(url, "GET", undefined, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        if (
          !Array.isArray(page.items) ||
          !page.items.every(
            (item) =>
              typeof item?.name === "string" &&
              (item.userId === null || typeof item.userId === "string"),
          )
        ) {
          setFailed(true);
          return;
        }
        setParticipants((previous) =>
          cursor ? [...previous, ...page.items] : page.items,
        );
        setNext(page.nextCursor);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(error.status)) {
          setParticipants([]);
          showProfile(null);
        }
        setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, cursor, attempt, showProfile]);

  return (
    <div
      className="reaction-people"
      onClick={(event) => event.stopPropagation()}
    >
      <strong>{label}</strong>
      <ul
        ref={listRef}
        aria-label={label}
        aria-busy={loading}
        onScroll={({ currentTarget: list }) => {
          // A focus scroll can fire after Enter has already opened the card.
          if (list.scrollTop !== profileScrollTop.current) showProfile(null);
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
        {participants.map(({ name, userId }, i) => (
          <li key={userId ?? i}>
            {userId ? (
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={(event) => {
                  profileScrollTop.current = listRef.current!.scrollTop;
                  showProfile({
                    id: userId,
                    name,
                    rect: event.currentTarget.getBoundingClientRect(),
                  });
                }}
              >
                {name}
              </button>
            ) : (
              <span>{name}</span>
            )}
          </li>
        ))}
      </ul>
      {loading && <div role="status">{t("common.loading")}</div>}
      {failed && (
        <>
          <div role="status">{t("common.failed")}</div>
          <button
            type="button"
            onClick={() => {
              if (!participants.length) setCursor("");
              setAttempt((n) => n + 1);
            }}
          >
            {t("shell.retry")}
          </button>
        </>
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
  const path = `${messagePath}/reaction-participants?emoji=${encodeURIComponent(emoji)}`;
  const [active, setActive] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const open = active || !!profile;
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);

  return (
    <Popover
      trigger="hover"
      placement="topLeft"
      mouseEnterDelay={0.3}
      mouseLeaveDelay={0.2}
      open={open}
      onOpenChange={(next) => {
        // The popup can move away from the pointer when a retry fills the list.
        if (
          !next &&
          (trigger.current?.matches(":focus-visible") ||
            popup.current?.querySelector(":focus-visible"))
        )
          return;
        setActive(next);
      }}
      classNames={{ root: "comment-popover" }}
      styles={{ container: { padding: 0 } }}
      content={
        <div
          ref={popup}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget))
              setActive(false);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            if (profile) setProfile(null);
            else {
              trigger.current?.focus({ preventScroll: true });
              setActive(false);
            }
          }}
        >
          {open && (
            <ReactionPeople
              key={path + count}
              path={path}
              label={label}
              showProfile={setProfile}
            />
          )}
          {profile && (
            <UserBadge
              key={profile.id}
              id={profile.id}
              name={profile.name}
              initialOpen
              hideTrigger
              anchorRect={profile.rect}
              onDismiss={() => setProfile(null)}
            />
          )}
        </div>
      }
    >
      <button
        type="button"
        ref={trigger}
        onFocus={() => setActive(true)}
        onBlur={(event) => {
          if (!popup.current?.contains(event.relatedTarget)) setActive(false);
        }}
        aria-pressed={mine}
        aria-label={[people, label].filter(Boolean).join(" · ")}
        aria-disabled={disabled}
        aria-expanded={open}
        onKeyDown={(event) => {
          if (!open) return;
          if (event.key === "Escape") {
            event.stopPropagation();
            setActive(false);
            setProfile(null);
            return;
          }
          if (event.key === "Tab" && !event.shiftKey) {
            const first = popup.current?.querySelector("button");
            if (first) {
              event.preventDefault();
              first.focus();
            }
            return;
          }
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
          setActive(false);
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
