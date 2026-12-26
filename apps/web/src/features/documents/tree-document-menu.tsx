import type { LibraryTreeNode } from "@core/shared/library-directory.js";
import { PluginSlot } from "@web/plugins/extensions.js";
import { useAI } from "@web/features/ai/ai-context.js";
import { createPortal } from "react-dom";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Sparkles, Copy, Pin, Star, Trash2 } from "lucide-react";
import { api, type Detail, type Resource } from "@web/shared/api.js";
import { publishReaction } from "@web/features/documents/document-reactions.js";
import { MoveDocumentAction } from "./move-document-action.js";
import { CopyDocumentLink } from "@web/features/documents/copy-document-link.js";
import { Feedback } from "@web/shared/components/feedback.js";
import { useI18n } from "@web/shared/i18n.js";
import "@web/features/documents/tree-document-menu.css";

export function TreeDocumentMenu({
  resource: node,
  trigger,
  close,
  changed,
  remove,
  move,
}: {
  resource: LibraryTreeNode;
  trigger: HTMLElement;
  close(): void;
  changed(): void;
  remove(): void;
  move(resource: Resource): void;
}) {
  const { t } = useI18n();
  const ai = useAI();
  const panel = useRef<HTMLDivElement>(null);
  const [resource, setResource] = useState<Resource | null>(null);
  const [favorite, setFavorite] = useState<boolean | null>(null);
  const [pinned, setPinned] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const menu = panel.current;
    if (!menu) return;
    const rect = trigger.getBoundingClientRect();
    const maxLeft = window.innerWidth - menu.offsetWidth - 8;
    const maxTop = window.innerHeight - menu.offsetHeight - 8;
    menu.style.left = `${Math.max(8, Math.min(rect.left, maxLeft))}px`;
    menu.style.top = `${Math.max(8, Math.min(rect.bottom + 4, maxTop))}px`;
  });
  useEffect(() => {
    const controller = new AbortController();
    void api<Detail>(
      `/resources/${node.id}`,
      "GET",
      undefined,
      controller.signal,
    )
      .then((d) => {
        if (controller.signal.aborted) return;
        setResource(d.resource);
        setFavorite(d.favorite);
        setPinned(d.pinned);
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      });
    panel.current
      ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
      ?.focus();
    const outside = (e: Event) => {
      if (
        !panel.current?.contains(e.target as Node) &&
        !trigger.contains(e.target as Node)
      )
        close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    const scroll = (e: Event) => {
      if (!panel.current?.contains(e.target as Node)) close();
    };
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", scroll, true);
    return () => {
      controller.abort();
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", scroll, true);
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  async function act(action: "copy" | "favorite" | "pin") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (action === "copy") {
        const result = await api<{ id: string }>(
          `/resources/${node.id}/copy`,
          "POST",
          {
            parentId: node.parent_id,
            libraryId: node.library_id,
            includeChildren: true,
          },
        );
        changed();
        location.hash = "/r/" + result.id;
      } else if (resource) {
        const enabled = action === "pin" ? !pinned : !favorite;
        const patch = action === "pin" ? { pinned: enabled } : { favorite: enabled };
        publishReaction({ id: resource.id, ...patch, resource: { ...resource, ...patch } });
        try {
          await api(`/resources/${node.id}/reaction`, "PUT", {
            kind: action,
            enabled,
          });
        } catch (e) {
          const revert = action === "pin" ? { pinned: !!pinned } : { favorite: !!favorite };
          publishReaction({ id: resource.id, ...revert, resource: { ...resource, ...revert } });
          throw e;
        }
        changed();
      }
      close();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return createPortal(
    <div
      ref={panel}
      className="tree-document-menu"
      role="menu"
      aria-label={t("doc.menu", { title: node.title })}
      onKeyDown={(e) => {
        const buttons = Array.from(
          panel.current?.querySelectorAll<HTMLButtonElement>(
            "button:not(:disabled)",
          ) ?? [],
        );
        const index = buttons.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        if (
          ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) &&
          buttons.length
        ) {
          e.preventDefault();
          const next =
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? buttons.length - 1
                : (index + (e.key === "ArrowUp" ? -1 : 1) + buttons.length) %
                  buttons.length;
          buttons[next]?.focus();
        }
      }}
    >
      {resource && <PluginSlot slot="library.nodeMenu" scope="library" resource={resource} />}
      {ai?.userId && !ai.hideDocumentActions && resource && resource.kind === "document" && (
        <button
          role="menuitem"
          disabled={favorite === null }
          onClick={() => {
            ai.addDocument(resource);
            close();
          }}
        >
          <Sparkles size={16} />
          {t("doc.cite")}
        </button>
      )}
      {resource?.kind === "document" && (
        <MoveDocumentAction
          role="menuitem"
          resource={resource}
          move={(source) => {
            close();
            move(source);
          }}
        />
      )}
      <CopyDocumentLink role="menuitem" documentId={node.id} closeMenu={close} />
      <button
        role="menuitem"
        disabled={busy }
        onClick={() => void act("copy")}
        title={t("doc.copyHint")}
      >
        <Copy size={16} />
        {t("doc.copy")}
      </button>
      {node.kind === "document" && (
        <button
          role="menuitem"
          disabled={busy || pinned === null}
          title={pinned ? t("nav.unpin") : t("nav.pinnedDocs")}
          onClick={() => void act("pin")}
        >
          <Pin size={16} fill={pinned ? "currentColor" : "none"} />
          {pinned ? t("nav.unpin") : t("nav.pinnedDocs")}
        </button>
      )}
      <button
        role="menuitem"
        disabled={busy || favorite === null}
        title={favorite ? t("doc.unfavorite") : t("doc.favorite")}
        onClick={() => void act("favorite")}
      >
        <Star size={16} fill={favorite ? "currentColor" : "none"} />
        {favorite ? t("doc.unfavorite") : t("doc.favorite")}
      </button>
      <button
        role="menuitem"
        className="danger"
        disabled={busy || !(node.can_remove ?? node.role === "owner")}
        onClick={() => {
          close();
          remove();
        }}
      >
        <Trash2 size={16} />
        {t("doc.deleteDocument")}
      </button>
      {error && <Feedback message={error} tone="error" />}
    </div>,
    document.body,
  );
}
