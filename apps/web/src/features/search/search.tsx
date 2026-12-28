import { splitTitleIcon } from "@web/shared/utils/resource-title.js";
import { projectedTitle } from "@core/modules/discovery/chunk-heading.js";
import { openSearchDocument, openSearchTarget } from "./document-search-navigation.js";
import { SearchSummary } from "./search-summary.js";
import { searchableSources, contentQuerySources } from "./content-search.js";
import type { ContentItem, ContentSourceDescriptor } from "@smartdoca/plugin-sdk/content";
import { htmlLang } from "@doca/i18n";
import { useEffect, useId, useRef, useState } from "react";
import { UserBadge } from "@web/shared/components/user-badge.js";
import { Search, ArrowUpRight, Folder, SlidersHorizontal, Sparkles, X } from "lucide-react";
import { SearchOwnerFilter, type SearchOwner } from "@web/features/search/search-owner-filter.js";
import { api, assetUrl, fileUrl, type FileItem, type Page, type Resource } from "@web/shared/api.js";
import { Dialog } from "@web/features/documents/dialogs.js";
import { Select } from "antd";
import { FileIcon } from "@web/features/documents/document-controls.js";
import { searchResultLayout } from "@core/modules/discovery/search-intent.js";
import { searchMatchLabel, semanticSearchHint } from "@core/modules/discovery/search-presentation.js";
import { FileGlyph, type FileLocation } from "@web/features/files/files.js";
import { readErrorMessage, readWorkspacePage } from "@web/shared/workspace-read.js";
import { useI18n } from "@web/shared/i18n.js";
import type { MessageKey } from "@doca/i18n";
import "@web/features/search/search.css";

const searchPopupContainer = (trigger: HTMLElement) =>
  trigger.closest<HTMLElement>(".ant-popover") ?? document.body;
type ChunkHit = { matchedAnchor?: string; matchedHeading?: string };
function matchedSection(hit: ChunkHit, title: string) {
  if (!hit.matchedAnchor) return null;
  try {
    const { heading, ordinal } = JSON.parse(hit.matchedAnchor);
    if (typeof heading !== "string" || heading !== hit.matchedHeading ||
        !Number.isInteger(ordinal) || ordinal < 0 || ordinal >= 40) return null;
    // A projection without a section heading uses the title. Titles are
    // outside the editor body, so never issue a find request for that label.
    return { heading: projectedTitle(title) === heading ? "" : heading, ordinal };
  } catch {
    return null;
  }
}

function MatchLabel({ section }: { section: ReturnType<typeof matchedSection> }) {
  const { t } = useI18n();
  if (!section) return null;
  return (
    <span className="search-hit-section">
      {t("search.passage", { number: section.ordinal + 1 })}
      {section.heading && <> · {section.heading}</>}
    </span>
  );
}

type SearchPage = Omit<Page, "items"> & {
  items: (Resource & ChunkHit & {
    summary?: string;
    summaryMatches?: SearchMatch[];
    titleMatches?: SearchMatch[];
  })[];
  notice?: string;
  engine?: string;
  mode?: string;
  nextOffset?: number | null;
};
type FileSearchPage = { items: FileSearchResult[]; mode?: string; notice?: string };
type SearchMatch = { start: number; length: number };
type FileSearchResult = ChunkHit & {
  storageObjectId: string;
  id: string;
  name: string;
  mime: string;
  size: number;
  parentType: string;
  parentId: string;
  updatedAt: string;
  description?: string | null;
  locations: Array<{ id: string; name: string; parentType: string; parentId: string; navigation: FileLocation[]; sharedRoot?: { id: string; name: string } | null }>;
};

function fileLocationHash(location: FileSearchResult["locations"][number]) {
  if (location.parentType === "document") {
    return `#/r/${location.parentId}`;
  }
  const path = encodeURIComponent(JSON.stringify(location.navigation));
  const base = location.sharedRoot ? `/shared-files/${location.sharedRoot.id}?name=${encodeURIComponent(location.sharedRoot.name)}&` : "/files?";
  return `#${base}path=${path}&focus=${encodeURIComponent(location.id)}`;
}

function SearchDocumentIcon({ resource }: { resource: Resource }) {
  if (splitTitleIcon(resource.title).icon) return <FileIcon r={resource} />;
  if (resource.cover_asset_id) return <span className="search-document-cover"><img src={assetUrl(resource.cover_asset_id)} alt="" loading="lazy" /></span>;
  return <FileIcon r={resource} />;
}
function MatchedTitle({ title, matches = [] }: { title: string; matches?: SearchMatch[] }) {
  const { text } = splitTitleIcon(title), offset = title.length - text.length;
  return <MatchedText text={text} matches={matches.filter(match => match.start + match.length > offset).map(match => ({ start: Math.max(0, match.start - offset), length: match.start + match.length - Math.max(offset, match.start) }))} />;
}
function MatchedText({
  text,
  matches = [],
}: {
  text: string;
  matches?: SearchMatch[];
}) {
  const parts = [];
  let cursor = 0;
  for (const match of matches) {
    if (
      !Number.isInteger(match.start) ||
      !Number.isInteger(match.length) ||
      match.start < cursor ||
      match.length <= 0 ||
      match.start + match.length > text.length
    )
      continue;
    parts.push(text.slice(cursor, match.start));
    parts.push(
      <mark key={match.start}>
        {text.slice(match.start, match.start + match.length)}
      </mark>,
    );
    cursor = match.start + match.length;
  }
  parts.push(text.slice(cursor));
  return <>{parts}</>;
}
function fileAsGlyph(file: FileSearchResult): FileItem {
  return {
    id: file.id,
    name: file.name,
    mime: file.mime,
    size: file.size,
    locked: false,
    version: 1,
    created_at: file.updatedAt,
    updated_at: file.updatedAt,
    ai_description: file.description ?? null,
    ai_status: file.description ? "ready" : "skipped",
    preview_url: fileUrl(file.id),
  };
}

function documentIdsOf(file: FileSearchResult) {
  return file.locations
    .filter((location) => location.parentType === "document")
    .map((location) => location.parentId);
}
function CompactResultText({ text, query }: { text: string; query: string }) {
  const normalized = query.trim().toLocaleLowerCase();
  const terms = [...new Set([normalized, ...normalized.split(/[\s,，。！？、]+/u)].filter(Boolean))].sort((a, b) => b.length - a.length);
  const lower = text.toLocaleLowerCase();
  const hit = terms.map((term) => lower.indexOf(term)).filter((index) => index >= 0).sort((a, b) => a - b)[0] ?? -1;
  const max = 128;
  const start = hit < 0 ? 0 : Math.max(0, hit - 36);
  const core = text.slice(start, start + max);
  const excerpt = `${start ? "…" : ""}${core}${start + max < text.length ? "…" : ""}`;
  const matches: SearchMatch[] = [];
  const excerptLower = excerpt.toLocaleLowerCase();
  for (const term of terms) {
    let offset = 0;
    while (term && (offset = excerptLower.indexOf(term, offset)) >= 0) {
      if (!matches.some((match) => offset < match.start + match.length && offset + term.length > match.start)) matches.push({ start: offset, length: term.length });
      offset += term.length;
    }
  }
  matches.sort((a, b) => a.start - b.start);
  return <MatchedText text={excerpt} matches={matches} />;
}
function readSearchPage<T>(path: string, signal: AbortSignal, aiSearch: boolean) {
  return aiSearch ? api<T>(path, "GET", undefined, signal) : readWorkspacePage<T>(path, signal);
}

const empty: SearchPage = { items: [], total: 0, nextOffset: null };
type SearchPanelProps = {
  initialLibraryIds?: string[];
  initialLocation?: "all" | "personal" | "library";
  initialQuery?: string;
  select: (resource: Resource, query: string) => void;
  compact?: boolean;
  allowSummary?: boolean;
  onNavigate?: () => void;
};

export function GlobalSearch({
  close,
  select,
  ...props
}: Omit<SearchPanelProps, "select" | "compact" | "onNavigate" | "allowSummary"> & {
  close: () => void;
  select?: (resource: Resource) => void;
}) {
  const { t } = useI18n();
  const [allowSummary, setAllowSummary] = useState(false);
  useEffect(() => {
    if (select) return;
    const controller = new AbortController();
    void api<{ enabled: boolean }>("/rag/query/status", "GET", undefined, controller.signal)
      .then(({ enabled }) => { if (!controller.signal.aborted) setAllowSummary(enabled); })
      .catch(() => { /* Ordinary search remains available when AI status cannot be read. */ });
    return () => controller.abort();
  }, [select]);
  return (
    <Dialog title={t("search.title")} close={close} className="search-dialog">
      <SearchPanel
        {...props}
        onNavigate={close}
        allowSummary={!select && allowSummary}
        select={(resource, query) => {
          if (select) select(resource);
          else openSearchDocument(resource, query);
          close();
        }}
      />
    </Dialog>
  );
}

// The global dialog and AI reference popover share search, filters and pagination.
export function SearchPanel({
  initialLibraryIds = [],
  initialLocation = "all",
  initialQuery = "",
  select,
  compact = false,
  allowSummary = false,
  onNavigate,
}: SearchPanelProps) {
  const { t, locale } = useI18n();
  const [publicDiscovery, setPublicDiscovery] = useState(false);
  useEffect(() => {
    void api<{ publicModes: Record<string,string> }>("/discovery/policy")
      .then((p) => setPublicDiscovery(Object.values(p.publicModes).includes("search")))
      .catch(() => {});
  }, []);
  const [q, setQ] = useState(initialQuery),
    [aiSearch, setAiSearch] = useState(false),
    [submitted, setSubmitted] = useState(""),
    [searchAttempt, setSearchAttempt] = useState(0),
    [contentMode, setContentMode] = useState<"all" | "documents" | "files">("all"),
    [format, setFormat] = useState(""),
    [scope, setScope] = useState("all"),
    [location, setLocation] = useState(
      initialLibraryIds.length ? "library" : initialLocation,
    ),
    [libraryIds, setLibraryIds] = useState(initialLibraryIds),
    [owners, setOwners] = useState<SearchOwner[]>([]),
    [visitedDays, setVisitedDays] = useState(0),
    [likedOnly, setLikedOnly] = useState(false),
    [favoritesOnly, setFavoritesOnly] = useState(false),
    [filtersOpen, setFiltersOpen] = useState(false),
    [libraries, setLibraries] = useState<Resource[]>([]),
    [libraryError, setLibraryError] = useState(""),
    [librariesLoading, setLibrariesLoading] = useState(true),
    [libraryRetry, setLibraryRetry] = useState(0),
    [data, setData] = useState<SearchPage>(empty),
    [filePage, setFilePage] = useState<FileSearchPage>({ items: [] }),
    [documentError, setDocumentError] = useState(""),
    [fileError, setFileError] = useState(""),
    [filesLoading, setFilesLoading] = useState(false),
    [readinessHint, setReadinessHint] = useState<MessageKey | null>("common.loading"),
    [statusAttempt, setStatusAttempt] = useState(0),
    [documentsLoading, setDocumentsLoading] = useState(false);
  const fileResults = filePage.items;
  const hintId = useId();
  useEffect(() => {
    const controller = new AbortController();
    setReadinessHint("common.loading");
    void semanticSearchHint(() =>
      readWorkspacePage<{ status: string }>("/search/status", controller.signal),
    ).then(hint => {
      if (!controller.signal.aborted) setReadinessHint(hint);
    });
    return () => controller.abort();
  }, [statusAttempt]);
  const [contentResults, setContentResults] = useState<ContentItem[]>([]);
  const [contentSearchError, setContentSearchError] = useState("");
  const [contentSources, setContentSources] = useState<ContentSourceDescriptor[]>([]);
  const [contentCatalogError, setContentCatalogError] = useState("");
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [contentLoading, setContentLoading] = useState(false);
  const searchLoading = documentsLoading || filesLoading || contentLoading;
  useEffect(() => {
    if (compact) return;
    const controller = new AbortController();
    setContentCatalogError("");
    void api<{ items: ContentSourceDescriptor[] }>("/content/sources?purpose=search", "GET", undefined, controller.signal)
      .then(catalog => {
        if (!controller.signal.aborted) {
          const sources = searchableSources(catalog.items);
          setContentSources(sources);
          setSelectedSourceId(current => sources.some(source => source.id === current) ? current : null);
        }
      })
      .catch(() => { if (!controller.signal.aborted) setContentCatalogError(t("content.searchUnavailable")); });
    return () => controller.abort();
  }, [compact, searchAttempt, t]);
  const filtersId = useId();
  const resultList = useRef<HTMLDivElement>(null);
  const typeButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const types: { value: string; label: string; sourceId?: string }[] = [
    { value: "all", label: t("search.type.all") },
    { value: "documents", label: t("workspace.kind.document") },
    { value: "files", label: t("search.type.files") },
    ...contentSources.map(source => ({ value: `source:${source.id}`, sourceId: source.id, label: locale === "zh" ? source.title.zh : source.title.en })),
  ];
  const documentTypes: { value: string; label: MessageKey }[] = [
    { value: "", label: "doc.filter.all" },
    { value: "rich_text", label: "shell.type.rich" },
    { value: "markdown", label: "shell.type.markdown" },
    { value: "spreadsheet", label: "shell.type.sheet" },
    { value: "presentation", label: "shell.type.slides" },
    { value: "canvas", label: "search.type.canvas" },
  ];
  const filterCount =
    Number(format !== "") +
    Number(scope !== "all") +
    Number(location !== "all") +
    libraryIds.length +
    owners.length +
    Number(visitedDays > 0) +
    Number(likedOnly) +
    Number(favoritesOnly);
  function resetFilters() {
    setFormat("");
    setScope("all");
    setLocation("all");
    setLibraryIds([]);
    setOwners([]);
    setVisitedDays(0);
    setLikedOnly(false);
    setFavoritesOnly(false);
  }
  const searchText = aiSearch ? submitted : q.trim();
  const layout = selectedSourceId
    ? { nestFiles: false, showDocuments: false, showFileHits: false, format: "" }
    : searchResultLayout(contentMode, format);
  const selectedType = selectedSourceId ? `source:${selectedSourceId}` : contentMode;
  function selectType(type: (typeof types)[number]) {
    setSelectedSourceId(type.sourceId ?? null);
    setContentMode(type.sourceId ? "all" : type.value as "all" | "documents" | "files");
    setFormat("");
    if (type.sourceId) {
      setAiSearch(false);
      setSubmitted("");
      resetFilters();
      setFiltersOpen(false);
    }
  }
  const recent =
    !selectedSourceId &&
    !aiSearch &&
    !searchText.trim() &&
    !format &&
    scope === "all" &&
    location === "all" &&
    !libraryIds.length &&
    !owners.length &&
    !visitedDays &&
    !likedOnly &&
    !favoritesOnly;
  const waitingForAiQuery = aiSearch && !submitted.trim();
  const params = new URLSearchParams({
    q: searchText,
    mode: aiSearch ? "ai" : "keyword",
    scope: recent ? "recent" : scope,
    ...(layout.format ? { format: layout.format } : {}),
    ...(visitedDays ? { visitedWithinDays: String(visitedDays) } : {}),
    ...(likedOnly ? { likedOnly: "true" } : {}),
    ...(favoritesOnly ? { favoritesOnly: "true" } : {}),
    ...(location !== "all" ? { location } : {}),
  });
  owners.forEach((u) => params.append("ownerIds", u.id));
  libraryIds.forEach((id) => params.append("libraryIds", id));
  const fileParams = new URLSearchParams({
    q: searchText,
    limit: "50",
    mode: aiSearch ? "ai" : "keyword",
    ...(scope !== "all" ? { scope } : {}),
    ...(location !== "all" ? { location } : {}),
  });
  owners.forEach((u) => fileParams.append("ownerIds", u.id));
  libraryIds.forEach((id) => fileParams.append("libraryIds", id));
  const query = params.toString();
  const fileQuery = fileParams.toString();
  const searchRequest = useRef<AbortController | null>(null);
  const fetchDocuments = !waitingForAiQuery && layout.showDocuments;
  const fetchFiles = !waitingForAiQuery && (layout.showFileHits || layout.nestFiles) && !!searchText.trim();
  useEffect(() => {
    const c = new AbortController();
    setLibrariesLoading(true);
    setLibraryError("");
    void (async () => {
      const all: Resource[] = [];
      let cursor: string | undefined;
      do {
        const p = await readWorkspacePage<Page>(
          "/resources?scope=libraries" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
          c.signal,
        );
        all.push(...p.items);
        cursor = p.nextCursor ?? undefined;
      } while (cursor);
      if (!c.signal.aborted) setLibraries(all);
    })()
      .catch((e) => {
        if (!c.signal.aborted) setLibraryError(readErrorMessage(e, t));
      })
      .finally(() => {
        if (!c.signal.aborted) setLibrariesLoading(false);
      });
    return () => c.abort();
  }, [libraryRetry]);
  useEffect(() => {
    const c = new AbortController();
    searchRequest.current = c;
    const { signal } = c;
    setDocumentsLoading(fetchDocuments);
    setFilesLoading(fetchFiles);
    setDocumentError("");
    setFileError("");
    setData(empty);
    setFilePage({ items: [] });
    if (resultList.current) resultList.current.scrollTop = 0;
    const timer = setTimeout(() => {
      if (fetchDocuments) {
        void readSearchPage<SearchPage>("/search/documents?" + query, signal, aiSearch)
          .then(page => { if (!signal.aborted) setData(page); })
          .catch(e => {
            if (signal.aborted) return;
            setDocumentError(aiSearch && e?.status === 503 ? t("search.aiDown") : readErrorMessage(e, t));
          })
          .finally(() => { if (!signal.aborted) setDocumentsLoading(false); });
      }
      if (fetchFiles) {
        void readSearchPage<FileSearchPage>("/files/search?" + fileQuery, signal, aiSearch)
          .then(files => { if (!signal.aborted) setFilePage(files); })
          .catch(e => { if (!signal.aborted) setFileError(readErrorMessage(e, t)); })
          .finally(() => { if (!signal.aborted) setFilesLoading(false); });
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [aiSearch, fetchDocuments, fetchFiles, contentMode, selectedSourceId, query, searchAttempt, fileQuery]);
  useEffect(() => {
    const controller = new AbortController();
    setContentResults([]);
    setContentSearchError("");
    setContentLoading(false);
    const sources = contentQuerySources(contentSources, { compact, contentMode, selectedSourceId, filterCount });
    if (!sources.length || !searchText.trim() || waitingForAiQuery) return () => controller.abort();
    setContentLoading(true);
    const timer = setTimeout(() => void (async () => {
      const results = await Promise.allSettled(sources.map(source =>
        api<{ items: ContentItem[] }>("/content/search", "POST", { sourceId: source.id, purpose: "search", config: {}, query: searchText, cursor: null, limit: 20 }, controller.signal)));
      if (controller.signal.aborted) return;
      setContentResults(results.flatMap(result => result.status === "fulfilled" ? result.value.items : []));
      if (results.some(result => result.status === "rejected")) setContentSearchError(t("content.searchUnavailable"));
    })().catch(() => { if (!controller.signal.aborted) setContentSearchError(t("content.searchUnavailable")); }).finally(() => { if (!controller.signal.aborted) setContentLoading(false); }), 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [compact, contentMode, selectedSourceId, contentSources, filterCount, searchText, waitingForAiQuery, searchAttempt, t]);
  function navigate(path: string) {
    openSearchTarget(path);
    onNavigate?.();
  }
  function openFileLocation(location: FileSearchResult["locations"][number]) {
    navigate(fileLocationHash(location));
  }
  async function openContent(item: ContentItem) {
    try {
      const target = await api<{ path: string; fingerprint: string } | null>("/content/resolve", "POST", { ref: item.ref, purpose: "search" });
      if (!target) throw new Error(t("content.unavailable"));
      navigate(target.path);
    } catch (reason) { setContentSearchError((reason as Error).message); }
  }
  async function more() {
    const signal = searchRequest.current?.signal;
    if (!signal || signal.aborted || documentsLoading || !fetchDocuments ||
        (data.nextCursor == null && data.nextOffset == null)) return;
    setDocumentsLoading(true);
    setDocumentError("");
    try {
      const page = data.nextCursor
        ? "&cursor=" + encodeURIComponent(data.nextCursor)
        : "&offset=" + data.nextOffset;
      const p = await readSearchPage<SearchPage>("/search/documents?" + query + page, signal, aiSearch);
      if (!signal.aborted)
        setData((old) => ({ ...p, total: p.total ?? old.total, items: [...old.items, ...p.items] }));
    } catch (e) {
      if (!signal.aborted) setDocumentError(readErrorMessage(e, t));
    } finally {
      if (!signal.aborted) setDocumentsLoading(false);
    }
  }
  const { nestFiles, showFileHits } = layout;
  const filesByDocument = new Map<string, FileSearchResult[]>();
  if (nestFiles) {
    const docIds = new Set(data.items.map((item) => item.id));
    for (const file of fileResults) {
      const parents = documentIdsOf(file).filter((id) => docIds.has(id));
      if (!parents.length) continue;
      for (const id of parents) {
        const list = filesByDocument.get(id) ?? [];
        if (!list.some((item) => item.storageObjectId === file.storageObjectId))
          list.push(file);
        filesByDocument.set(id, list);
      }
    }
  }
  const leftoverFiles = showFileHits
    ? fileResults.filter(file => !documentIdsOf(file).some(id => filesByDocument.has(id)))
    : [];
  // Keep the exact authorized copy and the visible result scope. Never
  // broaden an empty side of a query or include plugin results.
  const summaryDocs = data.items.filter(item => item.kind === "document" && !item.knowledgeBook);
  const fallbackFind = aiSearch && data.mode !== "keyword" ? "" : searchText;
  const summaryFiles = [
    ...leftoverFiles,
    ...Array.from(filesByDocument.values()).flatMap(group => group.slice(0, 4)),
  ];
  // A fallback on an empty source must not suppress semantic matches in the
  // summary. For mixed results let RAG try hybrid retrieval with keyword fallback.
  const summaryModes = [
    summaryDocs.length ? data.mode : undefined,
    summaryFiles.length ? filePage.mode : undefined,
  ];
  const summaryMode = !aiSearch ? "keyword"
    : !summaryModes.includes("keyword") ? "ai"
    : summaryModes.includes("ai") ? "auto"
    : "keyword";
  const resultCount = data.items.length + leftoverFiles.length + contentResults.length;
  const documentLabel = searchText && searchMatchLabel(data, aiSearch, "documents");
  const fileLabel = searchText && searchMatchLabel(filePage, aiSearch, "files");
  const keywordFallback = aiSearch && (data.mode === "keyword" || filePage.mode === "keyword");
  // Only show one shared label when it describes every visible hit. A source
  // can fall back without returning hits, so always show that independently.
  const commonLabel = !searchLoading && !contentResults.length && !keywordFallback &&
    !documentError && !fileError && (
      data.items.length && fileResults.length
        ? documentLabel === fileLabel && documentLabel
        : documentLabel || fileLabel
    );
  function useKeyword() {
    setAiSearch(false);
    setSubmitted("");
  }
  return (
    <div className={`global-search ${compact ? "search-panel-compact" : ""} ${aiSearch ? "search-ai" : "search-keyword"}`}>
      <form
        className="search-input"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim() && !searchLoading) {
            // Disabling the focused submit button would send Escape to the page behind the dialog.
            if (document.activeElement instanceof HTMLButtonElement)
              e.currentTarget.querySelector("input")?.focus();
            setSubmitted(q.trim());
            setSearchAttempt((n) => n + 1);
          }
        }}
      >
        <Search size={21} />
        <input
          autoFocus
          aria-label={aiSearch ? t("search.queryAi") : t("search.query")}
          placeholder={aiSearch ? t("search.placeholderAi") : t("search.placeholder")}
          maxLength={500}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            if (aiSearch) setSubmitted("");
          }}
        />
        {!selectedSourceId && <div className="search-mode-switch" role="tablist" aria-label={t("search.mode")}>
          <button
            type="button"
            role="tab"
            aria-selected={!aiSearch}
            onClick={useKeyword}
          >
            {t("search.keyword")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={aiSearch}
            disabled={!!readinessHint}
            aria-describedby={readinessHint || aiSearch ? hintId : undefined}
            onClick={() => {
              setAiSearch(true);
              setSubmitted("");
            }}
          >
            <Sparkles size={13} />
            {t("search.semantic")}
          </button>
        </div>}
        <button
          type="submit"
          className="primary"
          disabled={!q.trim() || searchLoading}
        >
          {t("search.ai")}
        </button>
      </form>
      {!selectedSourceId && (readinessHint || aiSearch) && (
        <p id={hintId} className="search-ai-hint" role="status">
          {t(readinessHint ?? "search.aiHint")}
          {readinessHint && readinessHint !== "common.loading" && readinessHint !== "search.semanticDisabled" && (
            <button type="button" onClick={() => setStatusAttempt(n => n + 1)}>{t("shell.retry")}</button>
          )}
        </p>
      )}
      <div className="search-type-bar">
        <div className="search-type-tabs" role="tablist" aria-label={t("search.types")}>
          {types.map((type, index) => (
            <button
              key={type.value}
              type="button"
              role="tab"
              aria-selected={selectedType === type.value}
              tabIndex={selectedType === type.value ? 0 : -1}
              ref={(el) => {
                typeButtons.current[index] = el;
              }}
              onClick={() => {
                selectType(type);
              }}
              onKeyDown={(e) => {
                const next =
                  e.key === "ArrowRight"
                    ? (index + 1) % types.length
                    : e.key === "ArrowLeft"
                      ? (index + types.length - 1) % types.length
                      : e.key === "Home"
                        ? 0
                        : e.key === "End"
                          ? types.length - 1
                          : -1;
                if (next >= 0) {
                  e.preventDefault();
                  selectType(types[next]!);
                  typeButtons.current[next]?.focus();
                }
              }}
            >
              {type.label}
            </button>
          ))}
        </div>
        {!selectedSourceId && <button
          className="search-filter-toggle"
          aria-expanded={filtersOpen}
          aria-controls={filtersId}
          onClick={() => setFiltersOpen(!filtersOpen)}
        >
          <SlidersHorizontal size={15} />
          {filterCount ? t("search.filtersCount", { count: filterCount }) : t("search.filters")}
        </button>}
      </div>
      <div className={`search-body ${selectedSourceId ? "search-source-body" : ""}`}>
        <div className="search-main">
          <div className="search-result-heading" role="status">
            <span>
              {waitingForAiQuery
                ? t("search.lookingAi")
                : searchLoading
                  ? t("search.looking")
                  : !resultCount && (documentError || fileError)
                    ? t("search.title")
                  : recent
                    ? t("search.recentHeading")
                  : !contentResults.length && leftoverFiles.length && data.items.length
                    ? t("search.foundMixed", { documents: data.items.length, files: leftoverFiles.length })
                  : !contentResults.length && layout.showDocuments && !layout.showFileHits && data.items.length
                    ? t("search.foundDocs", { count: data.items.length })
                  : !contentResults.length && layout.showFileHits && !layout.showDocuments && leftoverFiles.length
                    ? t("search.foundFiles", { count: leftoverFiles.length })
                    : t("search.foundItems", { count: resultCount })}
            </span>
            <span>
              {commonLabel ? t(commonLabel) : recent ? t("search.permittedOnly") : null}
            </span>
          </div>
          <div
            className="search-results"
            ref={resultList}
            aria-busy={searchLoading}
            aria-label={t("search.results")}
          >
            {allowSummary && !searchLoading && !selectedSourceId &&
              searchText.trim() && q.trim() === searchText.trim() &&
              (summaryDocs.length > 0 || summaryFiles.length > 0) && (
                <SearchSummary
                  key={JSON.stringify([query, fileQuery, contentMode, searchAttempt])}
                  query={searchText.trim()}
                  mode={summaryMode}
                  documentIds={[...new Set(summaryDocs.map(item => item.id))]}
                  fileIds={[...new Set(summaryFiles.map(item => item.id))]}
                  open={({ sourceKind, sourceId, anchor, title }) => {
                    if (sourceKind === "document") {
                      const item = summaryDocs.find(doc => doc.id === sourceId);
                      if (!item) throw Error();
                      select(item, anchor.heading && anchor.heading !== projectedTitle(title) ? anchor.heading : fallbackFind);
                    } else {
                      const file = summaryFiles.find(item => item.id === sourceId);
                      const location = file?.locations.find(item => item.id === sourceId);
                      if (!location) throw Error();
                      openFileLocation(location);
                    }
                  }}
                />
              )}
            {documentError && (
              <div className="search-inline-error" role="alert">
                <strong>{t("workspace.kind.document")}</strong> · {documentError}
                <button type="button" onClick={() => setSearchAttempt(n => n + 1)}>
                  {t("shell.retry")}
                </button>
              </div>
            )}
            {fileError && (
              <p className="search-inline-error" role="alert">
                <strong>{t("search.type.files")}</strong> · {fileError}
                <button type="button" onClick={() => setSearchAttempt(n => n + 1)}>{t("shell.retry")}</button>
              </p>
            )}
            {contentCatalogError && <p role="status">{contentCatalogError}</p>}
            {contentSearchError && <p role="status">{contentSearchError}</p>}
            {contentResults.map(item => <button className="search-content-result" key={JSON.stringify(item.ref)} onClick={() => void openContent(item)}>
              <strong>{item.title}</strong>
              <span><CompactResultText text={item.excerpt ?? ""} query={searchText} /></span>
            </button>)}
            {!searchLoading && !commonLabel && documentLabel && (
              <p className="search-notice" role="status">
                {documentLabel !== "search.documentFallback" && <>{t("workspace.kind.document")} · </>}
                {t(documentLabel)}
              </p>
            )}
            {!searchLoading && !commonLabel && fileLabel && (
              <p className="search-notice" role="status">
                {fileLabel !== "search.fileFallback" && <>{t("search.type.files")} · </>}
                {t(fileLabel)}
              </p>
            )}
            {aiSearch && (documentError || fileError || keywordFallback) && (
              <button type="button" className="secondary" onClick={useKeyword}>
                {t("search.useKeyword")}
              </button>
            )}
            {waitingForAiQuery && (
              <div className="search-ai-empty" role="status">
                <Sparkles size={22} />
                <strong>{t("search.describe")}</strong>
                <p>{t("search.describeHint")}</p>
              </div>
            )}
            {data.notice && (
              <p className="search-notice" role="status">
                {data.engine === "database" ? t("search.databaseFallback") : data.notice}
              </p>
            )}
            {layout.showDocuments && data.items.map((r) => {
              const section = matchedSection(r, r.title);
              const evidence = nestFiles ? filesByDocument.get(r.id) ?? [] : [];
              return (
                <div className="search-hit" key={r.id}>
                  <button
                    className="search-result"
                    onClick={() => {
                      select(r, section?.heading || fallbackFind);
                    }}
                  >
                    <SearchDocumentIcon resource={r} />
                    <span>
                      <strong>
                        <MatchedTitle title={r.title} matches={r.titleMatches} />
                      </strong>
                      <MatchLabel section={section} />
                      <span className="search-result-summary">
                        <MatchedText
                          text={r.summary || t("search.noSummary")}
                          matches={r.summaryMatches}
                        />
                      </span>
                      <small>
                        {r.libraryName ?? (r.inLibrary ? t("search.libraryDoc") : t("search.personalDoc"))}
                        {" "}
                        ·{" "}
                        {r.owner_id && (
                          <UserBadge id={r.owner_id} name={r.ownerName} />
                        )}{" "}
                        <span className="search-result-date">
                          <span aria-hidden="true">· </span>
                          {t("search.updated", { date: new Date(r.updated_at).toLocaleDateString(htmlLang(locale)) })}
                        </span>
                        {evidence.length ? ` · ${t("search.matchedFiles", { count: evidence.length })}` : ""}
                      </small>
                    </span>
                    <ArrowUpRight size={15} />
                  </button>
                  {evidence.length > 0 && (
                    <div className="search-result-evidence">
                      <span>{t("search.inDocument")}</span>
                      {evidence.slice(0, 4).map((file) => {
                        const location =
                          file.locations.find(
                            (item) =>
                              item.parentType === "document" && item.parentId === r.id,
                          ) ?? file.locations[0];
                        return (
                          <button
                            key={file.storageObjectId}
                            type="button"
                            title={file.name}
                            onClick={() => location && openFileLocation(location)}
                          >
                            <FileGlyph file={fileAsGlyph(file)} />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {layout.showFileHits && leftoverFiles.length > 0 && (
              <div className="search-file-group">
                <strong>{t("search.files")}</strong>
                {leftoverFiles.map(file => {
                  const matchedLocation = file.locations.find(item => item.id === file.id) ?? file.locations[0];
                  return (
                    <div className="search-file-card" key={file.storageObjectId}>
                      <button className="search-result search-file-result" onClick={() => matchedLocation && openFileLocation(matchedLocation)}>
                        <FileGlyph file={fileAsGlyph(file)} />
                        <span>
                          <strong><CompactResultText text={file.name} query={searchText} /></strong>
                          <MatchLabel section={matchedSection(file, file.name)} />
                          <span className="search-result-summary"><CompactResultText text={file.description || file.mime} query={searchText} /></span>
                          <small>
                            {t("search.places", { count: file.locations.length })} · {t("search.updated", { date: new Date(file.updatedAt).toLocaleDateString(htmlLang(locale)) })}
                          </small>
                        </span>
                        <ArrowUpRight size={15} />
                      </button>
                      <div className="search-file-locations">
                        <span>{t("search.locations")}</span>
                        {file.locations.map(location => (
                          <button key={location.id} onClick={() => openFileLocation(location)} title={location.navigation.map(item => item.name).join(" / ")}>
                            <Folder size={12} />{location.navigation.map(item => item.name).join(" / ") || location.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {!searchLoading &&
              !documentError &&
              !fileError &&
              !waitingForAiQuery &&
              !contentCatalogError &&
              !contentSearchError &&
              !resultCount && (
              <p className="empty">
                {aiSearch && !keywordFallback
                  ? t("search.emptyAi")
                  : t("search.empty")}
              </p>
            )}
            {(data.nextCursor != null || data.nextOffset != null) && (
              <button
                className="load-more"
                disabled={documentsLoading}
                onClick={() => void more()}
              >
                {documentsLoading ? t("common.loading") : t("search.moreDocs")}
              </button>
            )}
          </div>
        </div>
        {!selectedSourceId && <aside
          id={filtersId}
          className={`search-sidebar ${filtersOpen ? "is-open" : ""}`}
          aria-label={t("search.extraFilters")}
        >
          <div className="search-sidebar-heading">
            <strong>{filterCount ? t("search.filterTitleCount", { count: filterCount }) : t("search.filterTitle")}</strong>
            <button onClick={resetFilters}>{t("search.reset")}</button>
            <button
              className="search-sidebar-close"
              aria-label={t("search.hideFilters")}
              onClick={() => setFiltersOpen(false)}
            >
              <X size={16} />
            </button>
          </div>
          {contentMode !== "files" && (
            <div className="search-filter-field">
              <span>{t("doc.filterType")}</span>
              <Select
                aria-label={t("doc.filterType")}
                value={layout.format || format}
                onChange={(value) => {
                  setFormat(value);
                  if (value) setContentMode("documents");
                }}
                getPopupContainer={searchPopupContainer}
                options={documentTypes.map(type => ({ value: type.value, label: t(type.label) }))}
              />
            </div>
          )}
          <div className="search-filter-field">
            <span>{t("search.owner")}</span>
            <SearchOwnerFilter value={owners} onChange={setOwners} />
          </div>
          <div className="search-filter-field">
            <span>{t("search.scope")}</span>
            <Select
              aria-label={t("search.scope")}
              value={scope}
              onChange={setScope}
              getPopupContainer={searchPopupContainer}
              options={[
                { value: "all", label: t("discovery.searchAll") },
                { value: "personal", label: t("search.scopeMine") },
                { value: "owned", label: t("search.scopeOwned") },
                { value: "shared", label: t("search.scopeShared") },
                ...(publicDiscovery
                  ? [{ value: "public", label: t("discovery.searchPublic") }]
                  : []),
              ]}
            />
          </div>
          <div className="search-filter-field">
            <span>{t("search.location")}</span>
            <Select
              aria-label={t("search.location")}
              value={location}
              onChange={(value) => {
                setLocation(value);
                if (value !== "library") setLibraryIds([]);
              }}
              getPopupContainer={searchPopupContainer}
              options={[
                { value: "all", label: t("search.locationAll") },
                { value: "personal", label: t("search.locationPersonal") },
                { value: "library", label: t("search.locationLibrary") },
              ]}
            />
          </div>
          <div className="search-filter-field">
            <span>{t("search.library")}</span>
            <Select
              mode="multiple"
              allowClear
              showSearch
              aria-label={t("search.library")}
              placeholder={t("search.libraryPlaceholder")}
              value={libraryIds}
              loading={librariesLoading}
              optionFilterProp="label"
              maxCount={50}
              maxTagCount="responsive"
              getPopupContainer={searchPopupContainer}
              options={libraries.map((lib) => ({
                value: lib.id,
                label: lib.title,
              }))}
              onChange={(ids) => {
                setLibraryIds(ids);
                if (ids.length) setLocation("library");
              }}
              notFoundContent={
                librariesLoading ? t("common.loading") : t("search.libraryEmpty")
              }
            />
            {libraryError && (
              <>
                <p className="search-inline-error" role="alert">
                  {libraryError}
                </p>
                <button onClick={() => setLibraryRetry((n) => n + 1)}>
                  {t("search.libraryReload")}
                </button>
              </>
            )}
          </div>
          <fieldset className="search-visit-filter">
            <legend>{t("search.visited")}</legend>
            <div className="search-day-options">
              {[0, 1, 7, 30, 90].map((days) => (
                <button
                  key={days}
                  type="button"
                  aria-pressed={visitedDays === days}
                  onClick={() => setVisitedDays(days)}
                >
                  {days ? t("search.days", { count: days }) : t("search.anyTime")}
                </button>
              ))}
            </div>
            <label className="search-custom-days">
              <span>{t("search.recent")}</span>
              <input
                type="number"
                aria-label={t("search.visitedDays")}
                placeholder={t("search.anyTime")}
                min={1}
                max={3650}
                step={1}
                value={visitedDays || ""}
                onChange={(e) =>
                  setVisitedDays(
                    e.target.value
                      ? Math.min(
                          3650,
                          Math.max(1, Math.floor(Number(e.target.value) || 1)),
                        )
                      : 0,
                  )
                }
              />
              <span>{t("search.visitedWithin")}</span>
            </label>
          </fieldset>
          <fieldset className="search-reaction-filter">
            <legend>{t("search.activity")}</legend>
            <label>
              <input
                type="checkbox"
                checked={likedOnly}
                onChange={(e) => setLikedOnly(e.target.checked)}
              />
              {t("search.liked")}
            </label>
            <label>
              <input
                type="checkbox"
                checked={favoritesOnly}
                onChange={(e) => setFavoritesOnly(e.target.checked)}
              />
              {t("search.favorited")}
            </label>
          </fieldset>
        </aside>}
      </div>
    </div>
  );
}
