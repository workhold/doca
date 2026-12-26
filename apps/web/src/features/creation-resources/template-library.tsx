import { localeNames, type Locale } from "@doca/i18n";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  FileText,
  FileCode2,
  Table2,
  Presentation,
  PenTool,
  Plus,
  LayoutGrid,
  ChevronLeft,
  ChevronRight,
  Search,
  Download,
  Copy,
  Trash2,
  Send,
} from "lucide-react";
import {
  TEMPLATE_FORMATS,
  blankTemplateContent,
  type TemplateFormat,
} from "@core/modules/templates/content.js";
import { api } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";
import { Dialog } from "@web/features/documents/dialogs.js";
import { Feedback } from "@web/shared/components/feedback.js";
import { TemplateUpdates, LinkTemplate } from "./template-updates.js";
import "./template-library.css";

const Surface = lazy(() =>
  import("@web/features/documents/template-surfaces.js").then((m) => ({
    default: m.TemplateSurface,
  })),
);
const formats = {
  rich_text: [FileText, "shell.type.rich"],
  spreadsheet: [Table2, "shell.type.sheet"],
  presentation: [Presentation, "shell.type.slides"],
  canvas: [PenTool, "shell.type.canvas"],
  markdown: [FileCode2, "shell.type.markdown"],
} as const;
type Scope = "personal" | "system" | "reviews";
type AdminTab = "site" | "library" | "reviews";
type Definition = {
  format: TemplateFormat;
  title: string;
  summary: string;
  category: string;
  content: unknown;
};
type Identity = { id: string; edition: number };
type Item = Omit<Definition, "content"> & {
  id: string;
  revision: number;
  preview: string;
  source?: { source_id: string; edition: number; locale: Locale | null };
  author?: string;
  state: "personal" | "published" | "draft" | "archived" | "submission";
  review?: {
    state: "pending" | "approved" | "rejected";
    reason: string;
    revision: number;
  };
};
type Mode = "view" | "edit" | "submit" | "remove" | "new";
type Target = {
  mode: Mode;
  row?: Item;
  format: TemplateFormat;
  documentId?: string;
};
type Use = (row: Item) => Promise<void>;
const ref = (row: Item) => ({ id: row.id, revision: row.revision });
const call = <T,>(path: string, body: unknown, signal?: AbortSignal) =>
  api<T>("/template-library/" + path, "POST", body, signal);
function message(e: unknown, t: ReturnType<typeof useI18n>["t"]) {
  const msg = e instanceof Error ? e.message : "";
  if (
    [
      "template_changed",
      "template_unavailable",
      "template_already_submitted",
    ].includes(msg)
  )
    return t("templates.changed");
  if (msg === "template_language_mismatch")
    return t("templates.languageMismatch");
  if (msg === "invalid_template_target") return t("templates.invalidPack");
  if (["invalid_template_content", "template_assets_unsupported"].includes(msg))
    return t("templates.unsupported");
  return msg || t("common.failed");
}
export function TypeLabel({ format }: { format: TemplateFormat }) {
  const { t } = useI18n(),
    [Icon, key] = formats[format];
  return (
    <span className={"tl-format tl-" + format}>
      <Icon size={16} aria-hidden />
      {t(key)}
    </span>
  );
}
export function FormatTabs({
  value,
  change,
}: {
  value?: TemplateFormat;
  change: (f?: TemplateFormat) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="tl-types" role="group" aria-label={t("templates.format")}>
      <button type="button" aria-pressed={!value} onClick={() => change()}>
        {t("templates.all")}
      </button>
      {TEMPLATE_FORMATS.map((f) => (
        <button
          key={f}
          type="button"
          aria-pressed={value === f}
          onClick={() => change(f)}
        >
          <TypeLabel format={f} />
        </button>
      ))}
    </div>
  );
}
function exportPack(value: Definition, identity: Identity) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob(
      [JSON.stringify({ version: 2, templates: [{ ...identity, ...value }] })],
      {
        type: "application/json",
      },
    ),
  );
  link.download = "doca-templates.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export function SaveAsTemplate({
  id,
  format,
  close,
  saved,
}: {
  id: string;
  format: TemplateFormat;
  close: () => void;
  saved: () => void;
}) {
  return (
    <TemplateDialog
      target={{ documentId: id, format, mode: "new" }}
      scope="personal"
      close={close}
      done={saved}
    />
  );
}
function TemplateDialog({
  language,
  target,
  scope,
  close,
  done,
  use,
}: {
  language?: Locale;
  target: Target;
  scope: Scope;
  close: () => void;
  done: () => void;
  use?: Use;
}) {
  const { t } = useI18n(),
    { row, format, documentId, mode } = target;
  const [value, setValue] = useState<Definition>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [reason, setReason] = useState("");
  const [identity, setIdentity] = useState<Identity>();
  const read = useRef<() => Promise<unknown>>(undefined);
  const bind = useCallback((fn: () => Promise<unknown>) => {
    read.current = fn;
  }, []);
  const edit = mode === "new" || mode === "edit",
    writing = edit && !documentId;
  useEffect(() => {
    const ac = new AbortController();
    async function load() {
      if (documentId)
        return call<Definition>("snapshot", { id: documentId }, ac.signal);
      const result = row
        ? await call<{ content: unknown; identity?: Identity }>(
            "read",
            ref(row),
            ac.signal,
          )
        : null;
      if (!ac.signal.aborted) setIdentity(result?.identity);
      const content = result ? result.content : blankTemplateContent(format);
      return {
        format,
        title: row?.title ?? "",
        category: row?.category ?? "",
        summary: row?.summary ?? "",
        content,
      };
    }
    load()
      .then((v) => {
        if (!ac.signal.aborted) setValue(v);
      })
      .catch((e) => {
        if (!ac.signal.aborted) setError(message(e, t));
      });
    return () => ac.abort();
  }, [documentId, row, format]);
  async function run(task: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await task();
      done();
    } catch (e) {
      setError(message(e, t));
      setBusy(false);
    }
  }
  function act(action: string) {
    if (row) void run(() => call("action", { ref: ref(row), action, reason }));
  }
  const title = documentId
    ? t("templates.saveAs")
    : mode === "submit"
      ? t("templates.submit")
      : mode === "remove"
        ? t("common.delete")
        : mode === "new"
          ? t("templates.create")
          : mode === "edit"
            ? t("doc.mode.edit")
            : t("resources.preview");
  return (
    <Dialog
      title={title}
      close={() => {
        if (!busy) close();
      }}
      className={writing ? "tl-dialog tl-author" : "tl-dialog"}
    >
      {error && <Feedback tone="error" message={error} />}
      {value ? (
        <div className="tl-detail">
          <div className="tl-surface">
            <Suspense fallback={<p>{t("resources.loading")}</p>}>
              <Surface
                format={format}
                content={value.content}
                readOnly={!writing}
                onContent={writing ? bind : undefined}
              />
            </Suspense>
          </div>
          <section className="tl-meta">
            <TypeLabel format={format} />
            {edit ? (
              <>
                {(["title", "category", "summary"] as const).map((key) => (
                  <label key={key}>
                    {t(
                      key === "title"
                        ? "shell.name"
                        : key === "category"
                          ? "templates.category"
                          : "templates.summary",
                    )}
                    <input
                      required={key === "title"}
                      maxLength={
                        key === "title" ? 160 : key === "category" ? 60 : 500
                      }
                      value={value[key]}
                      onChange={(e) =>
                        setValue({ ...value, [key]: e.target.value })
                      }
                    />
                  </label>
                ))}
                {scope === "personal" && <p>{t("templates.snapshot")}</p>}
                {row?.state === "published" && (
                  <p>{t("templates.draftHint")}</p>
                )}
              </>
            ) : (
              <>
                <h3>{value.title}</h3>
                <p>{value.category}</p>
                <p>{value.summary}</p>
                {row?.author && <p>{row.author}</p>}
                {mode === "submit" && (
                  <p className="tl-notice">{t("templates.submitHint")}</p>
                )}
                {row?.review?.reason && (
                  <p>
                    {t("templates.reason")} · {row.review.reason}
                  </p>
                )}
                {scope === "reviews" && row?.review?.state === "pending" && (
                  <label>
                    {t("templates.reason")}
                    <textarea
                      rows={3}
                      maxLength={500}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                )}
                {scope === "system" && mode === "view" && row && identity && (
                  <>
                    <small>
                      {row.source?.source_id ?? identity.id} · v
                      {row.source?.edition ?? identity.edition}
                    </small>
                    <button onClick={() => exportPack(value, identity)}>
                      <Download size={15} />
                      {t("templates.export")}
                    </button>
                    {!row.source && language && (
                      <LinkTemplate
                        language={language}
                        busy={busy}
                        format={format}
                        link={(id, locale) =>
                          void run(() =>
                            call("link", {
                              id,
                              locale,
                              ref: ref(row),
                            }),
                          )
                        }
                      />
                    )}
                  </>
                )}
              </>
            )}
          </section>
        </div>
      ) : (
        !error && <p>{t("resources.loading")}</p>
      )}
      <footer>
        <button disabled={busy} onClick={close}>
          {t("common.cancel")}
        </button>
        {value && edit && (
          <button
            className="primary"
            disabled={busy || !value.title.trim()}
            onClick={() =>
              void run(async () => {
                if (writing && !read.current)
                  throw Error(t("resources.loading"));
                const content = writing ? await read.current!() : value.content;
                return call("save", {
                  scope,
                  ref: row ? ref(row) : undefined,
                  template: { ...value, content },
                });
              })
            }
          >
            {t("doc.shortcuts.save")}
          </button>
        )}
        {value && mode === "submit" && (
          <button
            disabled={busy}
            className="primary"
            onClick={() => act("submit")}
          >
            {t("templates.submit")}
          </button>
        )}
        {value && mode === "remove" && (
          <button
            disabled={busy}
            className="danger"
            onClick={() => act("remove")}
          >
            {t("common.delete")}
          </button>
        )}
        {value && mode === "view" && row && use && (
          <button
            className="primary"
            disabled={busy}
            onClick={() => void run(() => use(row))}
          >
            {t("templates.use")}
          </button>
        )}
        {value &&
          mode === "view" &&
          scope === "reviews" &&
          row?.review?.state === "pending" && (
            <>
              <button
                disabled={busy || !reason.trim()}
                onClick={() => act("reject")}
              >
                {t("templates.reject")}
              </button>
              <button
                disabled={busy}
                className="primary"
                onClick={() => act("approve")}
              >
                {t("templates.approve")}
              </button>
            </>
          )}
      </footer>
    </Dialog>
  );
}
export function TemplateManager({
  admin = false,
  fixed,
  use,
  back,
  close,
}: {
  admin?: boolean;
  fixed?: TemplateFormat;
  use?: Use;
  back?: () => void;
  close?: () => void;
}) {
  const { t, locale } = useI18n();
  const [selected, setSelected] = useState<Locale>();
  const language = selected ?? locale;
  const [tab, setTab] = useState<AdminTab>("site");
  const scope: Scope = !admin
    ? "personal"
    : tab === "reviews"
      ? "reviews"
      : "system";
  const [format, setFormat] = useState<TemplateFormat | undefined>(fixed);
  const [query, setQuery] = useState(""),
    [offset, setOffset] = useState(0),
    [version, setVersion] = useState(0),
    [target, setTarget] = useState<Target>();
  const [page, setPage] = useState<{ items: Item[]; more: boolean }>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [newType, setNewType] = useState(false);
  function switchTab(next: AdminTab) {
    setTab(next);
    setOffset(0);
    setFormat(fixed);
    setQuery("");
    if (tab !== next) setPage(undefined);
  }
  const results = useRef({
    key: "",
    offset: 0,
    more: true,
    site: [] as Item[],
    library: [] as Item[],
  });
  useEffect(() => {
    const ac = new AbortController();
    setPage(undefined);
    setError("");
    async function readPage() {
      const list = (start: number) =>
        call<{ items: Item[]; more: boolean }>(
          "list",
          { scope, query, format, offset: start },
          ac.signal,
        );
      if (scope !== "system" || tab === "reviews") return list(offset);
      // Filter the server's ordered results before slicing a visible page.
      // Retain the scan cursor when paging within the same search.
      const key = JSON.stringify([query, format, version]);
      if (results.current.key !== key)
        results.current = { key, offset: 0, more: true, site: [], library: [] };
      const cursor = results.current;
      const items = cursor[tab];
      while (cursor.more && items.length <= offset + 12) {
        const batch = await list(cursor.offset);
        ac.signal.throwIfAborted();
        cursor.offset += batch.items.length;
        cursor.more = batch.more && batch.items.length > 0;
        for (const row of batch.items)
          cursor[row.source ? "library" : "site"].push(row);
      }
      return {
        items: items.slice(offset, offset + 12),
        more: items.length > offset + 12,
      };
    }
    const timer = setTimeout(
      () =>
        readPage()
          .then((v) => {
            if (!ac.signal.aborted) {
              if (!v.items.length && offset) setOffset(offset - 12);
              else setPage(v);
            }
          })
          .catch((e) => {
            if (!ac.signal.aborted) setError(message(e, t));
          }),
      120,
    );
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [scope, tab, format, query, offset, version]);
  function refresh() {
    setVersion((v) => v + 1);
    setTarget(undefined);
  }
  function open(row: Item, mode: Mode) {
    setTarget({ mode, row, format: row.format });
  }
  async function execute(task: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await task();
      refresh();
    } catch (e) {
      setError(message(e, t));
    } finally {
      setBusy(false);
    }
  }
  function action(row: Item, action: string) {
    void execute(async () => {
      await call("action", { ref: ref(row), action });
      if (admin && action === "copy") switchTab("site");
    });
  }
  const dialog = target ? (
    <TemplateDialog
      language={language}
      scope={scope}
      target={target}
      close={() => setTarget(undefined)}
      done={() => {
        if (admin && target.mode === "new") switchTab("site");
        refresh();
      }}
      use={use}
    />
  ) : newType ? (
    <Dialog
      title={t("templates.create")}
      close={() => setNewType(false)}
      className="modal-compact"
    >
      <div className="tl-choices">
        {TEMPLATE_FORMATS.map((f) => (
          <button
            key={f}
            onClick={() => {
              setFormat(f);
              setOffset(0);
              setNewType(false);
              setTarget({ mode: "new", format: f });
            }}
          >
            <TypeLabel format={f} />
          </button>
        ))}
      </div>
    </Dialog>
  ) : null;
  const list = (
    <div className="tl-list">
      <div className="tl-bar">
        {admin ? (
          <div
            className="tl-switch"
            role="group"
            aria-label={t("templates.manage")}
          >
            {(["site", "library", "reviews"] as const).map((key) => (
              <button
                key={key}
                aria-pressed={tab === key}
                onClick={() => switchTab(key)}
              >
                {t(`templates.${key}`)}
              </button>
            ))}
          </div>
        ) : (
          <button onClick={back}>
            <ChevronLeft size={16} />
            {t("templates.library")}
          </button>
        )}
        <label className="tl-search">
          <Search size={16} />
          <input
            type="search"
            aria-label={t("resources.templateSearchPlaceholder")}
            placeholder={t("resources.templateSearchPlaceholder")}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOffset(0);
            }}
          />
        </label>
        {(!admin || tab === "site") && (
          <button
            className="primary"
            onClick={() =>
              format ? setTarget({ mode: "new", format }) : setNewType(true)
            }
          >
            <Plus size={16} />
            {t("templates.create")}
          </button>
        )}
      </div>
      {admin && tab !== "library" && (
        <p className="tl-scope-hint">
          {t(tab === "site" ? "templates.siteHint" : "templates.reviewHint")}
        </p>
      )}
      {admin && tab === "library" && (
        <TemplateUpdates
          key={language}
          language={language}
          choose={setSelected}
          version={version}
          done={() => {
            setFormat(undefined);
            setQuery("");
            setOffset(0);
            refresh();
          }}
        />
      )}
      {fixed ? (
        <TypeLabel format={fixed} />
      ) : (
        <FormatTabs
          value={format}
          change={(f) => {
            setFormat(f);
            setOffset(0);
          }}
        />
      )}
      {error && <Feedback tone="error" message={error} />}
      {!page && !error && <p>{t("resources.loading")}</p>}
      {page &&
        !page.items.length &&
        (admin && tab === "site" && !query && !format ? (
          <div className="tl-empty tl-site-empty">
            <LayoutGrid size={30} />
            <strong>{t("templates.siteEmpty")}</strong>
            <span>{t("templates.siteStart")}</span>
            <button onClick={() => switchTab("library")}>
              {t("templates.openLibrary")} <ChevronRight size={14} />
            </button>
          </div>
        ) : (
          <p className="tl-empty">{t("templates.empty")}</p>
        ))}
      <div className={admin ? "tl-rows" : "tl-cards"}>
        {page?.items.map((row) => {
          const review = row.review;
          const status =
            scope === "system" &&
            row.state !== "submission" &&
            row.state !== "personal"
              ? row.state
              : review?.state;
          const canSubmit =
            !review ||
            review.state === "rejected" ||
            (review.state === "approved" && review.revision !== row.revision);
          return (
            <article key={row.id}>
              <button className="tl-open" onClick={() => open(row, "view")}>
                <img src={row.preview} alt="" />
                <span>
                  <strong>{row.title}</strong>
                  <small>
                    {[
                      row.source?.locale && localeNames[row.source.locale],
                      row.author || row.category,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
              </button>
              <TypeLabel format={row.format} />
              {status && (
                <span className={"tl-status tl-" + status}>
                  {t(`templates.${status}`)}
                </span>
              )}
              <div className="tl-actions">
                {scope === "personal" && canSubmit && (
                  <button onClick={() => open(row, "submit")}>
                    <Send size={14} />
                    {t("templates.submit")}
                  </button>
                )}
                {scope === "reviews" ? (
                  <button onClick={() => open(row, "view")}>
                    {t(
                      status === "pending"
                        ? "templates.reviews"
                        : "resources.preview",
                    )}
                  </button>
                ) : (
                  <>
                    <button onClick={() => open(row, "edit")}>
                      {t("doc.mode.edit")}
                    </button>
                    {scope === "system" && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          action(
                            row,
                            row.state === "published" ? "archive" : "publish",
                          )
                        }
                      >
                        {t(
                          row.state === "published"
                            ? "templates.archive"
                            : "templates.publish",
                        )}
                      </button>
                    )}
                    <button
                      aria-label={t("common.copy")}
                      disabled={busy}
                      onClick={() => action(row, "copy")}
                    >
                      <Copy size={15} />
                    </button>
                    <button
                      aria-label={t("common.delete")}
                      onClick={() => open(row, "remove")}
                    >
                      <Trash2 size={15} />
                    </button>
                  </>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {(!!offset || page?.more) && (
        <div className="tl-pager">
          <button
            aria-label={t("discovery.previous")}
            disabled={!offset}
            onClick={() => setOffset(offset - 12)}
          >
            <ChevronLeft size={16} />
          </button>
          {1 + offset / 12}
          <button
            aria-label={t("discovery.next")}
            disabled={!page?.more}
            onClick={() => setOffset(offset + 12)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </div>
  );
  if (admin)
    return (
      <section className="tl-admin">
        <h2>
          <LayoutGrid size={20} />
          {t("templates.manage")}
        </h2>
        {list}
        {dialog}
      </section>
    );
  return (
    dialog ?? (
      <Dialog
        title={t("templates.personal")}
        close={close!}
        className="tl-library"
      >
        {list}
      </Dialog>
    )
  );
}
