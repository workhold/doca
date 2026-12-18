import { lazy, useCallback, useEffect, useState } from "react";
import { ArrowLeft, BookOpen, FileText, Search } from "lucide-react";
import type { EditorValue } from "@smartdoca/slate";
import type { SurfacePreviewData } from "@web/features/documents/surface-preview.js";
import { api } from "@web/shared/api.js";
import { Feedback } from "@web/shared/components/feedback.js";
import { LazyContent } from "@web/shared/components/lazy-content.js";
import { useI18n } from "@web/shared/i18n.js";
import "./document-view.css";

const VersionPreview = lazy(
  () => import("@web/features/documents/version-preview.js"),
);
const MarkdownPreview = lazy(
  () => import("@web/features/documents/markdown-preview.js"),
);
const SurfacePreview = lazy(
  () => import("@web/features/documents/surface-preview.js"),
);

const endpoint = "/admin/document-resources";
type Kind = "library" | "document";
type Row = {
  id: string;
  kind: Kind;
  title: string;
  ownerName: string;
  libraryTitle: string | null;
  hasChildren: boolean;
};
type Page = { items: Row[]; nextCursor: string | null };
type Preview = { id: string; title: string } & (
  | { format: "empty" }
  | { format: "rich_text"; value: EditorValue }
  | { format: "markdown"; markdown: string }
  | {
      format: "spreadsheet" | "canvas" | "presentation";
      surface: SurfacePreviewData;
    }
);

function DocumentPreview({ row, back }: { row: Row; back: () => void }) {
  const { t } = useI18n();
  const [data, setData] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const request = new AbortController();
    void api<Preview>(
      `${endpoint}/${row.id}/preview`,
      "GET",
      undefined,
      request.signal,
    )
      .then((result) => {
        if (!request.signal.aborted) setData(result);
      })
      .catch((failure) => {
        if (!request.signal.aborted) setError(failure.message);
      });
    return () => request.abort();
  }, [row.id]);
  const resolveAssetUrl = useCallback(
    (id: string) =>
      `/api/v1${endpoint}/${row.id}/assets/${encodeURIComponent(id)}`,
    [row.id],
  );
  return (
    <section className="admin-document-view">
      <button
        type="button"
        className="quiet-button admin-document-back"
        onClick={back}
      >
        <ArrowLeft size={16} /> {t("library.relations.back")}
      </button>
      <h3>{data?.title ?? row.title}</h3>
      <p className="subtle">{t("admin.documentViewReadOnly")}</p>
      <Feedback message={error} tone="error" />
      {!data && !error && <p role="status">{t("common.loading")}</p>}
      {data && (
        <div className="admin-document-preview">
          <LazyContent>
            {data.format === "empty" ? (
              <p className="subtle admin-document-empty">
                {t("admin.documentViewNoContent")}
              </p>
            ) : data.format === "rich_text" ? (
              <VersionPreview
                value={data.value}
                resolveAssetUrl={resolveAssetUrl}
              />
            ) : data.format === "markdown" ? (
              <MarkdownPreview
                value={data.markdown}
                resolveAssetUrl={resolveAssetUrl}
              />
            ) : (
              <SurfacePreview
                id={data.id}
                surface={data.surface}
                resolveAssetUrl={resolveAssetUrl}
              />
            )}
          </LazyContent>
        </div>
      )}
    </section>
  );
}

export function AdminDocumentView() {
  const { t } = useI18n();
  const [kind, setKind] = useState<Kind>("library");
  const [trail, setTrail] = useState<Row[]>([]);
  const [selected, setSelected] = useState<Row | null>(null);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  const [page, setPage] = useState<{
    path: string;
    result?: Page;
    error?: string;
  } | null>(null);
  const library = trail[0];
  const parent = trail.length > 1 ? trail.at(-1) : undefined;
  const cursor = cursors.at(-1);
  const params = new URLSearchParams({ kind: library ? "document" : kind });
  if (library) params.set("libraryId", library.id);
  if (parent) params.set("parentId", parent.id);
  if (query) params.set("q", query);
  if (cursor) params.set("cursor", cursor);
  const path = `${endpoint}?${params}`;
  useEffect(() => {
    const request = new AbortController();
    void api<Page>(path, "GET", undefined, request.signal)
      .then((result) => {
        if (!request.signal.aborted) setPage({ path, result });
      })
      .catch((failure) => {
        if (!request.signal.aborted) setPage({ path, error: failure.message });
      });
    return () => request.abort();
  }, [path]);

  function openDirectory(next: Row[]) {
    setTrail(next);
    setSearch("");
    setQuery("");
    setCursors([]);
  }

  if (selected)
    return (
      <DocumentPreview
        key={selected.id}
        row={selected}
        back={() => setSelected(null)}
      />
    );

  const current = page?.path === path ? page : null;
  return (
    <section className="admin-document-view">
      <div className="admin-document-toolbar">
        {library ? (
          <nav
            className="admin-document-path"
            aria-label={t("admin.documentView")}
          >
            <button
              type="button"
              className="quiet-button"
              onClick={() => openDirectory([])}
            >
              {t("nav.libraries")}
            </button>
            {trail.map((node, index) => (
              <button
                type="button"
                className="quiet-button"
                key={node.id}
                aria-current={index === trail.length - 1 ? "page" : undefined}
                onClick={() => openDirectory(trail.slice(0, index + 1))}
              >
                {node.title}
              </button>
            ))}
          </nav>
        ) : (
          <div className="platform-settings-tabs">
            {(["library", "document"] as const).map((tab) => (
              <button
                type="button"
                key={tab}
                className={tab === kind ? "active" : ""}
                aria-pressed={kind === tab}
                onClick={() => {
                  setKind(tab);
                  openDirectory([]);
                }}
              >
                {t(tab === "library" ? "nav.libraries" : "nav.documents")}
              </button>
            ))}
          </div>
        )}
        <form
          className="admin-document-search"
          onSubmit={(event) => {
            event.preventDefault();
            setQuery(search.trim());
            setCursors([]);
          }}
        >
          <input
            type="search"
            maxLength={160}
            aria-label={t("admin.documentViewSearch")}
            placeholder={t("admin.documentViewSearch")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <button
            type="submit"
            className="quiet-button admin-document-search-submit"
            aria-label={t("common.search")}
          >
            <Search size={17} />
          </button>
        </form>
      </div>
      {!current && (
        <p role="status" className="subtle">
          {t("common.loading")}
        </p>
      )}
      <Feedback message={current?.error ?? ""} tone="error" />
      {current?.result && (
        <>
          {current.result.items.length === 0 ? (
            <p className="subtle">{t("admin.documentViewEmpty")}</p>
          ) : (
            <ul className="admin-document-results">
              {current.result.items.map((row) => (
                <li key={row.id}>
                  <button
                    className="admin-document-result"
                    type="button"
                    onClick={() => {
                      if (row.kind === "library") openDirectory([row]);
                      else setSelected(row);
                    }}
                  >
                    {row.kind === "library" ? (
                      <BookOpen size={17} />
                    ) : (
                      <FileText size={17} />
                    )}
                    <span>
                      <strong>{row.title}</strong>
                      <small>
                        {[row.ownerName, !library && row.libraryTitle]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                  </button>
                  {!!library && row.hasChildren && (
                    <button
                      type="button"
                      className="quiet-button"
                      onClick={() => openDirectory([...trail, row])}
                    >
                      {t("permissionsUi.children")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="admin-document-pages">
            {!!cursors.length && (
              <button
                type="button"
                className="quiet-button"
                onClick={() => setCursors((list) => list.slice(0, -1))}
              >
                {t("admin.documentViewPrevious")}
              </button>
            )}
            {current.result.nextCursor && (
              <button
                type="button"
                className="quiet-button"
                onClick={() =>
                  setCursors([...cursors, current.result!.nextCursor!])
                }
              >
                {t("admin.documentViewNext")}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
