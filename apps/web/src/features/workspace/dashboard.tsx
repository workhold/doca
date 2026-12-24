import { ResourceAccessTag } from "@web/features/documents/resource-access-tag.js";
import { splitTitleIcon } from "@web/shared/utils/resource-title.js";
import { CollectionAction } from "@web/features/discovery/collection-action.js";
import { useDiscoveryPolicy } from "@web/features/discovery/use-discovery-policy.js";
import { readErrorMessage, readWorkspacePage } from "@web/shared/workspace-read.js";
import { useFitPane } from "./fit-pane.js";
import { useI18n } from "@web/shared/i18n.js";
import { useMenuFlipsUp } from "@web/shared/menu-flip.js";
import { htmlLang, type MessageKey } from "@doca/i18n";
import { Feedback } from "@web/shared/components/feedback.js";
import { Select } from "@web/shared/components/select.js";
import { DocumentAuthor } from "@web/features/documents/document-author.js";
import { CopyDocumentLink } from "@web/features/documents/copy-document-link.js";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  BookOpen,
  FileText,
  Plus,
  Search,
  FolderOpen,
  Trash2,
  MoreHorizontal,
  ChevronDown,
  ArrowUpDown,
  ArrowUpRight,
  Settings,
  Upload,
} from "lucide-react";
import {
  api,
  roleRank,
  type Page,
  type Resource,
  type Preferences,
} from "@web/shared/api.js";
import { GlobalSearch } from "@web/features/search/search.js";
export { GlobalSearch } from "@web/features/search/search.js";
import { FileIcon, TypeFilter } from "@web/features/documents/document-controls.js";
import { applyReactionChange, DocumentReactionButtons, type ReactionChange } from "@web/features/documents/document-reactions.js";
import { CoverDialog, ResourceActionDialog } from "@web/features/documents/uploads.js";
import { Dialog } from "@web/features/documents/dialogs.js";
import { assetUrl } from "@web/shared/api.js";
import { librarySettingsUrl } from "@web/features/documents/library.js";
import { listTime } from "@web/shared/utils/list-time.js";
import { navigateBackOr } from "@web/shared/utils/back-navigation.js";
import { EmptyTrash, FileTrash, TrashPreview } from "@web/features/trash/trash.js";

const empty: Page = { items: [], total: 0, nextCursor: null };
const documentTypeKeys: Record<Resource["format"], MessageKey> = {
  rich_text: "shell.type.rich",
  markdown: "shell.type.markdown",
  spreadsheet: "shell.type.sheet",
  canvas: "shell.type.canvas",
  presentation: "shell.type.slides",
};
function recentGroup(value?: string | null) {
  if (!value) return "earlier";
  const visited = new Date(value);
  if (Number.isNaN(visited.getTime())) return "earlier";
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = new Date(
    visited.getFullYear(),
    visited.getMonth(),
    visited.getDate(),
  );
  const difference = Math.round(
    (today.getTime() - day.getTime()) / 86_400_000,
  );
  if (difference <= 0) return "today";
  if (difference === 1) return "yesterday";
  if (difference <= 7) return "last7Days";
  if (difference <= 30) return "last30Days";
  return "earlier";
}
/** A list row's "…" menu; it opens upwards when the list has no room below the row. */
function RowMenu({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useMenuFlipsUp(ref);
  return (
    <details className="menu" ref={ref}>
      <summary aria-label={label}><MoreHorizontal size={16}/></summary>
      <div className="menu-items">{children}</div>
    </details>
  );
}

export function Dashboard({
  section,
  refresh,
  preferences,
  create,
  upload,
  changed,
  currentUserId,
}: {
  section: string;
  refresh: number;
  preferences?: Preferences;
  create: (kind: "document" | "library", anchor: HTMLElement) => void;
  upload: (anchor: HTMLElement) => void;
  changed: () => void;
  currentUserId?: string;
}) {
  const { locale, t } = useI18n();
  const date = (value?: string | null) => listTime(value, Date.now(), locale);
  const libraries = section === "libraries";
  const trash = section === "trash";
  const mine = section === "mine";
  const kind = libraries ? "library" : "document";
  const defaultTab = libraries ? "libraries" : "recent";
  const [selectedTab, setTab] = useState(defaultTab),
    [format, setFormat] = useState(""),
    [source, setSource] = useState(""),
    [titleQuery, setTitleQuery] = useState(""),
    [searchOpen, setSearchOpen] = useState(false),
    [sort, setSort] = useState(section === "libraries" ? "updated_at" : "visited_at"),
    [order, setOrder] = useState("desc"),
    [data, setData] = useState<Page>(empty),
    [listFailure, setListFailure] = useState<{ message: string; more: boolean } | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [operation, setOperation] = useState<{
      resource: Resource;
      action: "rename" | "trash" | "restore" | "cover";
    } | null>(null),
    [localRefresh, setLocalRefresh] = useState(0),
    [preview, setPreview] = useState<Resource | null>(null),
    [purgeTarget, setPurgeTarget] = useState<Resource | null>(null),
    [purgeBusy, setPurgeBusy] = useState(false);
  const policy = useDiscoveryPolicy(
    !!currentUserId && (section === "documents" || libraries),
  );
  const mode = policy?.publicModes[kind];
  const discoverable = mode === "discover" || mode === "search";
  const tab = selectedTab === "discover" && !discoverable ? defaultTab : selectedTab;
  const discover = tab === "discover";
  const activeDiscoveryPolicy = discover ? policy : null;
  const listSort = discover ? "updated_at" : sort;
  const scope = libraries
      ? tab
      : trash
        ? "trash"
        : mine
          ? "mine"
          : tab === "favorite-libraries"
            ? "favorites"
            : tab;
  const libraryCards = libraries;
  const [loadedQuery, setLoadedQuery] = useState("");
  useEffect(() => {
    if (selectedTab !== tab) {
      setTab(tab);
      setTitleQuery("");
    }
  }, [selectedTab, tab]);
  useEffect(() => {
    if (preferences) {
      setSort(tab === "recent" ? "visited_at" : preferences.default_sort);
      setOrder(preferences.sort_order);
    }
  }, [preferences?.default_sort, preferences?.sort_order, tab]);
  const query = new URLSearchParams({
    scope,
    sort: listSort,
    order: discover ? "desc" : order,
    ...(!trash ? { kind } : {}),
    ...(!libraryCards && format ? { format } : {}),
    ...(!libraryCards && !trash && !discover && source ? { location: source } : {}),
    ...(discover && titleQuery.trim() ? { q: titleQuery.trim() } : {}),
  }).toString();
  const activeQuery = useRef(query);
  const listRequest = useRef<AbortController | null>(null);
  activeQuery.current = query;
  useEffect(() => {
    const c = new AbortController();
    listRequest.current = c;
    setLoading(true);
    setListFailure(null);
    const timer = setTimeout(() => {
      void readWorkspacePage<Page>("/resources?" + query, c.signal)
        .then((d) => {
          if (!c.signal.aborted) {
            setData(d);
            setLoadedQuery(query);
          }
        })
        .catch((e) => {
          if (!c.signal.aborted) setListFailure({ message: readErrorMessage(e, t), more: false });
        })
        .finally(() => {
          if (!c.signal.aborted) setLoading(false);
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [query, refresh, localRefresh, activeDiscoveryPolicy]);
  useEffect(() => {
    const onReaction = (event: Event) => {
      const change = (event as CustomEvent<ReactionChange>).detail;
      if (!change?.id) return;
      // Reaction events do not carry location metadata. Requery filtered lists
      // instead of inserting an item whose source has not been checked.
      if ((source || format) && change.resource &&
          ((scope === "favorites" && change.favorite) || (scope === "pins" && change.pinned)))
        setLocalRefresh((value) => value + 1);
      const drop =
        (scope === "favorites" && change.favorite === false) ||
        (scope === "pins" && change.pinned === false);
      setData((old) => {
        const present = old.items.some((item) => item.id === change.id);
        if (drop && present)
          return {
            ...old,
            total: old.total === null ? null : Math.max(0, old.total - 1),
            items: old.items.filter((item) => item.id !== change.id),
          };
        if (
          !present &&
          change.resource &&
          !source && !format &&
          ((scope === "favorites" && change.favorite) || (scope === "pins" && change.pinned))
        )
          return {
            ...old,
            total: old.total === null ? null : old.total + 1,
            items: [{ ...change.resource } as Resource, ...old.items],
          };
        return {
          ...old,
          items: applyReactionChange(old.items, change),
        };
      });
    };
    window.addEventListener("resource-reaction", onReaction);
    return () => window.removeEventListener("resource-reaction", onReaction);
  }, [scope, source, format]);
  async function mutate(r: Resource, action: "rename" | "trash" | "restore") {
    document
      .querySelectorAll<HTMLDetailsElement>("details.menu[open]")
      .forEach((x) => (x.open = false));
    setOperation({ resource: r, action });
  }
  async function more() {
    const signal = listRequest.current?.signal;
    if (loading || loadedQuery !== query || data.nextCursor == null || !signal || signal.aborted) return;
    setListFailure(null);
    setLoading(true);
    try {
      const page = "&cursor=" + encodeURIComponent(data.nextCursor);
      const p = await readWorkspacePage<Page>("/resources?" + query + page, signal);
      if (signal.aborted || activeQuery.current !== query) return;
      setData((old) => ({
        ...p,
        total: p.total ?? old.total,
        items: [...old.items, ...p.items],
      }));
    } catch (e) {
      if (!signal.aborted && activeQuery.current === query)
        setListFailure({ message: readErrorMessage(e, t), more: true });
    } finally {
      if (!signal.aborted && activeQuery.current === query) setLoading(false);
    }
  }
  const heading = libraries
    ? t("home.libraries")
    : trash
      ? t("nav.trash")
      : mine
        ? t("home.mine")
        : t("home.title");
  const home = !libraries && !trash && !mine;
  const compact = useFitPane();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const resultsMatchQuery = loadedQuery === query;
  const hasMore = resultsMatchQuery && data.nextCursor != null;
  const retry = listFailure && (
    <div className="dashboard-read-error" role="alert">
      <span>{listFailure.message}</span>
      <button
        type="button"
        className="load-more"
        onClick={() => listFailure.more ? void more() : setLocalRefresh(n => n + 1)}
      >
        {t("shell.retry")}
      </button>
    </div>
  );
  const collapseFilters = compact && home && !discover;
  const filterCount = Number(!!source) + Number(!!format)
    + Number(sort !== (tab === "recent" ? "visited_at" : preferences?.default_sort ?? "updated_at"))
    + Number(order !== (preferences?.sort_order ?? "desc"));
  const itemCount = resultsMatchQuery && (
    <span className="subtle">
      {data.total === null
        ? t(hasMore ? "home.loadedMore" : "home.loadedCount", { count: data.items.length })
        : t("home.itemCount", { count: data.total })}
    </span>
  );
  const tabs: (readonly [string, MessageKey])[] = [
    [defaultTab, libraries ? "workspace.all" : compact ? "search.recent" : "home.tab.recent"],
    ["owned", libraries ? "workspace.myLibraries" : "home.tab.owned"],
    ["shared", libraries ? "workspace.sharedLibraries" : "workspace.collaborating"],
    ...(discoverable ? [["discover", "workspace.publicResourcesTab"] as const] : []),
    ["favorites", compact ? "home.compact.favorites" : "workspace.favorites"],
    ["collected", libraries ? "workspace.collectedLibraries" : compact ? "home.compact.collections" : "workspace.myCollections"],
  ];
  const tableHeader = (
    <div className="document-table-head">
      <span>{t("home.titleColumn")}</span>
      <span className="table-access">{t("resourceAccess.column")}</span>
      <span className="table-type">{t("home.type")}</span>
      <span className="table-location">{t("home.location")}</span>
      <span className="table-owner">{t("home.owner")}</span>
      {discover ? (
        <span>{t("home.modified")}</span>
      ) : (
        <button
          onClick={() =>
            setSort(sort === "visited_at" ? "updated_at" : "visited_at")
          }
        >
          {sort === "visited_at" ? t("home.visited") : t("home.modified")}
        </button>
      )}
      <span />
    </div>
  );
  return (
    <section
      className={`dashboard${trash ? " dashboard-trash" : ""}${home ? " dashboard-home" : ""}${libraries ? " dashboard-libraries" : ""}`}
    >
      {preview && (
        <TrashPreview resource={preview} close={() => setPreview(null)} />
      )}
      {purgeTarget && (
        <Dialog
          title={t("common.delete")}
          close={() => {
            if (!purgeBusy) setPurgeTarget(null);
          }}
          className="modal-compact"
        >
          <p className="warning">
            {t("home.purgeBody", { title: purgeTarget.title })}
          </p>
          <Feedback message={error} tone="error" />
          <footer>
            <button
              type="button"
              disabled={purgeBusy}
              onClick={() => setPurgeTarget(null)}
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className="danger"
              disabled={purgeBusy}
              onClick={async () => {
                setPurgeBusy(true);
                setError("");
                try {
                  await api(`/resources/${purgeTarget.id}/purge`, "POST", {
                    version: purgeTarget.version,
                  });
                  setPurgeTarget(null);
                  setLocalRefresh((n) => n + 1);
                  changed();
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setPurgeBusy(false);
                }
              }}
            >
              {purgeBusy ? t("home.purging") : t("common.delete")}
            </button>
          </footer>
        </Dialog>
      )}
      {searchOpen && (
        <GlobalSearch
          close={() => setSearchOpen(false)}
          initialLocation="library"
        />
      )}
      {operation &&
        (operation.action === "cover" ? (
          <CoverDialog
            resource={operation.resource}
            close={() => setOperation(null)}
            saved={() => {
              setLocalRefresh((n) => n + 1);
              changed();
            }}
          />
        ) : (
          <ResourceActionDialog
            resource={operation.resource}
            action={operation.action}
            close={() => setOperation(null)}
            saved={() => {
              setLocalRefresh((n) => n + 1);
              changed();
            }}
          />
        ))}
      {!trash && (
        <div className={`quick-actions${libraries ? " library-quick-actions" : ""}`}>
          <button
            onClick={(event) => create(libraries ? "library" : "document", event.currentTarget)}
          >
            <span className="quick-icon">
              <Plus size={23} />
            </span>
            <span>
              <strong>{libraries ? t("home.newLibrary") : t("home.newDocument")}</strong>
              <small>
                {libraries ? t("home.newLibraryHint") : t("home.newDocumentHint")}
              </small>
            </span>
            <ArrowUpRight size={17} />
          </button>
          {!libraries && (
            <button onClick={(event) => upload(event.currentTarget)}>
              <span className="quick-icon"><Upload size={22} /></span>
              <span>
                <strong>{t("create.importLocal")}</strong>
                <small>{t("home.uploadHint")}</small>
              </span>
              <ArrowUpRight size={17} />
            </button>
          )}
          <button
            onClick={(event) =>
              libraries ? navigateBackOr("/documents") : create("library", event.currentTarget)
            }
          >
            <span className="quick-icon green">
              <BookOpen size={22} />
            </span>
            <span>
              <strong>{libraries ? t("workspace.backDocuments") : t("home.createLibrary")}</strong>
              <small>
                {libraries
                  ? t("home.backWorkspaceHint")
                  : t("home.createLibraryHint")}
              </small>
            </span>
            <ArrowUpRight size={17} />
          </button>

        </div>
      )}
      <div className="dashboard-controls">
        {!trash && !mine && (
          <div className="home-tabs" role="tablist" aria-label={t("home.tabs")}>
            {tabs.map(([key, label]) => (
              <button
                key={key}
                role="tab"
                aria-selected={tab === key}
                className={tab === key ? "active" : ""}
                onClick={() => {
                  setTab(key);
                  if (key !== "discover") setTitleQuery("");
                  if (key === "recent") setSort("visited_at");
                }}
              >
                {t(label)}
              </button>
            ))}
          </div>
        )}
        {collapseFilters && (
          <div className="compact-filter-summary">
            {itemCount}
            <button className="compact-filter-toggle" type="button" aria-expanded={filtersOpen}
              aria-controls="document-list-filters" onClick={() => setFiltersOpen(open => !open)}>
              {t("home.compact.filters")}
              {filterCount > 0 && <strong>{filterCount}</strong>}
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          </div>
        )}
        <div className="dashboard-toolbar" id="document-list-filters" hidden={collapseFilters && !filtersOpen}>
          {!collapseFilters && (libraries && !discover
            ? resultsMatchQuery && <h2>{t("home.allLibraries")} <small>{data.total}</small></h2>
            : itemCount)}
          <div className="grow" />
          {trash && (
            <EmptyTrash
              done={() => {
                setLocalRefresh((n) => n + 1);
                changed();
              }}
            />
          )}
          {discover && (
            <label className="search-field">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                aria-label={t("discovery.search")}
                placeholder={t("discovery.search")}
                maxLength={160}
                value={titleQuery}
                onChange={(event) => setTitleQuery(event.target.value)}
              />
            </label>
          )}
          {libraries && !discover && (
            <button
              className="library-search-button"
              onClick={() => setSearchOpen(true)}
            >
              <Search size={16} />
              {t("home.searchLibraries")}
            </button>
          )}
          {!libraryCards && !trash && !discover && (
            <Select aria-label={t("home.source")} value={source}
              onChange={(event) => setSource(event.target.value)}>
              <option value="">{t("home.allSources")}</option>
              <option value="library">{t("home.libraries")}</option>
              <option value="personal">{t("home.personalDoc")}</option>
            </Select>
          )}
          {!libraryCards && <TypeFilter value={format} change={setFormat} />}
          {!discover && (
            <>
              <label className="sort-select">
                <ArrowUpDown size={15} />
                <Select
                  aria-label={t("home.sortField")}
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                >
                  <option value="visited_at">{t("settings.sort.visited")}</option>
                  <option value="created_at">{t("home.created")}</option>
                  <option value="updated_at">{t("home.modified")}</option>
                </Select>
              </label>
              <Select
                aria-label={t("home.sortOrder")}
                value={order}
                onChange={(e) => setOrder(e.target.value)}
              >
                <option value="desc">{t("settings.order.newest")}</option>
                <option value="asc">{t("settings.order.oldest")}</option>
              </Select>
            </>
          )}
        </div>
        {home && !libraryCards && tableHeader}
      </div>
        {error && <Feedback message={error} tone="error" />}
      {trash && <FileTrash />}
      <div className="dashboard-results" key={scope + format} aria-busy={loading}>
        {!listFailure?.more && retry}
        {!resultsMatchQuery || (!data.items.length && (loading || listFailure)) ? (
          !listFailure && <div className="empty" role="status">{t("common.loading")}</div>
        ) : !data.items.length ? (
          <div className="empty">
            <FolderOpen size={38} />
            <h3>
              {discover
                ? t("discovery.empty")
                : scope === "recent"
                  ? t("home.emptyRecent")
                  : libraries
                    ? t("home.emptyLibrary")
                    : t("home.empty")}
            </h3>
            {!discover && (
              <p>
                {scope === "recent"
                  ? t("home.emptyRecentHint")
                  : t("home.emptyHint")}
              </p>
            )}
          </div>
        ) : libraryCards ? (
          <div className="library-grid">
            {data.items.map((r, i) => (
              <article className="library-card" key={r.id}>
                <button
                  className={
                    "library-cover cover-" +
                    (i % 4) +
                    (r.cover_asset_id ? " has-image" : "")
                  }
                  onClick={() => {
                    location.hash = "/r/" + r.id;
                  }}
                >
                  {r.cover_asset_id && (
                    <img
                      className="library-cover-image"
                      src={assetUrl(r.cover_asset_id)}
                      alt=""
                    />
                  )}
                  {splitTitleIcon(r.title).icon ? (
                    <span className="library-title-emoji" aria-hidden="true">{splitTitleIcon(r.title).icon}</span>
                  ) : <BookOpen size={30} />}
                  <strong title={r.title}>{splitTitleIcon(r.title).text}</strong>
                  <span>
                    {t("home.libraries")}
                    {r.owner_id && (
                      <>
                        {" · "}
                        <DocumentAuthor
                          id={r.owner_id}
                          name={r.ownerName}
                          currentUserId={currentUserId}
                        />
                      </>
                    )}
                  </span>
                </button>
                <div className="library-card-footer">
                  <small>{t("common.updatedAt", { date: date(r.updated_at) })}</small>
                  <DocumentReactionButtons resource={r} size={14} onError={setError} />
                  {(r.is_public || r.collected) && <CollectionAction id={r.id} kind="library" collected={!!r.collected} changed={()=>setLocalRefresh(n=>n+1)} onError={setError}/> }
                  <a
                    className="icon"
                    aria-label={t("home.settingsFor", { title: r.title })}
                    href={librarySettingsUrl(r.id)}
                  >
                    <Settings size={18} />
                  </a>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="document-table">
            {!home && tableHeader}
            {data.items.map((r, index) => {
              const group = recentGroup(r.visited_at);
              const previous = recentGroup(data.items[index - 1]?.visited_at);
              const grouped = scope === "recent" && sort === "visited_at";
              return (
                <Fragment key={r.id}>
                  {grouped && (index === 0 || group !== previous) && (
                    <div className="document-time-group">
                      {t(`home.recent.${group}` as Parameters<typeof t>[0])}
                    </div>
                  )}
                  <div
                className="document-table-row"
                onClick={(e) => {
                  if (
                    (e.target as HTMLElement).closest(
                      "button,a,input,select,summary,details,[role=button]",
                    )
                  )
                    return;
                  if (trash) setPreview(r);
                  else location.hash = "/r/" + r.id;
                }}
              >
                <div className="table-title-cell">
                  <button
                    className="table-title"
                    onClick={() => {
                      if (trash) setPreview(r);
                      else location.hash = "/r/" + r.id;
                    }}
                  >
                    <FileIcon r={r} />
                    <span className="resource-title-text" title={r.title}>{splitTitleIcon(r.title).text}</span>
                  </button>
                  {!trash && r.kind === "document" && (
                    <span className="table-row-actions">
                      {home && !compact && <DocumentReactionButtons resource={r} size={14} onError={setError} />}
                      {home && r.collected && <small className="collection-badge">{t("workspace.saved")}</small>}
                      <RowMenu label={t("workspace.more")}>
                        {compact && home && <>
                          <DocumentReactionButtons resource={r} menu onError={setError} />
                          <a href={`#/r/${r.id}`} target="_blank" rel="noopener noreferrer">
                            <ArrowUpRight size={14} />{t("home.compact.openTab")}
                          </a>
                        </>}
                        <CopyDocumentLink documentId={r.id} iconSize={14} />
                        {home && (r.is_public || r.collected) && <CollectionAction id={r.id} kind={r.kind} collected={!!r.collected} changed={()=>setLocalRefresh(n=>n+1)} onError={setError}/>}
                        {home && r.role === "owner" && <button onClick={()=>void mutate(r,"trash")}><Trash2 size={14}/>{t("common.delete")}</button>}
                      </RowMenu>
                    </span>
                  )}
                </div>
                <span className="table-access">{r.kind === "document" && <ResourceAccessTag state={r.access_state} />}</span>
                <span className="table-type">
                  {t(r.kind === "library" ? "home.libraries" : documentTypeKeys[r.format])}
                </span>
                <span
                  className={`table-location ${r.inLibrary || r.library_id || r.kind === "library" ? "in-library" : "personal"}`}
                  title={
                    r.libraryName ?? (r.inLibrary ? t("home.libraryDoc") : t("home.personalDoc"))
                  }
                >
                  {r.inLibrary || r.library_id || r.kind === "library" ? (
                    <BookOpen size={14} />
                  ) : (
                    <FileText size={14} />
                  )}
                  <span>
                    {r.libraryName ??
                      (r.kind === "library"
                        ? t("home.libraries")
                        : r.inLibrary || r.library_id
                          ? t("home.libraryDoc")
                          : t("home.personalDoc"))}{" "}
                  </span>
                </span>
                <span className="table-owner">
                  {r.owner_id && (
                    <DocumentAuthor
                      id={r.owner_id}
                      name={r.ownerName}
                      currentUserId={currentUserId}
                    />
                  )}
                </span>
                <time
                  title={
                        (listSort === "visited_at" ? r.visited_at : r.updated_at)
                      ? new Date(
                              (listSort === "visited_at"
                            ? r.visited_at
                            : r.updated_at)!,
                        ).toLocaleString(htmlLang(locale))
                      : undefined
                  }
                >
                    {date(listSort === "visited_at" ? r.visited_at : r.updated_at)}
                </time>
                {trash ? (
                  <div className="trash-row-actions">
                    <button
                      type="button"
                      onClick={() => void mutate(r, "restore")}
                    >
                      {t("common.restore")}
                    </button>
                    {roleRank(r.role) >= 5 && (
                      <button
                        type="button"
                        className="danger"
                        onClick={() => setPurgeTarget(r)}
                      >
                        {t("common.delete")}
                      </button>
                    )}
                  </div>
                ) : compact && home ? null : (
                  <button
                    className="icon"
                    aria-label={t("home.openNamed", { title: r.title })}
                    onClick={() => {
                      location.hash = "/r/" + r.id;
                    }}
                  >
                    <ArrowUpRight size={16} />
                  </button>
                )}
                  </div>
                </Fragment>
              );
            })}
          </div>
        )}
        {listFailure?.more && retry}
        {hasMore && !listFailure && (
          <button
            className="load-more"
            disabled={loading}
            onClick={() => void more()}
          >
            {t("common.more")}
          </button>
        )}
      </div>
    </section>
  );
}
