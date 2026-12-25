import { officeKey, officeShortcuts, shortcutLabel } from "./office-shortcuts.js";
import { PluginSlot } from "@web/plugins/extensions.js";
import { htmlLang, type Locale } from "@doca/i18n";
import { useI18n } from "@web/shared/i18n.js";
import type { MessageKey, MessageValues } from "@doca/i18n";
import { Feedback } from "@web/shared/components/feedback.js";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Popconfirm } from "antd";
import { createPortal } from "react-dom";
import { HistorySnapshotPreview, type HistorySnapshot } from "./history-snapshot.js";
import { HistoryComparison, type HistoryEntry } from "./history-comparison.js";
import {
  Flag,
  Sparkles,
  MoreHorizontal,
  CircleHelp,
  Maximize,
  Info,
  History,
  Trash2,
  Upload,
  FolderOpen,
  ArrowRightLeft,
} from "lucide-react";
import { documentImportExtensions, documentImportTargets } from "@web/features/documents/document-import-formats.js";
import type { ImportProgress } from "@web/features/documents/file-transfer.js";
import { api, fileUrl, roleRank, type Detail, type Resource } from "@web/shared/api.js";
import { pageWidthLabel } from "@web/features/documents/document-page-width.js";
import { Dialog } from "@web/features/documents/dialogs.js";
import { FileIcon } from "@web/features/documents/document-controls.js";
import { useRichSnapshotStatus } from "./rich-snapshot.js";
import { MoveDocumentAction } from "./move-document-action.js";
import { CopyDocumentLink } from "@web/features/documents/copy-document-link.js";
import { UserBadge } from "@web/shared/components/user-badge.js";
import { FolderFilePicker } from "@web/features/files/files.js";
export function relativeTime(
  value: string | null,
  now = Date.now(),
  t?: (key: MessageKey, values?: MessageValues) => string,
  locale: Locale = "zh",
) {
  const say = (key: MessageKey, fallback: string, values?: MessageValues) =>
    t ? t(key, values) : fallback;
  if (!value) return say("time.none", "暂无编辑记录");
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return say("time.unknown", "时间未知");
  const delta = Math.max(0, now - time);
  if (delta < 60000) return say("time.justNow", "刚刚");
  if (delta < 3600000)
    return say("time.minutes", `${Math.floor(delta / 60000)} 分钟前`, {
      count: Math.floor(delta / 60000),
    });
  if (delta < 86400000)
    return say("time.hours", `${Math.floor(delta / 3600000)} 小时前`, {
      count: Math.floor(delta / 3600000),
    });
  return new Date(time).toLocaleDateString(htmlLang(locale));
}
export function LastEdited({
  detail,
  currentUserId,
}: {
  detail: Detail;
  currentUserId?: string;
}) {
  const { t, locale } = useI18n();
  const [now, setNow] = useState(Date.now());
  const [open, setOpen] = useState(false);
  const canReadHistory =
    roleRank(detail.resource.role) >= 3 || !!detail.resource.history_readers;
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  return (
    <>
      <button
        className="last-editor"
        disabled={!canReadHistory}
        onClick={() => setOpen(true)}
        aria-label={t("doc.viewHistory")}
        title={
          detail.lastEditedAt
            ? t("time.editedBy", {
                name: detail.lastEditorName ?? t("time.unknownUser"),
                when: new Date(detail.lastEditedAt).toLocaleString(htmlLang(locale)),
              })
            : t("time.noEditor")
        }
      >
        <History size={14} aria-hidden="true" />
        <span>
          {detail.lastEditorName ? (
            <>
              {currentUserId && detail.resource.last_editor_id === currentUserId
                ? t("time.me")
                : detail.lastEditorName}{" "}
              {t("time.line", { when: relativeTime(detail.lastEditedAt, now, t, locale) })}
            </>
          ) : (
            t("time.none")
          )}
        </span>
      </button>
      {open && canReadHistory && (
        <DocumentRecords
          key={detail.resource.id}
          detail={detail}
          initial="history"
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}
export function useDismissMenus() {
  useEffect(() => {
    const dismiss = (e: Event) => {
      for (const menu of Array.from(
        document.querySelectorAll<HTMLDetailsElement>("details.menu[open]"),
      ))
        if (!menu.contains(e.target as Node)) menu.open = false;
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape")
        for (const menu of Array.from(
          document.querySelectorAll<HTMLDetailsElement>("details.menu[open]"),
        ))
          menu.open = false;
    };
    const action = (e: MouseEvent) => {
      const button = (e.target as Element).closest("button,a");
      if (button) {
        const menu = button.closest<HTMLDetailsElement>("details.menu");
        if (menu && !button.closest("summary")) menu.open = false;
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    document.addEventListener("click", action);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("click", action);
    };
  }, []);
}
const createTypeKey = {
  rich_text: "shell.type.rich",
  spreadsheet: "shell.type.sheet",
  markdown: "shell.type.markdown",
  canvas: "shell.type.canvas",
  presentation: "shell.type.slides",
} as const satisfies Record<Resource["format"], MessageKey>;
export function CreatePopover({
  rect,
  close,
  choose,
  createDefault,
  chooseLocal,
  selectFile,
  selection,
  busy,
  progress,
}: {
  rect: DOMRect;
  close: () => void;
  choose: (format: Resource["format"]) => void;
  createDefault: (format: Resource["format"], revision: number) => void;
  chooseLocal: () => void;
  selectFile: (file: File) => void;
  selection?: { file: File; formats: readonly Resource["format"][] };
  busy: boolean;
  progress?: ImportProgress | null;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
  } | null>(null);
  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    const place = () => {
      const { width, height } = panel.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom - 14;
      const above = rect.top - 14;
      const top =
        height > below && above > below
          ? rect.top - height - 6
          : rect.bottom + 6;
      const next = {
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        top: Math.max(8, Math.min(top, window.innerHeight - height - 8)),
      };
      setPosition((old) =>
        old?.left === next.left && old?.top === next.top ? old : next,
      );
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [rect]);
  const [folderPicker, setFolderPicker] = useState(false);
  const [showImportHelp, setShowImportHelp] = useState(false);
  const fileRequest = useRef<AbortController | null>(null);
  function closeFolderPicker() {
    fileRequest.current?.abort();
    setFolderPicker(false);
  }
  useEffect(() => () => fileRequest.current?.abort(), []);
  useEffect(() => {
    if (!busy && !folderPicker) ref.current?.querySelector("button")?.focus();
  }, [busy, folderPicker, selection?.file]);

  useEffect(() => {
    const dismiss = (event: Event) => {
      if (!busy && !folderPicker && !ref.current?.contains(event.target as Node)) close();
    };
    const esc = (event: KeyboardEvent) => {
      if (busy || event.key !== "Escape") return;
      if (folderPicker) closeFolderPicker();
      else close();
    };
    document.addEventListener("scroll", dismiss, true);
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("scroll", dismiss, true);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", esc);
    };
  }, [busy, close, folderPicker]);

  const [defaults, setDefaults] = useState<{
    formats: Resource["format"][];
    revision: number;
  } | null>();
  useEffect(() => {
    if (selection) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let active = true;
    api<NonNullable<typeof defaults>>("/document-defaults", "GET", undefined, controller.signal)
      .then(result => { if (active) setDefaults(result); })
      .catch(() => { if (active) setDefaults(null); })
      .finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [selection]);

  const needsChoice = selection && selection.formats.length > 1;
  return createPortal(
    <div
      ref={ref}
      className={`create-popover${selection ? " create-import-popover" : ""}`}
      role="dialog"
      aria-label={t(needsChoice && !busy ? "create.chooseTarget" : selection ? "create.import" : "create.chooseType")}
      style={{
        left: position?.left ?? 0,
        top: position?.top ?? 0,
        visibility: position ? "visible" : "hidden",
      }}
    >
      {selection ? (
        <>
          <div className="create-import-file">
            <strong title={selection.file.name}>{selection.file.name}</strong>
            {needsChoice && !busy && <small>{t("create.chooseTarget")}</small>}
          </div>
          {busy && progress && (
            <div className="import-progress" role="status" aria-live="polite">
              <div className="import-progress-line">
                <span>{progress.message}</span>
                {progress.percent != null && <strong>{progress.percent}%</strong>}
              </div>
              <div
                className="import-progress-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress.percent}
                aria-label={progress.message}
              >
                <span
                  style={{
                    width: `${progress.percent ?? 18}%`,
                  }}
                />
              </div>
            </div>
          )}
          {!busy && selection.formats.map((format) => (
            <button key={format} type="button" onClick={() => choose(format)}>
              <FileIcon r={{ kind: "document", format }} />
              <span>{needsChoice
                ? t("create.importAs", { name: t(createTypeKey[format]) })
                : t("shell.retry")}</span>
            </button>
          ))}
        </>
      ) : (
        <>
          {defaults === null && <small role="status">{t("defaults.loadFailed")}</small>}
          {(Object.keys(createTypeKey) as (keyof typeof createTypeKey)[]).map((format) => {
            const name = t(createTypeKey[format]);
            const configured = defaults?.formats.includes(format);
            const pending = defaults === undefined && format !== "markdown" && format !== "canvas";
            return (
              <div className="create-format" key={format}>
                <button type="button" disabled={busy || pending}
                  onClick={() => configured && defaults ? createDefault(format, defaults.revision) : choose(format)}>
                  <FileIcon r={{ kind: "document", format }} />
                  <span>{name}{configured && <small>{t("defaults.quick")}</small>}</span>
                </button>
                {configured && (
                  <button type="button" disabled={busy} onClick={() => choose(format)}
                    title={t("defaults.other", { name })} aria-label={t("defaults.other", { name })}>
                    <MoreHorizontal size={18} aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
          <div className="create-import-actions">
            <button type="button" disabled={busy} onClick={chooseLocal}>
              <span className="file-glyph" aria-hidden="true"><Upload size={19} /></span>
              <span>{t("create.importLocal")}</span>
            </button>
            <button
              type="button"
              className="create-import-info"
              aria-label={t("create.importHelp")}
              title={t("create.importHelp")}
              aria-expanded={showImportHelp}
              onClick={() => setShowImportHelp((open) => !open)}
            ><Info size={16} aria-hidden="true" /></button>
          </div>
          {showImportHelp && (
            <div className="create-import-help">
              <strong>{t("create.importHelp")}</strong>
              <small>{documentImportExtensions.join(", ")}</small>
            </div>
          )}
          <button type="button" disabled={busy} onClick={() => setFolderPicker(true)}>
            <span className="file-glyph" aria-hidden="true"><FolderOpen size={19} /></span>
            <span>{t("create.importFromDoca")}</span>
          </button>
        </>
      )}
      {folderPicker && (
        <FolderFilePicker
          close={closeFolderPicker}
          accept={(item) => documentImportTargets(item.name).length > 0}
          select={async (item) => {
            fileRequest.current?.abort();
            const request = new AbortController();
            fileRequest.current = request;
            try {
              const response = await fetch(fileUrl(item.id), { signal: request.signal });
              if (!response.ok) throw new Error(t("create.readFailed"));
              const blob = await response.blob();
              if (!request.signal.aborted) selectFile(new File([blob], item.name, { type: item.mime }));
            } finally {
              if (fileRequest.current === request) fileRequest.current = null;
            }
          }}
        />
      )}
    </div>,
    document.body,
  );
}
type People = {
  items: { id: string; display_name: string }[];
  total: number | null;
  nextCursor?: string | null;
};
export function LikePeople({ detail }: { detail: Detail }) {
  const { t } = useI18n();
  const [page, setPage] = useState<People>({
      items: [],
      total: 0,
      nextCursor: null,
    }),
    [open, setOpen] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    const c = new AbortController();
    api<People>(
      `/resources/${detail.resource.id}/likes`,
      "GET",
      undefined,
      c.signal,
    )
      .then(setPage)
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      });
    return () => c.abort();
  }, [detail.resource.id, detail.likes]);
  return (
    <>
      <button
        className="like-people"
        aria-label={t("doc.likePeopleAll", { count: page.total ?? page.items.length })}
        onClick={() => setOpen(true)}
        disabled={page.total === 0}
      >
        {page.items.slice(0, 8).map((u) => (
          <UserBadge key={u.id} id={u.id} name={u.display_name} avatarOnly />
        ))}
        {(page.total ?? page.items.length) > 8 && <span className="avatar-more">…</span>}
      </button>
      {open && (
        <Dialog title={t("doc.likePeople", { count: page.total ?? page.items.length })} close={() => setOpen(false)}>
          <div className="people-list">
            {page.items.map((u) => (
              <UserBadge key={u.id} id={u.id} name={u.display_name} />
            ))}
          </div>
          {page.nextCursor != null && (
            <button
              onClick={() =>
                void api<People>(
                  `/resources/${detail.resource.id}/likes?cursor=${encodeURIComponent(page.nextCursor!)}`,
                )
                  .then((p) =>
                    setPage((old) => ({
                      ...p,
                      total: p.total ?? old.total,
                      items: [...old.items, ...p.items],
                    })),
                  )
                  .catch((e) => setError(e.message))
              }
            >
              {t("common.more")}
            </button>
          )}
          {error && <Feedback message={error} tone="error" />}
        </Dialog>
      )}
    </>
  );
}
export function DocumentMore({
  detail,
  move,
  transfer,
  remove,
  entryChanged,
}: {
  detail: Detail;
  move: (resource: Resource) => void;
  transfer: () => void;
  remove: () => void;
  entryChanged?: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [panel, setPanel] = useState(""),
    [error, setError] = useState("");
  const r = detail.resource;
  const shortcuts = officeShortcuts[r.format];
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (officeKey(event) !== "/" || !(event.target as Element).closest(
        ".sk-editable[data-slate-editor], .uos-editor, .eppt-workspace, .markdown-sdk-container, .doca-canvas",
      )) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) setHelp(true);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [shortcuts]);
  return (
    <>
      {help && (
        <Dialog title={t("doc.shortcuts.title")} className="modal-compact" close={() => setHelp(false)}>
          <dl className="office-shortcuts">
            {shortcuts.map(([name, key]) => (
              <div key={name}><dt>{t(name)}</dt><dd><kbd>{shortcutLabel(key)}</kbd></dd></div>
            ))}
          </dl>
        </Dialog>
      )}
      <details className="menu">
        <summary aria-label={t("doc.more")}>
          <MoreHorizontal size={20} />
        </summary>
        <div className="document-more-menu">
          <PluginSlot slot="document.menu" scope="document" resource={r} />
          {r.format === "rich_text" && <div id="document-page-width-slot" />}
          <button
            onClick={() => {
              const workspace =
                document.querySelector<HTMLElement>(".app-shell > .workspace");
              if (!workspace?.requestFullscreen) {
                setError(t("doc.fullscreenUnsupported"));
                return;
              }
              void workspace
                .requestFullscreen()
                .then(() => {
                  if (r.format === "presentation")
                    window.dispatchEvent(
                      new CustomEvent("doca:presentation", { detail: r.id }),
                    );
                })
                .catch(() => setError(t("doc.fullscreenUnsupported")));
            }}
          >
            <Maximize size={16} />
            {t("doc.present")}
          </button>
          {r.kind === "document" && <div id="document-export-slot" />}
          {r.kind === "document" && <CopyDocumentLink documentId={r.id} />}
          <button onClick={() => setPanel("stats")}>
            <Info size={16} />
            {t("doc.info")}
          </button>
          {r.kind === "document" &&
            (roleRank(r.role) >= 3 || r.history_readers) && (
              <button onClick={() => setPanel("history")}>
                <History size={16} />
                {t("doc.history")}
              </button>
            )}
          <MoveDocumentAction resource={r} move={move} />
          {r.role === "owner" && (
            <button onClick={transfer}>
              <ArrowRightLeft size={16} />
              {t("doc.transfer")}
            </button>
          )}
          <button onClick={(event) => {
            const menu = event.currentTarget.closest("details");
            if (menu) menu.open = false;
            setHelp(true);
          }}>
            <CircleHelp size={16} />{t("doc.shortcuts.title")}
            <kbd>{shortcutLabel("/")}</kbd>
          </button>
          {roleRank(r.role) >= 4 && (
            <button
              className="danger"
              disabled={!(r.can_remove ?? r.role === "owner")}
              onClick={remove}
            >
              <Trash2 size={16} />
              {t("common.delete")}
            </button>
          )}
        </div>
      </details>
      <span id="document-live-info" className="document-live-hidden" />
      {panel && (
        <DocumentRecords
          key={r.id + panel}
          detail={detail}
          initial={panel}
          close={() => setPanel("")}
        />
      )}
      {error && (
        <Dialog
          title={t("doc.present")}
          close={() => setError("")}
          className="modal-compact"
        >
          <p>{error}</p>
        </Dialog>
      )}
    </>
  );
}
function DocumentRecords({
  detail,
  initial,
  close,
}: {
  detail: Detail;
  initial: string;
  close: () => void;
}) {
  const { t, locale } = useI18n();
  const [tab, setTab] = useState(initial),
    [data, setData] = useState<any>(null),
    [preview, setPreview] = useState<HistorySnapshot | null>(null),
    [selected, setSelected] = useState<string[]>([]),
    [comparing, setComparing] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [reload, setReload] = useState(0);
  const id = detail.resource.id;
  const richStatus = useRichSnapshotStatus();
  const richHistory = detail.resource.format === "rich_text" && tab === "history";
  const snapshotWaiting = richHistory ? richStatus.waiting : null;
  const historyRevision = richHistory ? richStatus.revision : 0;
  // A snapshot lookup belongs to this panel and its most recent View action.
  const previewRequest = useRef<AbortController | null>(null);
  function cancelPreviewRequest() {
    previewRequest.current?.abort();
    previewRequest.current = null;
  }
  function closePreview() {
    cancelPreviewRequest();
    setPreview(null);
  }
  function closeRecords() {
    cancelPreviewRequest();
    close();
  }
  function openPreview(versionId: string) {
    cancelPreviewRequest();
    const request = new AbortController();
    previewRequest.current = request;
    setError("");
    void api<HistorySnapshot>(
      `/resources/${id}/versions/${versionId}`,
      "GET",
      undefined,
      request.signal,
    )
      .then((value) => {
        if (previewRequest.current === request && !request.signal.aborted)
          setPreview(value);
      })
      .catch((e) => {
        if (previewRequest.current === request && !request.signal.aborted)
          setError(e.message);
      })
      .finally(() => {
        if (previewRequest.current === request) previewRequest.current = null;
      });
  }
  const path =
    tab === "history"
      ? `/resources/${id}/versions`
      : `/resources/${id}/info?tab=${tab}`;
  useEffect(() => {
    setData(null);
    setSelected([]);
    setComparing(false);
    closePreview();
    setError("");
    const c = new AbortController();
    api(path, "GET", undefined, c.signal)
      .then(setData)
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      });
    return () => {
      c.abort();
      cancelPreviewRequest();
    };
  }, [path, reload, historyRevision]);
  const tabs: [string, MessageKey][] =
    initial === "history"
      ? [["history", "record.snapshot"]]
      : [
          ["stats", "record.stats"],
          ...(roleRank(detail.resource.role) >= 4
            ? ([
                ["visits", "record.visits"],
                ["audit", "record.audit"],
              ] as [string, MessageKey][])
            : []),
        ];
  // The history service lists newest first, including across cursor pages.
  const chosen: HistoryEntry[] = data?.items?.filter((entry: HistoryEntry) =>
    selected.includes(entry.id)) ?? [];
  const canCompare = tab === "history" && data?.items.length > 0;
  function openComparison() {
    cancelPreviewRequest();
    setError("");
    setComparing(true);
  }
  const records = (
    <Dialog
      title={initial === "history" ? t("doc.history") : t("doc.info")}
      close={closeRecords}
    >
      <div className="document-records">
        <nav aria-label={t("record.tabs")}>
          {tabs.map(([k, v]) => (
            <button
              key={k}
              className={tab === k ? "active" : ""}
              onClick={() => setTab(k)}
            >
              {t(v)}
            </button>
          ))}
        </nav>
        <section>
          {error && <Feedback message={error} tone="error" />}
          {!data && !error && <p>{t("common.loading")}</p>}
          {tab === "stats" && data && (
            <>
              <h3>{data.title}</h3>
              <div className="document-stat-grid">
                {(
                  [
                    ["record.words", data.words ?? 0],
                    ["record.images", data.images ?? 0],
                    ["record.attachments", data.attachments ?? 0],
                    ["record.visitCount", data.visits],
                    ["record.likes", data.likes],
                    ["record.favorites", data.favorites],
                    ["record.comments", data.comments],
                  ] as [MessageKey, number][]
                ).map(([label, value]) => (
                  <div key={label}>
                    <strong>{value}</strong>
                    <span>{t(label)}</span>
                  </div>
                ))}
              </div>
              <p>{t("record.created", { time: new Date(data.createdAt).toLocaleString(htmlLang(locale)) })}</p>
              <p>{t("record.updated", { time: new Date(data.updatedAt).toLocaleString(htmlLang(locale)) })}</p>
              {detail.resource.format === "rich_text" && (
                <p>{t("doc.width")} {pageWidthLabel(data.pageWidth, t)}</p>
              )}
            </>
          )}
          {tab === "history" && (
            <>
              <p className="subtle">{t("record.snapshotHint")}</p>
              <div className="history-actions">
                {canCompare && (
                  <>
                    <button
                      className={chosen.length === 1 ? "primary" : ""}
                      disabled={chosen.length !== 1}
                      onClick={openComparison}
                    >
                      {t("record.compareCurrent")}
                    </button>
                    {data.items.length >= 2 && (
                      <button
                        className={chosen.length === 2 ? "primary" : ""}
                        disabled={chosen.length !== 2}
                        onClick={openComparison}
                      >
                        {t("record.compare")} ({selected.length}/2)
                      </button>
                    )}
                    {selected.length > 0 && (
                      <button onClick={() => setSelected([])}>{t("common.clearSelection")}</button>
                    )}
                  </>
                )}
                {roleRank(detail.resource.role) >= 3 && (
                  <>
                    <button
                      disabled={busy || !!snapshotWaiting}
                      onClick={() => {
                        const request = richHistory
                          ? richStatus.save(id)
                          : api(`/resources/${id}/versions`, "POST").then(() => setReload((n) => n + 1));
                        if (!request) return;
                        setError("");
                        setBusy(true);
                        void request.catch((e) => setError(e.message))
                          .finally(() => setBusy(false));
                      }}
                    >
                      {t("record.saveSnapshot")}
                    </button>
                    {snapshotWaiting && (
                      <p role="status" className="subtle">{t(snapshotWaiting)}</p>
                    )}
                  </>
                )}
              </div>
            </>
          )}
          {data?.items?.map((row: any) => (
            <article className="record-row" key={row.id}>
              {canCompare && (
                <input
                  type="checkbox"
                  aria-label={t("record.selectSnapshot", {
                    time: new Date(row.created_at).toLocaleString(htmlLang(locale)),
                    name: row.display_name,
                  })}
                  checked={selected.includes(row.id)}
                  disabled={selected.length === 2 && !selected.includes(row.id)}
                  onChange={() => setSelected((ids) => ids.includes(row.id)
                    ? ids.filter((entry) => entry !== row.id) : [...ids, row.id])}
                />
              )}
              <UserBadge
                id={row.userId ?? row.author_id}
                name={row.name ?? row.display_name}
              />
              {row.is_ai && (
                <span title={t("record.aiEdited")} className="ai-history-origin">
                  <Sparkles size={13} /> AI
                </span>
              )}
              <span>
                {tab === "history"
                  ? row.title
                  : tab === "visits"
                    ? t("record.visitedDoc")
                    : eventLabel(row.action, t)}
              </span>
              <time dateTime={row.created_at}>
                {tab === "history"
                  ? new Date(row.created_at).toLocaleString(htmlLang(locale))
                  : relativeTime(row.created_at, Date.now(), t, locale)}
              </time>
              {tab === "history" && (
                <button
                  onClick={() => openPreview(row.id)}
                >
                  {t("record.view")}
                </button>
              )}
            </article>
          ))}
          {data?.items?.length === 0 && <p className="empty">{t("record.empty")}</p>}
          {data?.nextCursor != null && (
            <button
              onClick={() =>
                void api<any>(
                  path +
                    (path.includes("?") ? "&" : "?") +
                    "cursor=" + encodeURIComponent(data.nextCursor),
                )
                  .then((p) =>
                    setData((old: any) => old === data ? {
                      ...p,
                      items: [...old.items, ...p.items],
                    } : old),
                  )
                  .catch((e) => setError(e.message))
              }
            >
              {t("common.more")}
            </button>
          )}
          {preview && (
            <Dialog
              title={preview.title || t("record.snapshotTitle")}
              close={closePreview}
              className="version-preview-dialog"
            >
              <p>
                {new Date(preview.createdAt).toLocaleString(htmlLang(locale))} · {t("record.readonly")}
              </p>
              <p className="subtle">
                {preview.canRestore === false
                  ? t("record.rollbackLimited")
                  : t("record.rollbackHint")}
              </p>
              <div className="version-preview">
                <HistorySnapshotPreview id={id} snapshot={preview} />
              </div>
              <footer>
                <button type="button" onClick={closePreview}>
                  {t("record.close")}
                </button>
                {roleRank(detail.resource.role) >= 4 &&
                  preview.canRestore !== false && (
                    <Popconfirm
                      placement="topRight"
                      getPopupContainer={(trigger) => trigger.parentElement!}
                      styles={{ root: { maxWidth: "min(340px, calc(100vw - 64px))" } }}
                      title={t("record.confirmRestore")}
                      description={t("record.rollbackHint")}
                      okText={t("record.rollback")}
                      cancelText={t("common.cancel")}
                      okButtonProps={{ danger: true }}
                      disabled={busy}
                      onConfirm={async () => {
                        if (busy) return;
                        setBusy(true);
                        setError("");
                        try {
                          await api(
                            `/resources/${id}/versions/${preview.id}/restore`,
                            "POST",
                            { expectedSeq: preview.currentSeq },
                          );
                          closeRecords();
                        } catch (e) {
                          setError((e as Error).message);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      <button className="primary" disabled={busy}>
                        {t("record.rollback")}
                      </button>
                    </Popconfirm>
                  )}
              </footer>
            </Dialog>
          )}
        </section>
      </div>
    </Dialog>
  );
  return (
    <>
      {records}
      {comparing && chosen.length > 0 && (
        <HistoryComparison
          key={chosen.map((entry) => entry.id).join("/")}
          id={id}
          older={chosen[chosen.length - 1]!}
          newer={chosen.length === 2 ? chosen[0] : undefined}
          close={() => setComparing(false)}
        />
      )}
    </>
  );
}
function eventLabel(
  action: string,
  t: (key: MessageKey) => string,
) {
  const known = new Set([
    "resource.created",
    "document.created",
    "library.created",
    "document.updated",
    "favorite.added",
    "favorite.removed",
    "resource.renamed",
    "resource.permissions_changed",
    "resource.moved",
    "resource.trashed",
    "resource.restored",
    "resource.link_enabled",
    "resource.link_disabled",
    "document.snapshot_created",
    "document.ai_edited",
    "document.version_restored",
    "resource.transferred",
    "comment.created",
    "comment.updated",
    "comment.reacted",
    "like.added",
    "like.removed",
  ]);
  return known.has(action)
    ? t(`record.event.${action}` as MessageKey)
    : action;
}
