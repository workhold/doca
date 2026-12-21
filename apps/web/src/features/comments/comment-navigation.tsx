import { useState } from "react";
import { ArrowUpToLine, Check, ChevronUp, ChevronDown } from "lucide-react";
import { api, type Comment, type User } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";

type Navigation = {
  roots: Comment[];
  index: number;
  select(comment: Comment): void;
};

export function CommentNavigation({
  roots,
  index,
  select,
  showFirst = true,
}: Navigation & { showFirst?: boolean }) {
  const { t } = useI18n();
  return (
    <nav className="comment-navigation" aria-label={t("comment.nav")}>
      {showFirst && (
        <button
          type="button"
          className="icon"
          title={t("comment.first")}
          aria-label={t("comment.first")}
          disabled={!roots.length}
          onClick={() => select(roots[0]!)}
        >
          <ArrowUpToLine size={16} />
        </button>
      )}
      <button
        type="button"
        className="icon"
        title={t("comment.previous")}
        aria-label={t("comment.previous")}
        disabled={index <= 0}
        onClick={() => select(roots[index - 1]!)}
      >
        <ChevronUp size={16} />
      </button>
      <button
        type="button"
        className="icon"
        title={t("comment.next")}
        aria-label={t("comment.next")}
        disabled={index >= roots.length - 1}
        onClick={() => select(roots[index + 1]!)}
      >
        <ChevronDown size={16} />
      </button>
    </nav>
  );
}

export function CommentThreadHeading({
  roots,
  index,
  select,
  quote,
  resourceId,
  user,
  rank,
  changed,
  onError,
}: Navigation & {
  quote: string;
  resourceId: string;
  user: User | null;
  rank: number;
  changed(): void;
  onError(message: string): void;
}) {
  const { t } = useI18n();
  const [pending, setPending] = useState(false);
  const root = roots[index]!;
  const canResolve =
    user && rank >= 2 && (root.author_id === user.id || rank >= 4);
  async function resolve() {
    if (pending) return;
    setPending(true);
    try {
      await api(`/resources/${resourceId}/comments/${root.id}`, "PATCH", {
        version: root.version,
        resolved: true,
      });
      await changed();
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="comment-thread-heading">
      <button
        type="button"
        className="comment-quote"
        title={quote}
        onClick={() => select(root)}
      >
        {quote}
      </button>
      <CommentNavigation
        roots={roots}
        index={index}
        select={select}
        showFirst={false}
      />
      {canResolve && (
        <button
          type="button"
          className="icon comment-resolve"
          title={t("comment.resolve")}
          aria-label={t("comment.resolve")}
          disabled={pending}
          onClick={resolve}
        >
          <Check size={16} />
        </button>
      )}
    </div>
  );
}
