import {
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  CircleAlert,
  CloudCheck,
  CloudOff,
  Eye,
  History,
  LoaderCircle,
} from "lucide-react";
import type { MessageKey } from "@doca/i18n";
import { composingKey } from "@web/features/search/composition.js";
import { useI18n } from "@web/shared/i18n.js";
import { RichSnapshotContext } from "./rich-snapshot.js";

type Phase =
  | "sync"
  | "committing"
  | "failed"
  | "waiting"
  | "snapshot"
  | "saved"
  | "offline"
  | "unconfirmed";
const labels = {
  committing: "editor.sync.saving",
  failed: "editor.sync.incomplete",
  waiting: "record.snapshotWaiting",
  snapshot: "record.snapshotSaving",
  saved: "record.snapshotSaved",
  offline: "record.snapshotOffline",
  unconfirmed: "record.snapshotFailed",
} as const;

/** The editor's normal outbox owns persistence. Only the rich body also requests history. */
export function DocumentSaveShortcut({
  editable,
  blocked,
  status,
  commit,
  rich,
}: {
  editable: boolean;
  blocked: boolean;
  status: MessageKey;
  commit?: () => void | Promise<boolean>;
  rich?: {
    id: string;
    host: RefObject<HTMLElement | null>;
    composing: boolean;
    connected: boolean;
    unsaved: RefObject<boolean>;
  };
}) {
  const { t } = useI18n();
  const history = useContext(RichSnapshotContext);
  const [notice, setNotice] = useState<{ phase: Phase } | null>(null);
  const phase = notice?.phase;
  const saving =
    status === "editor.sync.saving" || status === "editor.sync.savingLocal";
  const pending =
    phase === "waiting" || phase === "snapshot" || phase === "committing";
  const busy = useRef(false);

  const save = useEffectEvent(async (event: KeyboardEvent) => {
    const target = event.target;
    const body =
      rich &&
      target instanceof Element &&
      rich.host.current?.contains(target) &&
      target.closest('.sk-editable[data-slate-editor="true"]') &&
      !target.closest(".rich-comment-composer");
    if (composingKey(event) && !(body && rich.composing)) return;
    if (
      target instanceof Element &&
      (target.closest(
        '[role="dialog"], .rich-comment-composer, .document-find-panel, .document-name-editor',
      ) ||
        (target.closest("input,textarea,select") &&
          !target.closest(
            ".uos-editor, .eppt-workspace, .doca-canvas, .markdown-sdk-container",
          )))
    )
      return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat || pending || busy.current) return;
    if (!editable || blocked) return setNotice({ phase: "sync" });
    if (body)
      return setNotice({ phase: rich.connected ? "waiting" : "offline" });
    if (!commit) return setNotice({ phase: "sync" });
    busy.current = true;
    setNotice({ phase: "committing" });
    try {
      const result = await commit();
      setNotice({ phase: result === false ? "failed" : "sync" });
    } catch {
      setNotice({ phase: "failed" });
    } finally {
      busy.current = false;
    }
  });

  useLayoutEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.ctrlKey === event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        (event.key.toLowerCase() !== "s" && event.code !== "KeyS")
      )
        return;
      void save(event);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  useEffect(() => {
    if (!rich || phase !== "waiting") return;
    if (!rich.connected || !editable || blocked) {
      setNotice({ phase: blocked || rich.connected ? "failed" : "offline" });
      return;
    }
    // Recheck the live flag too. A local update can arrive after the last render.
    if (
      rich.composing ||
      rich.unsaved.current ||
      status !== "editor.sync.cloud"
    )
      return;
    const request = history.save(rich.id);
    if (!request) return setNotice(null);
    setNotice({ phase: "snapshot" });
    void request.then(
      () => setNotice({ phase: "saved" }),
      () => setNotice({ phase: "unconfirmed" }),
    );
  }, [phase, rich, history, status, editable, blocked]);

  // An autosave can complete before the next paint. Track the last status so
  // a clean initial connection or a locale switch doesn't show a save notice.
  const previousStatus = useRef(status);
  useEffect(() => {
    const previous = previousStatus.current;
    previousStatus.current = status;
    if (pending) return;
    if (
      blocked ||
      (previous !== status && (saving || status === "editor.sync.savedLocal"))
    )
      setNotice({ phase: "sync" });
  }, [status, saving, blocked, pending]);

  const message = blocked
    ? "editor.sync.incomplete"
    : phase && phase !== "sync"
      ? labels[phase]
      : editable
        ? status
        : "doc.mode.read";
  const error = blocked || phase === "failed" || phase === "unconfirmed";
  useEffect(() => {
    if (!notice || pending || (phase === "sync" && saving && !blocked)) return;
    const timer = setTimeout(
      () => setNotice(null),
      error || phase === "offline" ? 5000 : 3000,
    );
    return () => clearTimeout(timer);
  }, [notice, pending, phase, message, saving, blocked, error]);

  if (!notice) return null;
  const Icon = error
    ? CircleAlert
    : pending || saving
      ? LoaderCircle
      : phase === "saved"
        ? History
        : message === "editor.sync.cloud"
          ? CloudCheck
          : message === "doc.mode.read"
            ? Eye
            : CloudOff;
  const text = t(message);
  return createPortal(
    <span
      className="document-save-notice"
      role={error ? "alert" : "status"}
      title={text}
    >
      <Icon size={15} aria-hidden="true" />
      <span>{text}</span>
    </span>,
    document.getElementById("document-save-status") ?? document.body,
  );
}
