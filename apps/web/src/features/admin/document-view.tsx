import { lazy, useCallback, useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, Search } from "lucide-react";
import { htmlLang } from "@doca/i18n";
import type { EditorValue } from "@smartdoca/slate";
import type { SurfacePreviewData } from "@web/features/documents/surface-preview.js";
import { FileIcon } from "@web/features/documents/document-controls.js";
import { api, type Resource } from "@web/shared/api.js";
import { Feedback } from "@web/shared/components/feedback.js";
import { LazyContent } from "@web/shared/components/lazy-content.js";
import { useI18n } from "@web/shared/i18n.js";
import { listTime } from "@web/shared/utils/list-time.js";
import { splitTitleIcon } from "@web/shared/utils/resource-title.js";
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
  format: Resource["format"];
  updated_at: string;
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

function ResourceList({
  rows,
  showLocation,
  openResource,
  openChildren,
}: {
  rows: Row[];
  showLocation: boolean;
  openResource: (row: Row) => void;
  openChildren?: (row: Row) => void;
}) {
  const { t, locale } = useI18n();
  const now = Date.now();
  return (
    <div className="admin-document-list">
      <table
        className="admin-document-table"
        aria-label={t("admin.documentView")}
      >
        <thead>
          <tr>
            <th scope="col">{t("home.titleColumn")}</th>
            {showLocation && (
              <th scope="col" className="admin-document-location">
                {t("home.location")}
              </th>
            )}
            <th scope="col" className="admin-document-owner">
              {t("home.owner")}
            </th>
            <th scope="col" className="admin-document-modified">
              {t("home.modified")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td
                className="admin-document-list-empty"
                colSpan={showLocation ? 4 : 3}
              >
                {t("admin.documentViewEmpty")}
              </td>
            </tr>
          )}
          {rows.map((row) => {
            const location = row.libraryTitle ?? t("home.personalDoc");
            const updated = listTime(row.updated_at, now, locale);
            const timestamp = new Date(row.updated_at).toLocaleString(
              htmlLang(locale),
            );
            return (
              <tr
                key={row.id}
                className="admin-document-row"
                onClick={(event) => {
                  if (!(event.target as Element).closest("button"))
                    openResource(row);
                }}
              >
                <td className="admin-document-title">
                  <div className="admin-document-title-cell">
                    <button
                      type="button"
                      className="admin-document-result"
                      onClick={() => openResource(row)}
                    >
                      <FileIcon r={row} />
                      <span title={row.title}>
                        {splitTitleIcon(row.title).text}
                      </span>
                    </button>
                    {openChildren && row.hasChildren && (
                      <button
                        type="button"
                        className="admin-document-children"
                        onClick={() => openChildren(row)}
                      >
                        {t("permissionsUi.children")}
                        <ChevronRight size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <div className="admin-document-compact-details">
                    {showLocation && <span title={location}>{location}</span>}
                    {row.ownerName && (
                      <span title={row.ownerName}>{row.ownerName}</span>
                    )}
                    <time dateTime={row.updated_at} title={timestamp}>
                      {updated}
                    </time>
                  </div>
                </td>
                {showLocation && (
                  <td className="admin-document-location" title={location}>
                    {location}
                  </td>
                )}
                <td className="admin-document-owner" title={row.ownerName}>
                  {row.ownerName || "—"}
                </td>
                <td className="admin-document-modified">
                  <time dateTime={row.updated_at} title={timestamp}>
                    {updated}
                  </time>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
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
    <section className="admin-document-view admin-document-list-view">
      <div className="admin-document-toolbar">
        {library ? (
          <nav
            className="admin-document-path"
            aria-label={t("admin.documentView")}
          >
            <button type="button" onClick={() => openDirectory([])}>
              {t("nav.libraries")}
            </button>
            {trail.map((node, index) => (
              <div className="admin-document-path-segment" key={node.id}>
                <ChevronRight size={14} aria-hidden="true" />
                {index === trail.length - 1 ? (
                  <span aria-current="page" title={node.title}>
                    {node.title}
                  </span>
                ) : (
                  <button
                    type="button"
                    title={node.title}
                    onClick={() => openDirectory(trail.slice(0, index + 1))}
                  >
                    {node.title}
                  </button>
                )}
              </div>
            ))}
          </nav>
        ) : (
          <div
            className="home-tabs resource-filter-tabs admin-document-tabs"
            role="group"
            aria-label={t("home.type")}
          >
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
          className="search-field admin-document-search"
          onSubmit={(event) => {
            event.preventDefault();
            setQuery(search.trim());
            setCursors([]);
          }}
        >
          <button
            type="submit"
            className="admin-document-search-submit"
            aria-label={t("common.search")}
          >
            <Search size={16} aria-hidden="true" />
          </button>
          <input
            type="search"
            maxLength={160}
            aria-label={t("admin.documentViewSearch")}
            placeholder={t("admin.documentViewSearch")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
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
          <ResourceList
            rows={current.result.items}
            showLocation={!library && kind === "document"}
            openResource={(row) => {
              if (row.kind === "library") openDirectory([row]);
              else setSelected(row);
            }}
            openChildren={
              library ? (row) => openDirectory([...trail, row]) : undefined
            }
          />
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
