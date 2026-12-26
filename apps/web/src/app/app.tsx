import { libraryDirectoryCapability } from "@core/shared/library-directory.js";
import { BrowserClipperConnect } from "@web/features/browser-clipper/browser-clipper-connect.js";
import { DesktopConnect } from "@web/features/auth/desktop-connect.js";
import { BrowserClipperSettings } from "@web/features/browser-clipper/browser-clipper-settings.js";
import { McpSettings } from "@web/features/mcp/mcp-settings.js";
import { ResourceAccessTag } from "@web/features/documents/resource-access-tag.js";
import { TitleInput } from "@web/features/documents/title-input.js";
import { PluginExtensionHost, PluginSlot } from "@web/plugins/extensions.js";
import { PluginPageHeader } from "@web/plugins/page-header.js";
import { extensionViews } from "@web/plugins/extension-ui.js";
import { MobilePluginPage } from "@web/plugins/mobile-page.js";
import { NavigationArea, MoreNavigation, LeftNavigation, useNavigationLayout } from "@web/plugins/navigation.js";
import { isAdminNavigationPath } from "@smartdoca/web-plugin-registry";
import { WorkspaceHome } from "@web/features/workspace/home.js";
import { CommentToggleSlot } from "@web/features/comments/comment-sidebar.js";
import { FitPaneContext } from "@web/features/workspace/fit-pane.js";
import { LibrarySidebarResize } from "@web/features/workspace/library-sidebar-resize.js";
import { OfflineWorkspace } from "@web/features/workspace/offline-workspace.js";

import {
  dshDocumentHash, nextDshSource, readDshSource, rememberDshSource,
  compactFlagTransition,
  compactMenuNavigation,
  compactWorkspaceQuery,
  isCompactTab,
  isCompactViewport,
  isCompactWorkspaceRoute,
  isCompactWorkspaceSurface,
  isRegularDisplayRoute,
  readCompactTabChoice,
  subscribeCompactViewport,
  writeCompactTabChoice,
} from "./compact-workspace-route.js";
import { pluginRouteScope } from "./plugin-route-scope.js";
import { useDismissibleDetails } from "@web/shared/dismissible-details.js";

import { navigationTitle, notificationMessageKey, type MessageKey } from "@doca/i18n";
import { AIProvider } from "@web/features/ai/ai-context.js";
import { publishNotificationUnread } from "@web/shared/notification-unread.js";
import { useI18n } from "@web/shared/i18n.js";
import { applyAppearance } from "@web/shared/appearance.js";
import { AIDocumentLayout } from "@web/features/ai/ai-document-layout.js";
import { LazyContent } from "@web/shared/components/lazy-content.js";
import "@web/features/account/account-menu.css";
import { AccountMenu } from "@web/features/account/account-menu.js";
import { LocaleSwitch } from "@web/features/account/locale-switch.js";
import { AccountLogin } from "@web/features/auth/account-login.js";
import { loginReturnLocation, rememberedShareToken, shareTokenFromHash, rememberLoginDocument, takeLoginDocument } from "@web/features/auth/login-return.js";
import { AccountOnboarding } from "@web/features/auth/account-fields.js";
import { Feedback } from "@web/shared/components/feedback.js";
import { BackLink } from "@web/shared/components/back-link.js";
import {
  createImportedDocument,
  type ImportProgress,
} from "@web/features/documents/file-transfer.js";
import { documentImportExtensions, documentImportTargets } from "@web/features/documents/document-import-formats.js";
import { DocumentPeople } from "@web/features/documents/document-people.js";
import { DocumentName } from "@web/features/documents/document-name.js";
import {
  AccessGate,
} from "@web/features/documents/access-tasks.js";
import { LibraryFavorite } from "@web/features/documents/library-favorite.js";
import { DocumentReferences } from "@web/features/documents/document-references.js";
import { PinnedDocuments } from "@web/features/workspace/pinned-nav.js";
import { DocumentReactionButtons } from "@web/features/documents/document-reactions.js";
import { LibrarySettings, LibraryLanding, LibrarySystemPage, librarySettingsUrl } from "@web/features/documents/library.js";
import {
  CommentComposer,
  CommentMessage,
  parsedComment,
  CommentPublicationStatus,
  type CommentPublication,
} from "@web/features/comments/rich-comments.js";
import { Select } from "@web/shared/components/select.js";
import { CommentReactionContext } from "@web/features/comments/comment-reactions.js";
import { useCommentPages } from "@web/features/comments/use-comment-pages.js";
import { realtime } from "@web/features/documents/realtime.js";
import { UserBadge } from "@web/shared/components/user-badge.js";
import { setCurrentUserId, UserMentionLinkStyles } from "@web/shared/components/user-mention.js";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useState, useRef, useMemo, useSyncExternalStore } from "react";
import { desktopTabActive, desktopTabVisibilityEvent } from "@web/shared/desktop-tab-visibility.js";
import { navigateToDefaultHome } from "@web/shared/navigation-layout.js";
import { loadBootstrap } from "@web/shared/bootstrap.js";
import { withRequestTimeout } from "@web/shared/abort-signal.js";
import { canDownloadOfflineShell, downloadOfflineShell } from "@web/shared/offline-shell.js";
import { SiteLogo } from "@web/shared/components/site-logo.js";
import { documentFavicon } from "@web/shared/utils/document-favicon.js";
import { splitTitleIcon } from "@web/shared/utils/resource-title.js";
import { loadWebPlugins } from "@web/plugins/load.js";
import { clearDocumentStartupCache, invalidateStartupIdentity, readStartupSession, startupSessionKey } from "@web/shared/document-startup-cache.js";
import { cacheOfflineDocument, catalogTime, forgetOfflineDocument, readOfflineDocument } from "@web/features/documents/offline-document-catalog.js";
import { ChevronDown, Plus, Search, Users, Settings, Bell, ShieldCheck, ThumbsUp, LogOut, FolderOpen, FolderSymlink, ArrowLeft, PanelLeft, LockKeyhole, UserRound, BookOpenCheck, WifiOff, Upload, BookOpen, LayoutGrid, ListTree } from "lucide-react";
import {
  api,
  roleRank,
  type Bootstrap,
  type Resource,
  type Page,
  type Detail,
  type User,
  type Me,
} from "@web/shared/api.js";
import {
  Dialog,
  PermissionDialog,
  TransferDialog,
  MoveDialog,
} from "@web/features/documents/dialogs.js";
import { AuthCompletion } from "@web/features/auth/authentication.js";
import { DocumentTree } from "@web/features/documents/tree.js";
import { Dashboard, GlobalSearch } from "@web/features/workspace/dashboard.js";
import { Avatar, Profile, PersonalSettings } from "@web/features/account/profile.js";
import { CoverDialog, ResourceActionDialog } from "@web/features/documents/uploads.js";
import type { FileLocation } from "@web/features/files/files.js";
import { postMobileEditor } from "@web/features/mobile/ticket-redeem.js";
import { OpenNotification } from "@web/features/mobile/open-notification.js";
import { SubscribeLibraryHost } from "@web/features/knowledge/subscribe-library.js";
import {
  pluginMessage,
  webPluginRegistry,
} from "@web/plugins/registry.js";
import "@web/features/files/files.css";
import "@web/features/workspace/workspace.css";
import "@web/features/settings/settings-shell.css";
import "@web/features/documents/document-layout.css";
import { TemplatePicker } from "@web/features/documents/template-picker.js";
import {
  CreatePopover,
  DocumentMore,
  LastEdited,
  LikePeople,
  relativeTime,
  useDismissMenus,
} from "@web/features/documents/document-experience.js";
import "@web/features/documents/document-experience.css";
import "@web/features/workspace/workspace-density.css";
import "@web/features/documents/document-tree.css";
import { createRichSnapshotState, RichSnapshotContext } from "@web/features/documents/rich-snapshot.js";
import { DocumentModeContext, DocumentModeSwitch, openingDocumentMode, useDocumentModeState } from "@web/features/documents/document-mode.js";
import { usePhoneBetas } from "@web/features/settings/phone-betas.js";
import { phonePresentation } from "@web/features/documents/phone-document.js";
import { isTouchScreen } from "@web/features/documents/touch-screen.js";
import "@web/features/workspace/navigation-collapse.css";
import { useDesktopNavigation, useNavigationCollapse } from "@web/features/workspace/navigation-collapse.js";
const Admin = lazy(() => import("@web/features/admin/admin.js").then((module) => ({ default: module.Admin })));
const GroupsPage = lazy(() => import("@web/features/groups/groups.js").then(module => ({ default: module.GroupsPage })));
const KnowledgeBooksPage = lazy(() => import("@web/features/knowledge-books/knowledge-books.js").then((module) => ({ default: module.KnowledgeBooksPage })));
const DiscoveryPage = lazy(() => import("@web/features/discovery/discovery.js").then((module) => ({ default: module.DiscoveryPage })));
const AIChat = lazy(() => import("@web/features/ai/ai-chat-host.js").then((module) => ({ default: module.AIChat })));
const DocumentEditor = lazy(() =>
  import("@web/features/documents/document-editor.js").then((m) => ({ default: m.DocumentEditor })),
);

const titleKeys: Record<string, MessageKey> = {
  groups: "groups.title",
  "knowledge-books": "books.title",
  home: "workspace.home",
  offline: "offline.title",
  documents: "home.title",
  discover: "workspace.publicResources",
  collected: "discovery.collected",
  todos: "nav.tickets",
  tickets: "nav.tickets",
  ai: "nav.assistant",

  preferences: "account.settings",
  shared: "nav.shared",
  favorites: "nav.favorites",
  all: "nav.recent",
  trash: "nav.trash",
};
const errorText = (e: unknown, fallback: string) => {
  if (!(e instanceof Error)) return fallback;
  const code =
    e && typeof e === "object" && "code" in e
      ? String((e as { code?: unknown }).code ?? "")
      : "";
  return code ? `${e.message}（${code}）` : e.message;
};

type ResourceCreation = {
  kind: "document" | "library";
  parentId: string | null;
  libraryId: string | null;
};
type DocumentCreateRequest = {
  rect: DOMRect;
  destination: ResourceCreation;
  route: string;
  userId?: string;
  selection?: { file: File; formats: readonly Resource["format"][] };
};
function temporarilyUnavailable(error: Error & { status?: number }) {
  if (error.status !== undefined) return error.status >= 500 || error.status === 408 || error.status === 429;
  return error.name === "TypeError" || error.name === "TimeoutError";
}
function loadResourceDetail(id: string, signal: AbortSignal) {
  return withRequestTimeout(signal, 10_000, (bounded) =>
    api<Detail>(`/resources/${id}`, "GET", undefined, bounded),
  );
}
type ShareInvitation = {
  pending: true;
  id: string;
  title: string;
  kind: "document" | "library";
  role: string;
};
export function App() {
  const notification = /^#\/notifications\/open\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.exec(location.hash)?.[1];
  if (notification) return <OpenNotification id={notification} />;
  return (
    <>
      <UserMentionLinkStyles />
      {location.hash.startsWith("#/m/plugins/") ? <MobilePluginPage /> : <WorkspaceApp />}
      <PluginExtensionHost />
    </>
  );
}
function WorkspaceApp() {
  const navigationRevision = useSyncExternalStore(webPluginRegistry.navigation.subscribe, webPluginRegistry.navigation.snapshot);
  const routesRevision = useSyncExternalStore(webPluginRegistry.routes.subscribe, webPluginRegistry.routes.snapshot);
  const pluginNavigation = useMemo(() => webPluginRegistry.navigation.list(), [navigationRevision]);
  const pluginNavigationByScope = useMemo(
    () => new Map(pluginNavigation.map((item) => [item.scope, item])),
    [pluginNavigation],
  );
  const pluginNavigationRef = useRef(pluginNavigationByScope);
  pluginNavigationRef.current = pluginNavigationByScope;
  const [startup] = useState(() => /^#\/(?:offline(?:\?|$)|(?:m\/)?r\/)/.test(location.hash)
    ? readStartupSession()?.bootstrap ?? null : null);
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(startup);
  const [bootstrapVerified, setBootstrapVerified] = useState(false);
  const [serviceUnavailable, setServiceUnavailable] = useState(false);
  const [unavailableResource, setUnavailableResource] = useState<string>();
  const retryConnection = useRef(() => {});
  const [discoveringPlugins, setDiscoveringPlugins] = useState(true);
  const detailAccount = useRef<string | undefined>(undefined);
  const { locale, t, reloadLocale } = useI18n();
  const navigationLayout = useNavigationLayout(bootstrapVerified && !!bootstrap?.user);
  const compactNavigation = useMemo(() => compactMenuNavigation(navigationLayout), [navigationLayout]);
  const [navigationCollapsed, setNavigationCollapsed] = useNavigationCollapse("doca.navigation.collapsed");
  const [adminNavigationCollapsed, setAdminNavigationCollapsed] = useNavigationCollapse("doca.admin-navigation.collapsed");
  const desktopNavigation = useDesktopNavigation();
  useDismissMenus();
  const compactCreateMenu = useRef<HTMLDetailsElement>(null);
  const compactMoreMenu = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(compactCreateMenu);
  useDismissibleDetails(compactMoreMenu);
  const [createMenu, setCreateMenu] = useState<DocumentCreateRequest | null>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const localImportRequest = useRef<DocumentCreateRequest | null>(null);
  const importInFlight = useRef(false);
  const [templateFormat, setTemplateFormat] = useState<Resource["format"] | "library" | "personal" | null>(null);
  const [siteLogoUrl, setSiteLogoUrl] = useState<string | null>(null),
    [fatal, setFatal] = useState(""),
    [navigationOpen, setNavigationOpen] = useState(false),
    [me, setMe] = useState<Me | null>(null),
    [libraryInfo, setLibraryInfo] = useState<Resource | null>(null),
    [heldLibraryId, setHeldLibraryId] = useState<string | null>(null),
    [hash, setHash] = useState(location.hash),
    [refresh, setRefresh] = useState(0),
    [scope, setScope] = useState(() => {
      const path = location.hash.replace(/^#/, "").split("?")[0] || "/home";
      const matchedRoute = webPluginRegistry.resolveRoute(
        path.startsWith("/m/plugins/") ? path.slice(2) : path,
      );
      if (matchedRoute)
        return pluginRouteScope(matchedRoute.contribution.id);
      const route = path.slice(1).split(/[/?]/)[0]!;
      if (route === "knowledge") return "libraries";
      return titleKeys[route] || pluginNavigationByScope.has(route)
        ? route
        : "home";
    }),
    [detail, setDetail] = useState<Detail | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [importProgress, setImportProgress] = useState<ImportProgress | null>(null),
    [loading, setLoading] = useState(false),
    [modal, setModal] = useState(""),
    [resourceTitle, setResourceTitle] = useState(""),
    [searchSeed, setSearchSeed] = useState(""),
    [shareInvitation, setShareInvitation] = useState<ShareInvitation | null>(null),
    [moveRequest, setMoveRequest] = useState<{
      resource: Resource;
      targets: Resource[];
      account: string;
    } | null>(null),
    [fileTrail, setFileTrail] = useState<FileLocation[]>([{ type: "system", id: "root", name: "我的文件夹" }]),
    [creation, setCreation] = useState<ResourceCreation>({ kind: "document", parentId: null, libraryId: null });
  const [directoryRevision, setDirectoryRevision] = useState(0);
  const refreshResources = useCallback(() => {
    setRefresh((n) => n + 1);
    setDirectoryRevision((n) => n + 1);
  }, []);
  const [previousDsh, setPreviousDsh] = useState(readDshSource);
  const dsh = nextDshSource(hash, location.search, previousDsh);
  useEffect(() => {
    rememberDshSource(dsh);
    setPreviousDsh(dsh);
  }, [dsh]);
  useEffect(() => {
    const target = dshDocumentHash(hash, dsh);
    if (target === hash || location.hash !== hash) return;
    history.replaceState(history.state, "", target);
    setHash(target);
  }, [hash, dsh]);
  const [compactChoice, setCompactChoice] = useState(readCompactTabChoice);
  const compactViewport = useSyncExternalStore(subscribeCompactViewport, isCompactViewport, () => false);
  const compactSticky = isCompactTab(compactChoice, compactViewport);
  const [compactTreeOpen, setCompactTreeOpen] = useState(false);
  useEffect(() => {
    if (modal === "create") setResourceTitle("");
    else if (modal === "rename") setResourceTitle(detail?.resource.title ?? "");
  }, [modal, detail?.resource.id]);
  const bootstrapRef = useRef(bootstrap);
  bootstrapRef.current = bootstrap;
  useEffect(()=>{const action=(event:Event)=>{if((event as CustomEvent).detail==="doca.search")setModal("search")};window.addEventListener("doca-navigation-action",action);return()=>window.removeEventListener("doca-navigation-action",action)},[]);
  useEffect(() => {
    const token = shareTokenFromHash(hash);
    if (token) {
      try { sessionStorage.setItem("doca.pending-share-token", token); } catch {}
    }
    if (!token || !bootstrap?.user) return;
    let active = true;
    void api<{ id: string; pending?: false } | ShareInvitation>(
      "/share/redeem",
      "POST",
      { token, accept: false },
    )
      .then((r) => {
        if (active) {
          if (r.pending) {
            setShareInvitation(r);
          } else {
            try { sessionStorage.removeItem("doca.pending-share-token"); } catch {}
            location.hash = "/r/" + r.id;
          }
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [hash, bootstrap?.user?.id]);
  useEffect(() => setTemplateFormat(null), [hash, bootstrap?.user?.id]);
  const mobileResourceId = /^#\/m\/r\/([a-f0-9-]{36})(?:\?|$)/.exec(hash)?.[1],
    mobileShell = !!mobileResourceId,
    resourceId = mobileResourceId ?? /^#\/r\/([a-f0-9-]{36})(?:\?|$)/.exec(hash)?.[1],
    sharedFolderId = /^#\/shared-files\/([a-f0-9-]{36})(?:\?|$)/.exec(hash)?.[1],
    adminPage = hash.split("?")[0] === "#/admin",
    offlinePage = hash.split("?")[0] === "#/offline",
    accountPage = hash === "#/account",
    preferencesPage = hash === "#/preferences",
    mcpPage = hash === "#/mcp",
    browserClipperPage = hash === "#/browser-assistant";
  const ticketId = /^#\/tickets\/([a-f0-9-]{36})$/.exec(hash)?.[1];
  const ticketsPage = !!ticketId || hash.split("?")[0] === "#/tickets" || hash === "#/todos";
  const targetComment = new URLSearchParams(hash.split("?")[1] ?? "").get(
    "comment",
  );
  const sharedFolderName = (() => {
    const params = new URLSearchParams(hash.split("?")[1] ?? "");
    const direct = params.get("name");
    if (direct) return direct;
    try {
      const path = JSON.parse(params.get("path") ?? "[]") as FileLocation[];
      return path[0]?.name || t("nav.sharedFiles");
    } catch { return t("nav.sharedFiles"); }
  })();
  async function reactToComment(
    commentId: string,
    emoji: string,
    enabled: boolean,
  ) {
    const account = detailAccount.current;
    const { reactions } = await api<
      Pick<Detail["comments"][number], "reactions">
    >(`/resources/${resourceId}/comments/${commentId}/reaction`, "PUT", {
      emoji,
      enabled,
    });
    setDetail((current) =>
      current &&
      current.resource.id === resourceId &&
      detailAccount.current === account
        ? {
            ...current,
            comments: current.comments.map((c) =>
              c.id === commentId ? { ...c, reactions } : c,
            ),
          }
        : current,
    );
  }
  const commentPageRequests = useRef(new Set<string>());
  async function loadMoreComments() {
    if (
      !detail ||
      detail.commentsNextCursor == null
    )
      return;
    const requestedCursor = detail.commentsNextCursor;
    const requestKey = `${detail.resource.id}:${requestedCursor}`;
    if (commentPageRequests.current.has(requestKey)) return;
    commentPageRequests.current.add(requestKey);
    try {
      const page = await api<{
        items: Detail["comments"];
        nextCursor?: string | null;
      }>(
        `/resources/${detail.resource.id}/comments?cursor=${encodeURIComponent(requestedCursor)}`,
      );
      setDetail((d) =>
        d?.resource.id === detail.resource.id &&
        d.commentsNextCursor === requestedCursor
          ? {
              ...d,
              comments: [
                ...new Map(
                  [...d.comments, ...page.items].map((c) => [c.id, c]),
                ).values(),
              ],
              commentsNextCursor: page.nextCursor,
            }
          : d,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      commentPageRequests.current.delete(requestKey);
    }
  }
  const libraryIdFromDetail =
    resourceId && detail?.resource?.id === resourceId
      ? detail.resource.kind === "library"
        ? detail.resource.id
        : (detail.resource.library_id ?? null)
      : undefined;
  const containingLibraryId =
    libraryIdFromDetail !== undefined ? libraryIdFromDetail : resourceId ? heldLibraryId : null;
  useEffect(() => {
    if (!resourceId) setHeldLibraryId(null);
    else if (libraryIdFromDetail !== undefined) setHeldLibraryId(libraryIdFromDetail);
  }, [resourceId, libraryIdFromDetail]);
  const currentLibraryId = containingLibraryId || undefined;
  const directoryPaging = bootstrapVerified
    ? bootstrap?.capabilities?.[libraryDirectoryCapability] === true
    : null;
  const libraryView = new URLSearchParams(hash.split("?")[1]).get("view");
  const libraryRole =
    libraryInfo && libraryInfo.id === currentLibraryId
      ? libraryInfo.role
      : detail?.resource.kind === "library" &&
          detail.resource.id === currentLibraryId
        ? detail.resource.role
        : "none";
  const canManageLibrary = roleRank(libraryRole) >= 4;
  const librarySettingsPage = libraryView === "settings" && canManageLibrary;
  const librarySystemPage = libraryView === "system" && canManageLibrary;

  const currentDetail = detail?.resource.id === resourceId && detailAccount.current === bootstrap?.user?.id ? detail : null;
  const [loginResource, setLoginResource] = useState<string | null>(null);
  useEffect(() => {
    if (!bootstrap?.user && resourceId && loginResource === resourceId) {
      rememberLoginDocument(hash);
      return;
    }
    if (!bootstrap?.user) {
      // Only a layout the marker chose returns to the marker's route; a viewport's default needs no marker.
      const target = loginReturnLocation(hash, compactChoice === "compact");
      if (target) {
        rememberLoginDocument(target);
        return;
      }
    }
    if (bootstrap && !bootstrap.user && !resourceId && hash !== "#/auth/complete" && hash !== "#/auth/error")
      takeLoginDocument();
  }, [bootstrap?.user, resourceId, loginResource, hash, compactChoice]);
  // A tab keeps its layout without the URL markers: in-site links and the login
  // return may strip them, so the tab stays compact, or ordinary, on the workspace
  // routes until it navigates elsewhere (sessionStorage is per tab, so other
  // windows are unaffected). A tab that never met a marker follows its viewport.
  // Lives above the early returns: hooks must run on every render regardless of the route.
  useEffect(() => {
    const transition = compactFlagTransition(hash, compactSticky, location.search);
    if (transition === "keep") return;
    // A marker that names another layout is the tab's choice. Leaving the workspace
    // only ends the choice, so the viewport's default applies again.
    const choice = transition === "set" ? "compact" : isRegularDisplayRoute(hash, location.search) ? "regular" : undefined;
    writeCompactTabChoice(choice);
    setCompactChoice(choice);
  }, [hash, compactSticky]);
  // The compact library overlay shows the same sidebar body as the ordinary layout.
  // It closes on navigation, Escape and scrim clicks, never across documents.
  useEffect(() => {
    setCompactTreeOpen(false);
  }, [resourceId, currentLibraryId, libraryView]);
  useEffect(() => {
    if (!compactTreeOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCompactTreeOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [compactTreeOpen]);
  const bookContextId = /^#\/knowledge-books\/([0-9a-f-]{36})(?:\?|$)/i.exec(hash)?.[1];
  const [bookContext, setBookContext] = useState<{ userId: string; resource: Resource }>();
  useEffect(() => {
    const contextUserId = bootstrap?.user?.id;
    setBookContext((current) => current?.resource.id === bookContextId && current?.userId === contextUserId ? current : undefined);
    if (!bookContextId || !contextUserId) return;
    const controller = new AbortController();
    void api<Detail>(`/resources/${bookContextId}`, "GET", undefined, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted && value.resource.knowledgeBook)
          setBookContext({ userId: contextUserId, resource: value.resource });
      })
      .catch(() => { if (!controller.signal.aborted) setBookContext(undefined); });
    return () => controller.abort();
  }, [bookContextId, bootstrap?.user?.id, refresh]);
  const assistantResource = bookContextId
    ? bookContext?.resource.id === bookContextId && bookContext?.userId === bootstrap?.user?.id ? bookContext.resource : undefined
    : currentDetail?.resource;
  const sharedPersonalView = !!(
    bootstrap?.user &&
    currentDetail?.resource.kind === "document" &&
    !currentDetail.resource.library_id &&
    currentDetail.resource.owner_id !== bootstrap.user.id
  );
  const personalDocumentPage = !!(
    currentDetail?.resource.kind === "document" &&
    !currentDetail.resource.library_id
  );
  const [commentToggle, setCommentToggle] = useState<HTMLSpanElement | null>(null);
  const [readingTools, setReadingTools] = useState(false);
  const documentHeader = !!resourceId && currentDetail?.resource.kind !== "library";
  // The device does not change under an open page; a document reads it once as it opens.
  const [touchScreen] = useState(isTouchScreen);
  const phoneBetas = usePhoneBetas(bootstrap?.user?.id);
  const phone = phonePresentation({
    embedded: mobileShell, touch: touchScreen, narrow: compactViewport, dsh,
  }, phoneBetas);
  const phoneRich = phone.phone && currentDetail?.resource.format === "rich_text";
  const phoneEditor = phoneRich && phone.editor;
  const phoneAI = phoneRich && phone.ai;
  const [phoneActions, setPhoneActions] = useState<HTMLSpanElement | null>(null);
  const richSnapshot = useMemo(createRichSnapshotState, [resourceId, bootstrap?.user?.id]);
  const documentMode = useDocumentModeState(
    `${resourceId ?? ""}:${bootstrap?.user?.id ?? "anonymous"}:${phoneEditor ? "phone" : "standard"}`,
    !!bootstrap?.user && !!currentDetail && roleRank(currentDetail.resource.role) >= 3,
    phoneEditor ? "read" : openingDocumentMode(currentDetail?.resource.format, touchScreen),
  );
  useEffect(() => { setReadingTools(false); }, [resourceId, documentMode.readOnly]);
  const libraryTitle =
    libraryInfo && libraryInfo.id === currentLibraryId
      ? libraryInfo.title
      : detail?.resource.kind === "library" &&
          detail.resource.id === currentLibraryId
        ? detail.resource.title
        : t("nav.loadingLibrary");
  const activePluginIds = new Set(
    bootstrap?.plugins.map((plugin) => plugin.id) ?? [],
  );
  const scopeTitle = titleKeys[scope];
  const scopedPluginNavigation = pluginNavigationByScope.get(scope);
  const pluginScopeTitle =
    scopedPluginNavigation &&
    activePluginIds.has(scopedPluginNavigation.pluginId)
      ? scopedPluginNavigation.labelKey
      : undefined;
  const headerTitle = resourceId
    ? currentDetail
      ? librarySettingsPage && currentDetail.resource.kind === "library"
        ? t("nav.librarySettings")
        : librarySystemPage && currentDetail.resource.kind === "library"
          ? t("nav.librarySystem")
          : currentDetail.resource.title
      : t("nav.opening")
    : ticketsPage
      ? t("nav.tickets")
      : scopeTitle
        ? t(scopeTitle)
        : pluginScopeTitle
          ? pluginMessage(locale, pluginScopeTitle)
        : "";
  function openFileTrail(index: number) {
    const nextTrail = fileTrail.slice(0, index + 1).map(({ type, id, name }) => ({ type, id, name }));
    const path = encodeURIComponent(JSON.stringify(nextTrail));
    location.hash = `${sharedFolderId ? `/shared-files/${sharedFolderId}` : "/files"}?path=${path}`;
  }
  const previousDetail = useRef<{ id: string; title: string } | null>(null);
  const detailId = detail?.resource.id;
  const detailTitle = detail?.resource.title;
  useEffect(() => {
    if (!detailId || detailTitle === undefined) {
      previousDetail.current = null;
      return;
    }
    const titleChanged = previousDetail.current?.id === detailId && previousDetail.current.title !== detailTitle;
    previousDetail.current = { id: detailId, title: detailTitle };
    const timer = setTimeout(() => {
      setRefresh((n) => n + 1);
      if (titleChanged) setDirectoryRevision((n) => n + 1);
    }, 1500);
    return () => clearTimeout(timer);
  }, [detailId, detailTitle]);
  const refreshMe = useCallback(async () => {
    const account = bootstrapRef.current?.user?.id;
    if (!account) return;
    const m = await api<Me>("/me");
    if (bootstrapRef.current?.user?.id !== account) return;
    if (m.user.id !== account) {
      clearDocumentStartupCache();
      setMe(null);
      setDetail(null);
      setLibraryInfo(null);
      setBootstrap(await loadBootstrap(true));
      return;
    }
    setMe((previous) => previous?.user.id === m.user.id &&
      previous.preferences.version > m.preferences.version ? previous : m);
    setBootstrap((b) => {
      if (!b?.user || b.user.id !== m.user.id) return b;
      if (b.user.display_name === m.user.display_name && b.user.public_id === m.user.public_id && b.user.admin === m.user.admin)
        return b;
      return { ...b, user: m.user };
    });
  }, []);
  useEffect(() => {
    setCurrentUserId(bootstrap?.user?.id ?? null);
  }, [bootstrap?.user?.id]);
  useEffect(() => {
    if (!bootstrap?.user) {
      setMe(null);
      return;
    }
    if (bootstrapVerified && !serviceUnavailable)
      void refreshMe().catch((e) => {
        if (!temporarilyUnavailable(e)) setError(e.message);
      });
  }, [bootstrap?.user?.id, accountPage, bootstrapVerified, serviceUnavailable, refreshMe]);
  useEffect(() => {
    if (!bootstrap?.user) return;
    return realtime.retain();
  }, [bootstrap?.user?.id]);
  useEffect(
    () =>
      realtime.subscribe((m) => {
        if (m.type === "policy.changed") refreshResources();
        if (m.type === "preferences.changed" || m.type === "connected")
          void refreshMe().catch(() => {});
        if (m.metadata && m.room) {
          const { lastEditorName, lastEditedAt, ...metadata } = m.metadata;
          setDetail((d) =>
            d && d.resource.id === m.room
              ? {
                  ...d,
                  lastEditorName,
                  lastEditedAt,
                  resource: { ...d.resource, ...metadata },
                }
              : d,
          );
        }
      }),
    [refreshMe, refreshResources],
  );
  useEffect(() => {
    if (!bootstrap?.user?.id) return;
    const resume = () => {
      if (document.visibilityState === "visible") void refreshMe().catch(() => {});
    };
    document.addEventListener("visibilitychange", resume);
    return () => document.removeEventListener("visibilitychange", resume);
  }, [bootstrap?.user?.id, refreshMe]);
  useEffect(() => {
    if (mobileShell) document.documentElement.dataset.editorShell = "mobile";
    else delete document.documentElement.dataset.editorShell;
    return () => {
      delete document.documentElement.dataset.editorShell;
    };
  }, [mobileShell]);
  useEffect(() => {
    if (!mobileShell) return;
    postMobileEditor({
      type: "document",
      title: currentDetail?.resource.title ?? "",
      format: currentDetail?.resource.format,
    });
  }, [mobileShell, currentDetail?.resource.title, currentDetail?.resource.format]);
  useEffect(() => {
    if (!me && (!bootstrapVerified || bootstrap?.user)) return;
    applyAppearance(me?.preferences.theme ?? "light");
    document.documentElement.dataset.density =
      me?.preferences.density ?? "comfortable";
  }, [me, bootstrapVerified, bootstrap?.user]);
  useEffect(() => {
    if (!bootstrap) return;
    void reloadLocale(bootstrap.defaultLocale, !!bootstrap.user);
    window.dispatchEvent(new Event("doca-discovery-policy"));
  }, [bootstrap?.user?.id, bootstrap?.defaultLocale, reloadLocale]);
  useEffect(() => {
    if (!bootstrap?.siteName) return;
    const siteTitle = t("app.documentTitle", { site: bootstrap.siteName });
    const { text: resourceTitle } = splitTitleIcon(currentDetail?.resource.title.trim() ?? "");
    if (resourceId) {
      document.title = resourceTitle || `${t("nav.opening")} · ${bootstrap.siteName}`;
      return;
    }
    if (!bootstrap.user) {
      document.title = siteTitle;
      return;
    }
    const path = hash.slice(1).split("?")[0] || "/home";
    const routeTitleKey = titleKeys[path.slice(1).split("/")[0]!];
    const navigation = navigationLayout.entries.find((entry) => entry.webPath === hash.slice(1))
      ?? navigationLayout.entries.find((entry) => entry.webPath === path);
    const pluginNavigation = pluginNavigationByScope.get(scope);
    let pageTitle = (navigation && navigationTitle(locale, navigation))
      ?? (pluginNavigation && activePluginIds.has(pluginNavigation.pluginId)
        ? pluginMessage(locale, pluginNavigation.labelKey)
        : routeTitleKey ? t(routeTitleKey) : "");
    if (path === "/files") {
      const folder = fileTrail[0]?.type === "system"
        ? fileTrail.at(-1)
        : undefined;
      pageTitle = folder && !(folder.type === "system" && folder.id === "root")
        ? folder.name
        : t("nav.files");
    } else if (sharedFolderId) {
      pageTitle = fileTrail[0]?.id === sharedFolderId
        ? fileTrail.at(-1)?.name ?? sharedFolderName
        : sharedFolderName;
    } else if (bookContextId && bookContext?.resource.id === bookContextId && bookContext.userId === bootstrap.user.id) {
      pageTitle = bookContext.resource.title;
    }
    const { text } = splitTitleIcon(pageTitle.trim());
    document.title = text ? `${text} · ${bootstrap.siteName}` : siteTitle;
  }, [bootstrap?.siteName, bootstrap?.user?.id, t, locale, hash, resourceId,
    currentDetail?.resource.title, navigationLayout, pluginNavigationByScope, scope,
    bootstrap?.plugins, fileTrail, sharedFolderId, sharedFolderName, bookContextId, bookContext]);
  useEffect(() => {
    const href = documentFavicon(currentDetail?.resource ?? null) ?? siteLogoUrl ?? "/favicon.svg";
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!href || !icon) return;
    const originalHref = icon.href;
    const originalType = icon.type;
    icon.removeAttribute("type");
    icon.href = href;
    return () => { icon.href = originalHref; icon.type = originalType; };
  }, [siteLogoUrl, currentDetail?.resource.title, currentDetail?.resource.kind, currentDetail?.resource.format]);
  useEffect(() => {
    if (!bootstrap?.user) return;
    const beat = () => {
      if (document.visibilityState === "visible" && desktopTabActive())
        void api("/me/heartbeat", "POST").catch(() => {});
    };
    beat();
    const timer = setInterval(beat, 60000);
    document.addEventListener("visibilitychange", beat);
    window.addEventListener(desktopTabVisibilityEvent, beat);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", beat);
      window.removeEventListener(desktopTabVisibilityEvent, beat);
    };
  }, [bootstrap?.user?.id]);
  useEffect(() => {
    if (resourceId && bootstrap?.user)
      void api(`/resources/${resourceId}/visit`, "POST").catch(() => {});
  }, [resourceId, bootstrap?.user?.id]);
  useEffect(() => {
    setLibraryInfo((previous) =>
      previous?.id === containingLibraryId ? previous : null,
    );
    if (!containingLibraryId) return;
    const c = new AbortController();
    void api<Detail>(
      `/resources/${containingLibraryId}`,
      "GET",
      undefined,
      c.signal,
    )
      .then((d) => {
        if (!c.signal.aborted)
          setLibraryInfo(roleRank(d.resource.role) >= 1 ? d.resource : null);
      })
      .catch(() => {});
    return () => c.abort();
  }, [containingLibraryId, refresh, bootstrap?.user?.id]);
  const reload = async () => { refreshResources(); };
  useEffect(() => {
    if (!bootstrapVerified || !bootstrap) return;
    let active = true;
    setDiscoveringPlugins(true);
    void loadWebPlugins(bootstrap)
      .catch((error) => console.error("Plugin discovery failed", error))
      .finally(() => { if (active) setDiscoveringPlugins(false); });
    return () => { active = false; };
  }, [bootstrap, bootstrapVerified]);
  const signedIn = !!bootstrap?.user;
  useEffect(() => {
    if (
      signedIn && bootstrapVerified && !serviceUnavailable &&
      navigator.onLine && canDownloadOfflineShell()
    )
      void downloadOfflineShell().catch(() => {});
  }, [signedIn, bootstrapVerified, serviceUnavailable]);
  useEffect(() => { extensionViews.close(); }, [bootstrap?.user?.id]);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (!signedIn) return;
      if (document.documentElement.dataset.editorShell === "mobile") return;
      if (!e.defaultPrevented && !e.isComposing && e.keyCode !== 229 &&
          !e.altKey && !e.shiftKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setModal("search");
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [signedIn]);
  useEffect(() => {
    let active = true, loadingBootstrap = false, generation = 0;
    let sessionScope = readStartupSession()?.scope;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = (refresh = true) => {
      if (loadingBootstrap || !active) return;
      clearTimeout(retry);
      loadingBootstrap = true;
      const requestGeneration = generation;
      void loadBootstrap(refresh)
        .then((b) => {
          if (!active || requestGeneration !== generation) return;
          if (bootstrapRef.current?.user?.id !== b.user?.id) {
            setDetail(null);
            setLibraryInfo(null);
          }
          setBootstrap(b);
          sessionScope = readStartupSession()?.scope;
          setSiteLogoUrl(b.siteLogoUrl);
          setBootstrapVerified(true);
          setServiceUnavailable(!navigator.onLine);
          setFatal("");
        })
        .catch((e) => {
          if (!active || requestGeneration !== generation) return;
          if (temporarilyUnavailable(e)) {
            setServiceUnavailable(true);
            if (!bootstrapRef.current) {
              const cached = readStartupSession()?.bootstrap;
              if (cached) {
                setBootstrap(cached);
                setFatal("");
              } else setFatal(e.message);
            }
          } else if (e.status === 403 || e.status === 404) {
            clearDocumentStartupCache();
            setBootstrapVerified(false);
            setBootstrap(null);
            setDetail(null);
            setLibraryInfo(null);
            setServiceUnavailable(false);
            setFatal(e.message);
          } else if (!bootstrapRef.current) setFatal(e.message);
          retry = setTimeout(() => load(), 3000);
        })
        .finally(() => {
          loadingBootstrap = false;
          if (active && requestGeneration !== generation) retry = setTimeout(() => load(), 3000);
        });
    };
    const discardSession = () => {
      generation++;
      sessionScope = readStartupSession()?.scope;
      setBootstrapVerified(false);
      setServiceUnavailable(false);
      setDetail(null);
      setLibraryInfo(null);
      setBootstrap(b => b ? { ...b, user: null } : null);
      load();
    };
    const expired = () => {
      clearDocumentStartupCache();
      discardSession();
    };
    const reloadBootstrap = () => load();
    const online = () => { load(); refreshResources(); };
    const offline = () => setServiceUnavailable(true);
    retryConnection.current = online;
    let live = false;
    const stopConnectionMonitor = realtime.subscribe((message) => {
      if (message.type === "connected") live = true;
      if (message.type === "disconnected" && live) {
        live = false;
        if (message.code !== 4401 && navigator.onLine) load();
      }
    });
    const storage = (event: StorageEvent) => {
      if (event.key !== startupSessionKey && event.key !== null) return;
      const session = readStartupSession();
      if (!event.newValue || session?.scope !== sessionScope || session?.bootstrap.user.id !== bootstrapRef.current?.user?.id) {
        invalidateStartupIdentity();
        discardSession();
      }
    };
    const changed = () => {
      const nextHash = location.hash;
      setHash(nextHash);
      setCreateMenu((menu) => menu?.route === nextHash ? menu : null);
      if (localImportRequest.current?.route !== nextHash) localImportRequest.current = null;
      setNavigationOpen(false);
      setMoveRequest(null);
      setModal("");
      const path = nextHash.replace(/^#/, "").split("?")[0] || "/home";
      if (path === "/home" || path === "/offline") load();
      const matchedRoute = webPluginRegistry.resolveRoute(
        path.startsWith("/m/plugins/") ? path.slice(2) : path,
      );
      if (matchedRoute) {
        setScope(pluginRouteScope(matchedRoute.contribution.id));
        setError("");
        return;
      }
      const route = path.slice(1).split(/[/?]/)[0]!;
      if (route === "knowledge") {
        location.hash = "/libraries";
        setScope("libraries");
      } else if (titleKeys[route]) setScope(route);
      else if (pluginNavigationRef.current.has(route)) setScope(route);
      else
      setError("");
    };
    load(false);
    window.addEventListener("hashchange", changed);
    window.addEventListener("session-expired", expired);
    window.addEventListener("profile-required", reloadBootstrap);
    window.addEventListener("site-branding-changed", reloadBootstrap);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    window.addEventListener("storage", storage);
    return () => {
      active = false;
      clearTimeout(retry);
      stopConnectionMonitor();
      window.removeEventListener("hashchange", changed);
      window.removeEventListener("session-expired", expired);
      window.removeEventListener("profile-required", reloadBootstrap);
      window.removeEventListener("site-branding-changed", reloadBootstrap);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      window.removeEventListener("storage", storage);
    };
  }, [refreshResources]);
  useEffect(() => {
    const path = hash.replace(/^#/, "").split("?")[0] || "/home";
    const route = webPluginRegistry.resolveRoute(path);
    if (route) setScope(pluginRouteScope(route.contribution.id));
  }, [hash, routesRevision]);
  useEffect(() => {
    if (!resourceId) {
      setDetail(null);
      setUnavailableResource(undefined);
      return;
    }
    if (!bootstrap) return;
    const controller = new AbortController();
    const requestAccount = bootstrap.user?.id;
    const activeSession = readStartupSession();
    const session = activeSession?.bootstrap.user.id === requestAccount ? activeSession : null;
    const checkedAt = catalogTime();
    let liveResolved = false;
    setLoginResource(null);
    if (detail?.resource.id !== resourceId) {
      setLoading(true);
      if (session) void readOfflineDocument(session, resourceId).then((cached) => {
        if (!cached || controller.signal.aborted || liveResolved) return;
        detailAccount.current = requestAccount;
        setDetail(cached.detail);
        setLibraryInfo(cached.library);
        setLoading(false);
      });
    }
    let retry: ReturnType<typeof setTimeout> | undefined;
    void loadResourceDetail(resourceId, controller.signal)
      .then(async (d) => {
        if (controller.signal.aborted) return;
        liveResolved = true;
        if (d.resource.knowledgeBook) { location.hash = `/knowledge-books/${d.resource.id}`; return; }
        setUnavailableResource(undefined);
        detailAccount.current = requestAccount;
        setDetail(d);
        setLoading(false);
        if (session) void cacheOfflineDocument(session, d, null, checkedAt);
        if (targetComment && /^[a-f0-9-]{36}$/.test(targetComment)) {
          try {
            const context = await api<{ items: Detail["comments"] }>(
              `/resources/${resourceId}/comments?target=${targetComment}`,
              "GET",
              undefined,
              controller.signal,
            );
            d = { ...d, comments: [
              ...new Map(
                [...d.comments, ...context.items].map((c) => [c.id, c]),
              ).values(),
            ] };
          } catch (e) {
            if (!controller.signal.aborted)
              setError("目标评论不存在或已不可访问");
          }
        }
        const libId =
          d.resource.kind === "library" ? d.resource.id : d.resource.library_id;
        let lib = d.resource.kind === "library" ? d.resource : null;
        if (libId && !lib) {
          try {
            lib = (await loadResourceDetail(libId, controller.signal)).resource;
          } catch {}
        }
        if (!controller.signal.aborted) {
          setLibraryInfo(lib);
          setDetail(d);
          if (session && lib) void cacheOfflineDocument(session, d, lib, checkedAt);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted && e.name !== "AbortError") {
          const offline = temporarilyUnavailable(e);
          setUnavailableResource(offline ? resourceId : undefined);
          if ([401, 403, 404].includes(e.status)) {
            liveResolved = true;
            setLoginResource(resourceId);
            if (session) void forgetOfflineDocument(session, resourceId);
            setDetail(null);
          }
          else
            setDetail((previous) =>
              previous?.resource.id === resourceId ? previous : null,
            );
          if (![401, 403, 404].includes(e.status)) retry = setTimeout(() => setRefresh(n => n + 1), 3000);
          if (!offline) setError("");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => { clearTimeout(retry); controller.abort(); };
  }, [resourceId, refresh, !!bootstrap, bootstrap?.user?.id, targetComment]);
  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(errorText(e, t("common.failed")));
    } finally {
      setBusy(false);
    }
  }
  function navigate(next: string, path = `/${next}`) {
    location.hash = path;
    setScope(next);
  }
  function create(kind: "document" | "library", parent?: Pick<Resource, "id" | "kind" | "library_id">, mode: "create" | "import" = "create", anchor?: HTMLElement) {
    const destination = {
      kind,
      parentId: parent?.kind === "document" ? parent.id : null,
      libraryId:
        parent?.kind === "library" ? parent.id : (parent?.library_id ?? null),
    };
    if (kind === "library") {
      setCreation(destination);
      setModal("create");
      return;
    }
    const request = {
      rect: anchor?.getBoundingClientRect() ?? new DOMRect(window.innerWidth / 2, 80, 0, 0),
      destination,
      route: location.hash,
      userId: bootstrap?.user?.id,
    };
    if (mode === "import") pickLocalImport(request);
    else setCreateMenu(request);
  }
  function pickLocalImport(request: DocumentCreateRequest) {
    if (busy || importInFlight.current) return;
    localImportRequest.current = request;
    importInput.current?.click();
  }
  function selectImportFile(request: DocumentCreateRequest, file: File) {
    if (request.route !== location.hash || request.userId !== bootstrap?.user?.id || busy || importInFlight.current) return;
    const formats = documentImportTargets(file.name);
    if (!formats.length) {
      setError(t("create.unsupportedType", { name: file.name }));
      return;
    }
    setError("");
    setCreateMenu({ ...request, selection: { file, formats } });
    if (formats.length === 1) importSelectedFile(request, formats[0]!, file);
  }
  function importSelectedFile(request: DocumentCreateRequest, format: Resource["format"], file: File) {
    if (busy || importInFlight.current) return;
    importInFlight.current = true;
    setImportProgress({ phase: "parsing", message: t("shell.preparingImport") });
    void act(async () => {
      const resource = await createImportedDocument({
        ...request.destination,
        title: file.name.replace(/\.(canvas\.)?[^.]+$/, "").slice(0, 200) || t("shell.untitled"),
        format,
      }, file, setImportProgress);
      setCreateMenu((active) => active?.rect === request.rect ? null : active);
      if (location.hash === request.route) location.hash = "/r/" + resource.id;
    }).finally(() => { importInFlight.current = false; });
  }
  async function prepareMove(resource: Resource) {
    const account = bootstrapRef.current?.user?.id;
    if (!account) return;
    const route = location.hash;
    await act(async () => {
      const rows: Resource[] = [];
      let cursor: string | undefined;
      do {
        const p: Page = await api<Page>(
          `/resources?scope=all&kind=library${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        );
        rows.push(...p.items);
        cursor = p.nextCursor ?? undefined;
      } while (cursor);
      if (route !== location.hash || bootstrapRef.current?.user?.id !== account) return;
      setMoveRequest({ resource, targets: rows, account });
      setModal("move");
    });
  }
  const pluginRoutePath = hash.replace(/^#/, "").split("?")[0] || "/home";
  const matchedPluginRoute = webPluginRegistry.resolveRoute(pluginRoutePath.startsWith("/m/plugins/") ? pluginRoutePath.slice(2) : pluginRoutePath);
  const pluginRoute =
    matchedPluginRoute &&
    activePluginIds.has(matchedPluginRoute.contribution.pluginId)
      ? matchedPluginRoute
      : undefined;
  const adminPluginPage = isAdminNavigationPath(
    navigationLayout.entries,
    pluginRoutePath,
  );
  const pluginPath = pluginRoutePath.startsWith("/plugins/") || navigationLayout.entries.some(
    (entry) => entry.pluginId && entry.webPath?.split("?")[0] === pluginRoutePath,
  );
  const mayBePluginRoute = pluginPath || adminPluginPage || (
    !titleKeys[pluginRoutePath.split("/")[1] ?? ""] &&
    !accountPage && !preferencesPage && !mcpPage && !browserClipperPage
  );
  const waitingForPluginRoute = !matchedPluginRoute && discoveringPlugins && mayBePluginRoute;
  const unavailablePluginRoute = !pluginRoute && (
    !!matchedPluginRoute || (!discoveringPlugins && (pluginPath || adminPluginPage))
  );
  const renderedPluginRoute = pluginRoute?.contribution.render(
      {
        PageHeader: PluginPageHeader,
        sharedFolderName,
        onFileNavigationChange: setFileTrail,
      },
      pluginRoute.match,
    );
  useEffect(() => {
    if(!hash.startsWith("#/browser-connect?") || !bootstrap || bootstrap.user) return;
    sessionStorage.setItem("doca.browser-login.pending",hash);
    const state=new URLSearchParams(hash.split("?")[1]).get("state");
    window.postMessage({source:"doca-browser-auth",state,status:"login-required"},location.origin);
  },[hash,bootstrap]);
  useEffect(() => {
    if (!hash.startsWith("#/desktop-connect?") || !bootstrap || bootstrap.user) return;
    sessionStorage.setItem("doca.desktop-login.pending", hash);
  }, [hash, bootstrap]);
  if (fatal)
    return (
      <main className="auth">
        <div className="auth-card">
          <h1>{t("shell.offline")}</h1>
          <p role="alert">{fatal}</p>
          <button onClick={() => location.reload()}>{t("shell.retry")}</button>
        </div>
      </main>
    );
  if (!bootstrap) return <main className="auth">{t("shell.connecting")}</main>;
  const workspaceOffline = serviceUnavailable || (!!resourceId && unavailableResource === resourceId);
  if (bootstrap.user && !bootstrap.needsProfile && !mobileShell && (offlinePage || (workspaceOffline && !currentDetail))) {
    return (
      <OfflineWorkspace
        key={bootstrap.user.id}
        accountId={bootstrap.user.id}
        offline={workspaceOffline}
        missingDocument={!!resourceId && !currentDetail}
        retry={() => retryConnection.current()}
      />
    );
  }
  if (ticketsPage && !bootstrap.user)
    return (
      <main>
        <Tickets ticketId={ticketId} />
      </main>
    );
  if (hash === "#/auth/complete")
    return (
      <AuthCompletion
        done={async (status) => {
          setBootstrap(await api("/bootstrap"));
          const browserPending=sessionStorage.getItem("doca.browser-login.pending");
          if(browserPending?.startsWith("#/browser-connect?")) {location.hash=browserPending;return;}
          const desktopPending = sessionStorage.getItem("doca.desktop-login.pending");
          if (desktopPending?.startsWith("#/desktop-connect?")) { location.hash = desktopPending; return; }
          const token = rememberedShareToken();
          const documentLocation = takeLoginDocument();
          location.hash = ["linked", "security_verified"].includes(status)
            ? "/account"
            : documentLocation ?? (token ? "/s/" + token : "/home");
        }}
      />
    );
  if (hash === "#/auth/error")
    return (
      <main className="auth">
        <section className="auth-card">
          <h2>{t("shell.authFailed")}</h2>
          <p>
            {t("shell.authFailedBody")}
          </p>
          <BackLink fallback={bootstrap.user ? "/account" : "/home"}>
            {bootstrap.user ? t("shell.backProfile") : t("shell.backLogin")}
          </BackLink>
        </section>
      </main>
    );

  if (!bootstrap.user && resourceId && !currentDetail && loginResource !== resourceId)
    return <main className="auth">{t("shell.connecting")}</main>;
  if (!bootstrap.user && (!resourceId || loginResource === resourceId))
    return (
      <Login
        bootstrap={bootstrap}
        siteLogoUrl={siteLogoUrl}
        logged={async () => {
          setBootstrap(await api("/bootstrap"));
          const documentLocation = takeLoginDocument();
          const token = rememberedShareToken();
          if (resourceId) return;
          if (hash.split("?")[0] === "#/shared-files/join" || hash.startsWith("#/browser-connect?")) return;
          if (hash.startsWith("#/desktop-connect?")) return;
          if(token) location.hash = "/s/" + token;
          else if (documentLocation) location.hash = documentLocation;
          else await navigateToDefaultHome().catch(()=>{location.hash="/home"});
        }}
      />
    );
  if(hash.startsWith("#/browser-connect?") && bootstrap.user) return <BrowserClipperConnect/>;
  if (hash.startsWith("#/desktop-connect?") && bootstrap.user) return <DesktopConnect />;
  if (hash.startsWith("#/m/plugins/") && bootstrap.user) return <main className="mobile-plugin-page">{renderedPluginRoute ?? <p>{t("navigation.unavailable")}</p>}</main>;
  if (shareInvitation)
    return (
      <main className="auth">
        <section className="auth-card" aria-labelledby="share-invitation-title">
          <h1 id="share-invitation-title">{t("shell.inviteTitle")}</h1>
          <p>
            {t("shell.inviteBody", {
              kind: shareInvitation.kind === "library" ? t("shell.inviteKind.library") : t("shell.inviteKind.document"),
              title: shareInvitation.title,
              role: shareInvitation.role,
            })}
          </p>
          <p className="subtle">
            {t("shell.inviteHint")}
          </p>
          <div className="auth-actions">
            <button
              className="primary"
              onClick={() => {
                const token = rememberedShareToken();
                if (!token) {
                  setError(t("shell.inviteExpired"));
                  return;
                }
                void api<{ id: string; kind?: string }>("/share/redeem", "POST", {
                  token,
                  accept: true,
                })
                  .then((r) => {
                    setShareInvitation(null);
                    try { sessionStorage.removeItem("doca.pending-share-token"); } catch {}
                    location.hash = "/r/" + r.id;
                  })
                  .catch((e) => setError(e.message));
              }}
            >
              {t("shell.inviteAccept")}
            </button>
            <button
              onClick={() => {
                setShareInvitation(null);
                try { sessionStorage.removeItem("doca.pending-share-token"); } catch {}
                location.hash = "/home";
              }}
            >
              {t("shell.inviteLater")}
            </button>
          </div>
          <Feedback message={error} tone="error" />
        </section>
      </main>
    );
  if (
    bootstrap.user &&
    bootstrap.needsProfile &&
    (!(adminPage || adminPluginPage) || !!bootstrap.forcedLoginMethod)
  )
    return (
      <AccountOnboarding
        done={async () => {
          setBootstrap(await api("/bootstrap"));
          await reload();
        }}
      />
    );
  const user = bootstrap.user;
  const hashPath = hash.split("?")[0];
  const compactFlag = compactFlagTransition(hash, compactSticky, location.search);
  const compactMode = !!user
    && isCompactWorkspaceSurface(hash)
    && compactFlag !== "clear"
    && (isCompactWorkspaceRoute(hash, location.search) || compactSticky);

  const displayName = user?.display_name || user?.public_id || user?.id || "用户";
  if (user && (adminPage || adminPluginPage || accountPage || preferencesPage || mcpPage || browserClipperPage))
    return (
      <div className={`settings-shell ${compactMode ? "compact-settings-shell" : ""} ${(adminPage || adminPluginPage) && adminNavigationCollapsed ? "admin-navigation-collapsed" : ""}`} data-workspace-layout={compactMode ? "compact" : undefined}>
        <header className="settings-shell-header">
          {(adminPage || adminPluginPage) && <button className="icon" title={adminNavigationCollapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")} aria-label={adminNavigationCollapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")} aria-expanded={!adminNavigationCollapsed} onClick={() => setAdminNavigationCollapsed(!adminNavigationCollapsed)}><PanelLeft size={19} /></button>}
          <BackLink fallback="/home" className="settings-back">
            <ArrowLeft size={18} /> {t("account.workspace")}
          </BackLink>
          <div className="global-header-tools">
          <NavigationArea slot="web.topRight" action="other"/>
          <MoreNavigation />
          <Notifications />
          <LocaleSwitch />
          <AccountMenu
            showWorkspaceLink
            refresh={refreshMe}
            user={user}
            me={me}
            onError={setError}
            logout={() => void api("/auth/logout", "POST")
              .then(() => {
                setBootstrap({ ...bootstrap, user: null });
                setMe(null);
                location.hash = "/home";
              })
              .catch((e) => setError(e.message))}
          />
          </div>
        </header>
        {error && <Feedback message={error} tone="error" />}
        {adminPage ? (
          user.admin ? (
            <LazyContent><Admin activePluginIds={activePluginIds} /></LazyContent>
          ) : (
            <section className="empty">
              {t("shell.adminOnly")}<a href="#/home">{t("shell.homeLink")}</a>
            </section>
          )
        ) : adminPluginPage ? (
          user.admin ? (
            <section className="admin-console">
              <div className="admin-layout">
                <nav className="admin-nav" aria-label={t("admin.nav")}>
                  <NavigationArea slot="web.admin" />
                  <div className="admin-nav-note">
                    <LockKeyhole size={16} />
                    <p>{t("admin.navNote")}</p>
                  </div>
                </nav>
                <main className="admin-content">
                  {unavailablePluginRoute ? (
                    <section className="empty">
                      <p>{t("shell.pluginUnavailable")}</p>
                      <a href="#/admin">{t("admin.title")}</a>
                    </section>
                  ) : (
                    waitingForPluginRoute
                      ? <p className="empty" role="status">{t("plugins.loading")}</p>
                      : renderedPluginRoute
                  )}
                </main>
              </div>
            </section>
          ) : (
            <section className="empty">
              {t("shell.adminOnly")}<a href="#/home">{t("shell.homeLink")}</a>
            </section>
          )
        ) : (
          <div className="personal-settings-layout">
            <aside className="personal-settings-nav">
              <div className="settings-identity">
                <Avatar
                  name={displayName}
                  avatar={me?.preferences.avatar}
                  assetId={me?.preferences.avatar_asset_id}
                />
                <strong>{displayName}</strong>
                <small>{t("shell.yourAccount")}</small>
              </div>
              <a className={accountPage ? "active" : ""} href="#/account">
                <UserRound size={18} />
                {t("shell.profileSecurity")}
              </a>
              <a
                className={preferencesPage ? "active" : ""}
                href="#/preferences"
              >
                <Settings size={18} />
                {t("settings.appearance")}
              </a>
              <a className={mcpPage ? "active" : ""} href="#/mcp"><Settings size={18} />{t("mcp.title")}</a>
              <a className={browserClipperPage ? "active" : ""} href="#/browser-assistant"><Settings size={18} />{t("clipper.title")}</a>
              <p>{t("shell.settingsHint")}</p>
            </aside>
            <main className="personal-settings-content">
              {me ? (
                browserClipperPage ? <BrowserClipperSettings /> : mcpPage ? <McpSettings /> : accountPage ? (
                  <Profile
                    me={me}
                    saved={refreshMe}
                    passwordForm={
                      <Account
                        user={user}
                        logout={() =>
                          setBootstrap({ ...bootstrap, user: null })
                        }
                      />
                    }
                  />
                ) : (
                  <PersonalSettings me={me} saved={refreshMe} />
                )
              ) : (
                <p className="empty">{t("shell.loadingSettings")}</p>
              )}
            </main>
          </div>
        )}
      </div>
    );
  // The workspace area itself renders the plugin loading, unavailable and plugin
  // page states, so a compact tab keeps its shell on those routes too instead of
  // flashing the ordinary layout while plugin discovery settles.
  const compactWorkspace = compactMode;
  const compactReading = compactWorkspace && currentDetail?.resource.kind === "document" && (documentMode.readOnly || phoneEditor);
  const format = currentDetail?.resource.format;
  const commentInToolbar = compactWorkspace && documentHeader && format === "markdown" && !documentMode.readOnly;
  const commentInHeader = compactWorkspace && documentHeader &&
    (format === "spreadsheet" || (format === "markdown" && documentMode.readOnly)
      || (dsh && !mobileShell && format === "rich_text"));
  const openCreateMenu = createMenu?.route === hash && createMenu.userId === user?.id ? createMenu : null;
  const showSidebar = (user || currentLibraryId) && !sharedPersonalView && !personalDocumentPage && !mobileShell
    && (!compactWorkspace || (!!currentLibraryId && compactTreeOpen));
  const showLibraryDirectory = !!currentLibraryId && (!workspaceOffline || (directoryPaging === true && !!currentDetail));
  const resizeLibrarySidebar = showSidebar && !!currentLibraryId && desktopNavigation
    && !navigationCollapsed && !compactWorkspace && showLibraryDirectory;
  // A compact document header keeps the way back to the documents with the title.
  const documentBack = (
    <BackLink
      fallback="/documents"
      className="icon document-back-button"
      aria-label={t("workspace.backDocuments")}
      title={t("workspace.backDocuments")}
    >
      <ArrowLeft size={19} />
    </BackLink>
  );
  // The account-level tools of the header. A compact header places them beside the
  // workspace tabs, so that a document's own actions get the row below, and hosts the
  // language choice in the account menu.
  const headerTools = user ? (
    <div className="global-header-tools">
      {!workspaceOffline && !documentHeader && (["home", "documents", "libraries"].includes(scope) || currentLibraryId) && (
        <button className="tl-entry" aria-label={t("templates.library")} title={t("templates.library")} onClick={() => {
          setCreation({ kind: "document", parentId: null, libraryId: currentLibraryId ?? null });
          setTemplateFormat("library");
        }}>
          <LayoutGrid size={16} aria-hidden />{!compactWorkspace && <span>{t("templates.library")}</span>}
        </button>
      )}
      {compactWorkspace ? (
        <>
          <details className="menu compact-create-menu" ref={compactCreateMenu}>
            <summary aria-label={t("workspace.create")} title={t("workspace.create")}>
              <Plus size={18} aria-hidden="true" />
            </summary>
            <div className="menu-items">
              <button onClick={(event) => {
                event.currentTarget.closest("details")?.removeAttribute("open");
                create("document", undefined, "create", event.currentTarget);
              }}>
                <Plus size={14} aria-hidden="true" />{t("home.newDocument")}
              </button>
              <button onClick={(event) => {
                const menu = event.currentTarget.closest("details");
                menu?.removeAttribute("open");
                create("document", undefined, "import", menu?.querySelector("summary") ?? event.currentTarget);
              }}>
                <Upload size={14} aria-hidden="true" />{t("create.importLocal")}
              </button>
              <button onClick={(event) => {
                event.currentTarget.closest("details")?.removeAttribute("open");
                create("library", undefined, "create", event.currentTarget);
              }}>
                <BookOpen size={14} aria-hidden="true" />{t("home.createLibrary")}
              </button>
            </div>
          </details>
          <button
            type="button"
            className="icon compact-search-button"
            aria-label={t("common.search")}
            title={t("common.search")}
            onClick={() => setModal("search")}
          >
            <Search size={18} aria-hidden="true" />
          </button>
          <details className="menu compact-more-menu" ref={compactMoreMenu}>
            <summary aria-label={t("navigation.more")} title={t("navigation.more")}>
              <LayoutGrid size={18} aria-hidden="true" />
            </summary>
            <div className="menu-items compact-more-items">
              <section className="compact-more-section">
                <NavigationArea slot="web.left" data={compactNavigation.pages} />
                <PluginSlot slot="global.leftMore" scope="global" display="both" />
              </section>
              <section className="compact-more-section">
                <NavigationArea slot="web.left" data={compactNavigation.tools} />
                <PluginSlot slot="global.more" scope="global" display="both" />
              </section>
            </div>
          </details>
          <Notifications />
        </>
      ) : (
        <>
          <NavigationArea slot="web.topRight" action="other" />
          <MoreNavigation />
          <Notifications />
        </>
      )}
      {/* A compact header offers the language inside the account menu instead. */}
      {!compactWorkspace && <LocaleSwitch />}
      <AccountMenu
        refresh={refreshMe}
        user={user}
        me={me}
        onError={setError}
        logout={() => void api("/auth/logout", "POST")
          .then(() => {
            setBootstrap({ ...bootstrap, user: null });
            setMe(null);
            location.hash = "/home";
          })
          .catch((e) => setError(e.message))}
      >
        {compactWorkspace && <LocaleSwitch icon />}
      </AccountMenu>
    </div>
  ) : (
    <a href="#/home">{t("shell.signIn")}</a>
  );
  return (
    <RichSnapshotContext.Provider value={richSnapshot}>
    <DocumentModeContext.Provider value={documentMode}>
    <FitPaneContext.Provider value={compactWorkspace}>
    <AIProvider hideDocumentActions={dsh} userId={user?.id} resource={assistantResource} hash={hash} contextLoading={!!bookContextId && !assistantResource} onResourcesChanged={refreshResources}>
    <div
      className={`app-shell ${mobileShell ? "mobile-editor-shell" : ""} ${(!user && !currentLibraryId) || sharedPersonalView ? "public-view" : ""} ${personalDocumentPage ? "personal-document-view" : ""} ${resourceId ? "document-view" : ""} ${["spreadsheet", "canvas", "presentation"].includes(detail?.resource.format ?? "") ? "spreadsheet-view surface-view" : ""} ${navigationOpen ? "navigation-expanded" : ""} ${navigationCollapsed ? "navigation-collapsed" : ""} ${resizeLibrarySidebar ? "library-split-view" : ""}`}
      data-phone-rich={phoneRich ? "" : undefined}
      data-phone-editor={phoneEditor ? "" : undefined}
      data-workspace-layout={compactWorkspace ? "compact" : undefined}
    >
      {showSidebar && (
        <>
          {compactWorkspace && (
            <button
              type="button"
              className="compact-sidebar-scrim"
              aria-label={t("nav.collapseSidebar")}
              onClick={() => setCompactTreeOpen(false)}
            />
          )}
          <aside
            className={`sidebar ${currentLibraryId ? "library-sidebar" : ""} ${compactWorkspace ? "compact-sidebar-overlay" : ""}`}
            id={compactWorkspace ? "compact-library-sidebar" : resizeLibrarySidebar ? "library-sidebar" : undefined}
            aria-label={compactWorkspace ? libraryTitle : undefined}
          >
          <div className="library-brand-row">
            {currentLibraryId ? (
              user ? (
              <BackLink
                fallback="/libraries"
                className="brand"
                title={libraryTitle}
              >
                <span className="library-back-arrow">
                  <ArrowLeft size={20} />
                </span>
                <span title={libraryTitle}>{libraryTitle}</span>
              </BackLink>
              ) : (
              <a href={`#/r/${currentLibraryId}`} className="brand" title={libraryTitle}>
                <span title={libraryTitle}>{libraryTitle}</span>
              </a>
              )
            ) : (
              <a
                href="#/home"
                className="brand"
                title={bootstrap.siteName}
              >
                <SiteLogo url={siteLogoUrl} />
                <span title={bootstrap.siteName}>{bootstrap.siteName}</span>
              </a>
            )}
            {user && currentLibraryId && (
              <LibraryFavorite key={currentLibraryId} id={currentLibraryId} />
            )}
            <button
              className="icon navigation-toggle sidebar-navigation-toggle"
              title={desktopNavigation || navigationOpen ? t("nav.collapseSidebar") : t("nav.expandSidebar")}
              aria-label={desktopNavigation || navigationOpen ? t("nav.collapseSidebar") : t("nav.expandSidebar")}
              aria-expanded={desktopNavigation ? !navigationCollapsed : navigationOpen}
              onClick={() => desktopNavigation ? setNavigationCollapsed(true) : setNavigationOpen(!navigationOpen)}
            >
              <PanelLeft size={16} />
            </button>
          </div>
          {user && <button className="sidebar-search" onClick={() => setModal("search")}>
            <Search size={17} />
            <span>{t("common.search")}</span>
            <kbd>⌘ K</kbd>
          </button>}
          {user && workspaceOffline && (
            <nav>
              <a href="#/offline" title={t("offline.title")}>
                <WifiOff size={17} aria-hidden="true" />
                <span>{t("offline.title")}</span>
              </a>
            </nav>
          )}
          {currentLibraryId && canManageLibrary && !workspaceOffline && (
            <nav>
              <a
                className={`library-settings-nav${librarySettingsPage ? " active" : ""}`}
                href={librarySettingsUrl(currentLibraryId)}
                aria-label={t("nav.librarySettings")}
                title={t("nav.librarySettings")}
              >
                <Settings size={18} />
                <span>{t("nav.librarySettings")}</span>
              </a>

            </nav>
          )}
          {user && !currentLibraryId && !workspaceOffline && (
            <nav>
              <button
                type="button"
                className="sidebar-create-entry"
                title={t("nav.create")}
                aria-label={t("nav.create")}
                aria-haspopup="dialog"
                onClick={(event) => create("document", undefined, "create", event.currentTarget)}
              >
                <span className="sidebar-create-plus" aria-hidden="true">
                  <Plus size={16} strokeWidth={2.6} />
                </span>
                <span className="sidebar-create-label">{t("nav.create")}</span>
              </button>
              <PinnedDocuments refresh={refresh} />
              <LeftNavigation />
            </nav>
          )}
          {showLibraryDirectory && <div className="sidebar-tree-heading" inert={workspaceOffline}>
            <button
              onClick={() => { location.hash = "/r/" + currentLibraryId; }}
            >
              {t("nav.contents")}
            </button>
            {libraryInfo && roleRank(libraryInfo.role) >= 3 && <button
              className="icon"
              aria-label={t("nav.newLibraryDocument")}
              onClick={(event) => create("document", libraryInfo, "create", event.currentTarget)}
            >
              <Plus size={17} />
            </button>}
          </div>}
          {showLibraryDirectory && directoryPaging !== null && <DocumentTree
            key={(user?.id ?? "anonymous") + ":" + currentLibraryId + ":" + directoryPaging}
            paged={directoryPaging}
            refresh={directoryPaging ? directoryRevision : refresh}
            suspended={workspaceOffline}
            userId={user?.id ?? "anonymous"}
            selected={currentDetail?.resource.id}
            libraryId={currentLibraryId}
            knowledgeEnabled={false}
            accountActions={!!user}
            move={prepareMove}
            create={(r, anchor) => create("document", r, "create", anchor)}
            changed={() => setRefresh((n) => n + 1)}
          />}
          </aside>
          {resizeLibrarySidebar && <LibrarySidebarResize sidebarId="library-sidebar" />}
        </>
      )}
      <main className="workspace">
        {user && !compactWorkspace && <NavigationArea slot="web.right"/>}
        <header className={`topbar ${documentHeader ? "" : "workspace-topbar"}`}
          data-reading-tools={compactReading ? (readingTools ? "open" : "closed") : undefined}>
          <div className="document-topbar-title">
            {pluginRoute && <div id="plugin-page-header-title" className="plugin-page-header-title" />}
            {compactWorkspace ? (
              <nav className="compact-workspace-nav">
                <a href={`#/documents?${compactWorkspaceQuery}`} aria-current={hashPath === "#/documents" ? "page" : undefined}>
                  {t("nav.documents")}
                </a>
                <a href={`#/libraries?${compactWorkspaceQuery}`} aria-current={hashPath === "#/libraries" ? "page" : undefined}>
                  {t("home.libraries")}
                </a>
                {currentLibraryId && !workspaceOffline && (
                  <button
                    type="button"
                    aria-label={t("nav.contents")}
                    aria-expanded={compactTreeOpen}
                    aria-controls="compact-library-sidebar"
                    onClick={() => setCompactTreeOpen(true)}
                  >
                    <ListTree size={15} />
                    <span className="compact-contents-label">{t("nav.contents")}</span>
                  </button>
                )}
              </nav>
            ) : user && !resourceId && <NavigationArea slot="web.top"/>}
            {/* A document header opens its title box into the header's rows and keeps the
             * account tools with the tabs, so that focus follows the rows and the
             * document's actions close the header. A list header keeps them at its end. */}
            {compactWorkspace && documentHeader && headerTools}
            {!compactWorkspace && (user || currentLibraryId) && desktopNavigation && navigationCollapsed && (
              <button
                className="icon navigation-toggle"
                title={(desktopNavigation ? !navigationCollapsed : navigationOpen) ? t("nav.collapseSidebar") : t("nav.expandSidebar")}
                aria-label={(desktopNavigation ? !navigationCollapsed : navigationOpen) ? t("nav.collapseSidebar") : t("nav.expandSidebar")}
                aria-expanded={desktopNavigation ? !navigationCollapsed : navigationOpen}
                onClick={() => desktopNavigation ? setNavigationCollapsed(!navigationCollapsed) : setNavigationOpen(!navigationOpen)}
              >
                <PanelLeft size={19} />
              </button>
            )}
            {!compactWorkspace && personalDocumentPage && documentBack}
            {librarySystemPage && <div className="files-topbar-title knowledge-topbar-title"><BookOpenCheck size={20}/><h1>{t("nav.librarySystem")}</h1></div>}
            {!resourceId && scope === "knowledge-books" && <div id="knowledge-books-header-title" />}
            {!resourceId && scope === "ai" && <div id="ai-header-slot" />}

            {!resourceId && pluginRoute && (scope === "files" || scope === "shared-files") && user && (
              <div className="files-topbar-title">
                {scope === "shared-files" ? <FolderSymlink size={17} aria-hidden="true" /> : <FolderOpen size={17} aria-hidden="true" />}
                <strong>{scope === "shared-files" ? (sharedFolderId ? sharedFolderName : t("nav.sharedFiles")) : t("nav.files")}</strong>
                {(scope === "files" || sharedFolderId) && <><span className="files-topbar-separator">/</span>
                <nav aria-label={t("nav.folderPath")}>
                  {fileTrail.slice(sharedFolderId ? 1 : 0).map((item, index) => {
                    const label = item.type === "system" && item.id === "root" ? t("nav.files") : item.name;
                    return (
                    <span key={`${item.type}:${item.id}`}>
                      {index > 0 && <span className="files-topbar-chevron">/</span>}
                      <button type="button" title={label} onClick={() => openFileTrail(index + (sharedFolderId ? 1 : 0))}>
                        {label.length > 18 ? `…${label.slice(-17)}` : label}
                      </button>
                    </span>
                    );
                  })}
                </nav></>}
              </div>
            )}
            {documentHeader && <div className="document-title-lines">
              <div className="document-name-line">
                {compactWorkspace && (personalDocumentPage || compactReading) && documentBack}
                <div
                  className="document-name-value"
                  key="document-title"
                  data-resource-title={resourceId ?? scope}
                >
                  {detail &&
                  detail.resource.id === resourceId &&
                  detail.resource.kind === "document" &&
                  ["rich_text", "markdown", "spreadsheet", "canvas", "presentation"].includes(
                    detail.resource.format,
                  ) &&
                  roleRank(detail.resource.role) >= 3 && !documentMode.readOnly ? (
                    <DocumentName
                      key={resourceId}
                      resource={detail.resource}
                      changed={refreshResources}
                    />
                  ) : (
                    <strong title={headerTitle}>{headerTitle}</strong>
                  )}
                </div>
                {resourceId && detail?.resource.id === resourceId && detail.resource.kind === "document" && <ResourceAccessTag state={detail.resource.access_state} />}
                {resourceId &&
                  detail &&
                  detail.resource.kind === "document" &&
                  detail.resource.id === resourceId &&
                  user && (
                    <DocumentReactionButtons
                      resource={{
                        ...detail.resource,
                        favorite: detail.favorite,
                        pinned: detail.pinned,
                      }}
                      size={18}
                      onChange={(patch) =>
                        setDetail((current) =>
                          current?.resource.id === resourceId ? { ...current, ...patch } : current,
                        )
                      }
                      onError={setError}
                    />
                  )}
                {resourceId && detail?.resource.id === resourceId &&
                  detail.resource.kind === "document" && (
                    <LastEdited key={resourceId} detail={detail} currentUserId={user?.id} />
                  )}
                <span id="document-save-status" />
                {!mobileShell && (phoneAI || phoneEditor) && <span className="phone-doc-actions" ref={setPhoneActions} />}
                {compactReading && (
                  <button type="button" className="icon compact-reading-toggle"
                    title={t("home.compact.navigation")} aria-label={t("home.compact.navigation")}
                    aria-expanded={readingTools} onClick={() => setReadingTools(open => !open)}>
                    <ChevronDown size={17} />
                  </button>
                )}
              </div>
              {librarySettingsPage &&
                currentDetail?.resource.kind === "library" && (
                  <span className="library-settings-owner">
                    {currentDetail.resource.title}
                    {currentDetail.resource.owner_id && (
                      <>
                        {" "}
                        · {t("shell.owner")}{" "}
                        <UserBadge
                          id={currentDetail.resource.owner_id}
                          name={currentDetail.ownerName}
                        />
                      </>
                    )}
                  </span>
                )}
            </div>}
          </div>
          <div className="inline document-topbar-actions">
            {pluginRoute && <div id="plugin-page-header-actions" className="plugin-page-header-actions" />}
            {!resourceId && scope === "knowledge-books" && <div id="knowledge-books-header-actions" />}

            {!resourceId && scope === "shared-files" && sharedFolderId && <span id="files-header-actions" />}
            {resourceId &&
              detail?.resource.id === resourceId &&
              detail.resource.kind === "document" && (
                <DocumentPeople key={`people:${resourceId}`} id={resourceId} />
              )}
            {resourceId && <span id="document-search-slot" />}
            {commentInHeader && <span className="compact-comment-slot" ref={setCommentToggle} />}
            {resourceId &&
              detail &&
              detail.resource.kind === "document" &&
              detail.resource.id === resourceId && (
                <>
                  {
                    <div className="resource-actions">
                      <button
                        className="primary share-button"
                        data-permissions-trigger
                        aria-label={t("shell.share")}
                        onClick={() =>
                          setModal(modal === "permissions" ? "" : "permissions")
                        }
                      >
                        <ShieldCheck size={16} />
                        <span className="share-button-label">{t("shell.share")}</span>
                      </button>
                      <DocumentModeSwitch />
                      {user && (
                        <DocumentMore
                          openTemplates={() => {
                            setCreation({ kind: "document", parentId: null, libraryId: currentLibraryId ?? null });
                            setTemplateFormat("personal");
                          }}
                          entryChanged={async () => {
                            await reload();
                          }}
                          detail={detail}
                          move={prepareMove}
                          transfer={() => setModal("transfer")}
                          remove={() => setModal("trash")}
                        />
                      )}
                    </div>
                  }
                </>
              )}

            {!compactWorkspace && headerTools}
            {compactWorkspace && !documentHeader && headerTools}
          </div>
        </header>
        <CommentToggleSlot.Provider value={commentToggle}>
        <AIDocumentLayout
          disabled={phoneAI || (dsh && documentHeader)}
          format={detail?.resource.kind === "document" ? detail.resource.format : undefined}
          surface={
            scope === "knowledge-books" ? "knowledge" : !resourceId && user && (scope === "files" || (scope === "shared-files" && !!sharedFolderId))
              ? "files"
              : undefined
          }
        >
        {resourceId && <div id="editor-offline-slot" role="status" />}
        {resourceId && <div id="editor-toolbar-slot" hidden={documentMode.readOnly && !(mobileShell && phoneEditor)}>
          {commentInToolbar && <span className="compact-comment-slot" ref={setCommentToggle} />}
        </div>}
        {user && detail?.resource.kind === "document" && <PluginSlot slot="document.toolbar" scope="document" resource={detail.resource} />}
        {user && libraryInfo && <PluginSlot slot="library.toolbar" scope="library" resource={libraryInfo} />}
        {error && <Feedback message={error} tone="error" />}
        {resourceId && <div id="editor-paste-notice-slot" />}
        <div className="plugin-content-layout">
        <div
          className={
            "main-scroll" +
            (renderedPluginRoute !== undefined
              ? " plugin-scroll-host"
              : !resourceId && scope === "knowledge-books"
                ? " knowledge-books-scroll-host"
              : !resourceId && scope === "home"
                ? " workspace-home-scroll"
                : !resourceId && scope !== "trash"
                  ? " dashboard-scroll-host"
                  : "")
          }
        >
          {user && <SubscribeLibraryHost />}

          {!resourceId && user && waitingForPluginRoute ? (
            <p className="empty" role="status">{t("plugins.loading")}</p>
          ) : !resourceId && user && unavailablePluginRoute ? (
            <section className="empty">
              <p>{t("shell.pluginUnavailable")}</p>
              <a href="#/home">{t("shell.homeLink")}</a>
            </section>
          ) : !resourceId &&
            user &&
            pluginRoute &&
            renderedPluginRoute !== undefined ? (
            renderedPluginRoute
          ) : !resourceId && scope === "home" && user ? (
            <><NavigationArea slot="web.home"/><WorkspaceHome name={user.display_name} /></>
          ) : !resourceId && (scope === "discover" || scope === "collected") && user ? (
            <LazyContent><DiscoveryPage key={scope + hash} collected={scope === "collected"} /></LazyContent>
          ) : !resourceId && scope === "groups" && user ? (
            <LazyContent><GroupsPage key={user.id} userId={user.id} hash={hash} /></LazyContent>
          ) : !resourceId && scope === "knowledge-books" && (user || /^#\/knowledge-books\/[0-9a-f-]{36}/i.test(hash)) ? (
            <LazyContent><KnowledgeBooksPage id={hash.replace(/^#\/knowledge-books\/?/, "").split("?")[0] || undefined} /></LazyContent>
          ) : !resourceId && scope === "ai" ? (
            <LazyContent><AIChat full /></LazyContent>
          ) : ticketsPage ? (
            <Tickets ticketId={ticketId} />
          ) : resourceId ? (
            loading && !currentDetail ? (
              <div className="empty">{t("nav.opening")}</div>
            ) : currentDetail ? (
              <>
                {currentDetail.resource.kind === "library" ? (
                  librarySettingsPage ? (
                    <LibrarySettings detail={currentDetail} changed={reload} />
                  ) : librarySystemPage ? (
                    <LibrarySystemPage detail={currentDetail} changed={reload} />
                  ) : (
                    <LibraryLanding
                      paged={directoryPaging}
                      resource={currentDetail.resource}
                      create={(anchor) => create("document", currentDetail.resource, "create", anchor)}
                    />
                  )
                ) : (
                  <Suspense fallback={<p className="empty">{t("shell.loadingEditor")}</p>}>
                    <CommentReactionContext.Provider value={reactToComment}>
                      <DocumentEditor
                        detail={currentDetail}
                        embedded={mobileShell}
                        phone={phone}
                        phoneActions={phoneActions}
                        targetComment={targetComment}
                        loadMoreComments={loadMoreComments}
                        user={user}
                        changed={refreshResources}
                        discussion={!["spreadsheet", "canvas", "presentation"].includes(currentDetail.resource.format) && (
                          <Comments
                            key={currentDetail.resource.id}
                            targetComment={targetComment}
                            loadMoreComments={loadMoreComments}
                            detail={currentDetail}
                            user={user}
                            act={act}
                            busy={busy}
                          />
                        )}
                      />
                    </CommentReactionContext.Provider>
                  </Suspense>
                )}

                {user && currentDetail.resource.kind === "document" && <>
                  <PluginSlot slot="document.status" scope="document" resource={currentDetail.resource} />
                  <PluginSlot slot="resource.details" scope="document" resource={currentDetail.resource} />
                </>}
              </>
            ) : (
              <AccessGate key={resourceId} id={resourceId} user={!!user} />
            )
          ) : (
            <Dashboard key={scope}
              section={scope}
              currentUserId={user?.id}
              refresh={refresh}
              preferences={me?.preferences}
              create={(kind, anchor) => create(kind, undefined, "create", anchor)}
              upload={(anchor) => create("document", undefined, "import", anchor)}
              changed={refreshResources}
            />
          )}
        </div>
        {user && !loading && detail?.resource.kind === "document" && <PluginSlot slot="document.sidebar" scope="document" resource={detail.resource} />}
        </div>
        </AIDocumentLayout>
        </CommentToggleSlot.Provider>
      </main>
      {user && (
        <input
          ref={importInput}
          type="file"
          hidden
          aria-label={t("create.importLocal")}
          accept={documentImportExtensions.join(",")}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            const request = localImportRequest.current;
            localImportRequest.current = null;
            if (request && file) selectImportFile(request, file);
          }}
        />
      )}
      {openCreateMenu && (
        <CreatePopover
          rect={openCreateMenu.rect}
          close={() => setCreateMenu(null)}
          selection={openCreateMenu.selection}
          busy={busy}
          progress={importProgress}
          chooseLocal={() => pickLocalImport(openCreateMenu)}
          selectFile={(file) => selectImportFile(openCreateMenu, file)}
          choose={(format) => {
            if (openCreateMenu.selection) {
              importSelectedFile(openCreateMenu, format, openCreateMenu.selection.file);
            } else {
              setCreateMenu(null);
              setCreation(openCreateMenu.destination);
              setTemplateFormat(format);
            }
          }}
        />
      )}
      {templateFormat && (
        <TemplatePicker
          key={user?.id}
          format={templateFormat}
          parentId={creation.parentId}
          libraryId={creation.libraryId}
          close={() => setTemplateFormat(null)}
          created={(id) => {
            setTemplateFormat(null);
            refreshResources();
            location.hash = "/r/" + id;
          }}
        />
      )}
      {user && modal === "search" && (
        <GlobalSearch
          close={() => { setModal(""); setSearchSeed(""); }}
          initialQuery={searchSeed}
          initialLibraryIds={currentLibraryId ? [currentLibraryId] : []}
        />
      )}
      {modal === "cover" && detail && (
        <CoverDialog
          resource={detail.resource}
          close={() => setModal("")}
          saved={refreshResources}
        />
      )}
      {modal === "trash" && detail && (
        <ResourceActionDialog
          resource={detail.resource}
          action="trash"
          close={() => setModal("")}
          saved={refreshResources}
        />
      )}
      {(modal === "create" || modal === "rename") && (
        <Dialog
          title={
            modal === "rename"
              ? t("shell.rename")
              : creation.kind === "library"
                ? t("shell.createLibrary")
                : t("shell.createDocument")
          }
          close={() => setModal("")}
          className="modal-compact"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              void act(async () => {
                if (modal === "rename" && detail) {
                  await api(`/resources/${detail.resource.id}`, "PATCH", {
                    title: data.get("title"),
                    version: detail.resource.version,
                  });
                } else {
                  const r = await api<Resource>("/resources", "POST", {
                    ...creation,
                    title: data.get("title"),
                    format: data.get("format") ?? "rich_text",
                  });
                  location.hash = `/r/${r.id}`;
                }
                setModal("");
              });
            }}
          >
            <label htmlFor="resource-dialog-title">{t("shell.name")}</label>
            <TitleInput id="resource-dialog-title" name="title" required autoFocus maxLength={160} value={resourceTitle} onValueChange={setResourceTitle} placeholder={t("shell.namePlaceholder")} />
            {modal === "create" && creation.kind === "document" && (
              <label>
                {t("shell.docType")}
                <Select name="format">
                  <option value="rich_text">{t("shell.type.rich")}</option>
                  <option value="spreadsheet">{t("shell.type.sheet")}</option>
                  <option value="markdown">Markdown</option>
                  <option value="canvas">{t("shell.type.canvas")}</option>
                  <option value="presentation">{t("shell.type.slides")}</option>
                </Select>
              </label>
            )}
            <p className="subtle">
              {creation.parentId || creation.libraryId
                ? t("shell.inheritAccess")
                : t("shell.privateAccess")}
            </p>
            {error && <Feedback message={error} tone="error" />}
            <footer>
              <button type="button" onClick={() => setModal("")}>
                {t("common.cancel")}
              </button>
              <button className="primary" disabled={busy}>
                {t("common.confirm")}
              </button>
            </footer>
          </form>
        </Dialog>
      )}
      {modal === "permissions" && detail && (
        <PermissionDialog
          authenticated={!!user}
          detail={detail}
          close={() => setModal("")}
          saved={reload}
        />
      )}{" "}
      {modal === "transfer" && detail && (
        <TransferDialog
          resource={detail.resource}
          close={() => setModal("")}
          saved={async () => {
            navigate("home");
            await reload();
          }}
        />
      )}
      {modal === "move" && moveRequest && moveRequest.account === user?.id && (
        <MoveDialog
          key={moveRequest.resource.id}
          resource={moveRequest.resource}
          targets={moveRequest.targets}
          close={() => { setModal(""); setMoveRequest(null); }}
          saved={reload}
        />
      )}
    </div>
    </AIProvider>
    </FitPaneContext.Provider>
    </DocumentModeContext.Provider>
    </RichSnapshotContext.Provider>
  );
}
function Login({
  bootstrap,
  siteLogoUrl,
  logged,
}: {
  bootstrap: Bootstrap;
  siteLogoUrl: string | null;
  logged: () => Promise<void>;
}) {
  return <AccountLogin bootstrap={bootstrap} siteLogoUrl={siteLogoUrl} logged={logged} />;
}
function Comments({
  detail,
  user,
  act,
  busy,
  targetComment,
  loadMoreComments,
}: {
  detail: Detail;
  user: User | null;
  act: (fn: () => Promise<unknown>) => Promise<void>;
  busy: boolean;
  targetComment?: string | null;
  loadMoreComments?: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [reply, setReply] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [publication, setPublication] = useState<CommentPublication | null>(null);
  useCommentPages(detail.resource.id, true, detail.commentsNextCursor, loadMoreComments);
  const discussion = useMemo(() => {
    const roots = new Set(
      detail.comments.filter(c => !c.parent_id && !c.anchor && !c.deleted_at).map(c => c.id),
    );
    return detail.comments.filter(c => !c.deleted_at && roots.has(c.parent_id ?? c.id));
  }, [detail.comments]);
  useEffect(() => {
    if (!discussion.some(c => c.id === targetComment)) return;
    const t = setTimeout(
      () =>
        document
          .getElementById(`comment-${targetComment}`)
          ?.scrollIntoView({ block: "center", behavior: "smooth" }),
      100,
    );
    return () => clearTimeout(t);
  }, [targetComment, discussion.length]);
  const r = detail.resource,
    rank = roleRank(r.role);
  return (
    <section className="discussion">
      <DocumentReferences id={r.id} />
      <div className="like-area">
        <button
          className={detail.liked ? "liked" : ""}
          disabled={!user || busy}
          aria-label={detail.liked ? t("shell.unlike") : t("shell.like")}
          onClick={() =>
            void act(() =>
              api(`/resources/${r.id}/reaction`, "PUT", {
                kind: "like",
                enabled: !detail.liked,
              }),
            )
          }
        >
          <ThumbsUp size={26} />
        </button>
        <p>
          {detail.likes
            ? t("shell.likes", { count: detail.likes })
            : t("shell.likePrompt")}
        </p>
        <LikePeople detail={detail} />
      </div>
      <h2>
        {t("shell.pageComments")}{" "}
        <small>{discussion.length}</small>
      </h2>
      <CommentPublicationStatus publication={publication} comments={detail.comments} />
      {discussion.map((c) => (
        <article
          id={`comment-${c.id}`}
          className={`whole-comment ${c.parent_id ? "reply" : ""} ${targetComment === c.id ? "notification-target" : ""}`}
          key={c.id}
        >
          <CommentMessage
            resourceId={r.id}
            comment={c}
            user={user}
            rank={rank}
            reply={
              !c.parent_id && !c.resolved
                ? () => {
                    setReply(c.id);
                    setEditing(null);
                  }
                : undefined
            }
            edit={() => {
              setEditing(c.id);
              setReply(null);
            }}
            act={(patch) => {
              void act(() =>
                api(`/resources/${r.id}/comments/${c.id}`, "PATCH", {
                  version: c.version,
                  ...patch,
                }),
              );
            }}
          />
          {editing === c.id && (
            <CommentComposer
              key={c.id}
              resourceId={r.id}
              autoFocus
              initial={parsedComment(c)}
              close={() => setEditing(null)}
              disabled={busy}
              submit={async (richBody) => {
                await api(`/resources/${r.id}/comments/${c.id}`, "PATCH", {
                  version: c.version,
                  richBody,
                });
                setPublication({ id: c.id, previousVersion: c.version });
                setEditing(null);
                await act(async () => {});
              }}
            />
          )}
          {reply === c.id && (
            <CommentComposer
              key={"reply" + c.id}
              autoFocus
              resourceId={r.id}
              replyTo={c}
              close={() => setReply(null)}
              disabled={busy}
              submit={async (richBody) => {
                const created = await api<{ id: string }>(`/resources/${r.id}/comments`, "POST", {
                  richBody,
                  parentId: c.id,
                });
                setPublication({ id: created.id });
                setReply(null);
                await act(async () => {});
              }}
            />
          )}
        </article>
      ))}
      {user && rank >= 2 ? (
        <CommentComposer
          resourceId={r.id}
          disabled={busy}
          submit={async (richBody) => {
            const created = await api<{ id: string }>(`/resources/${r.id}/comments`, "POST", {
              richBody,
              parentId: null,
            });
            setPublication({ id: created.id });
            await act(async () => {});
          }}
        />
      ) : (
        <p className="subtle">
          {user ? t("shell.readOnlyComment") : t("shell.signInToComment")}
        </p>
      )}
    </section>
  );
}
function Notifications() {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const [position, setPosition] = useState({ top: 56, right: 16, maxHeight: 560 });
  const [open, setOpen] = useState(false),
    [data, setData] = useState<{
      items: {
        id: string;
        type: string;
        ticket_id?: string | null;
        resource_id: string | null;
        read_at: string | null;
        created_at: string;
        actor_id: string | null;
        actorName: string | null;
        href?: string;
        description?: string;
        pluginId?: string;
        grantedPermission?: { role?: string; includeDescendants?: boolean };
        title: string;
        comment_id: string | null;
      }[];
      unread: number;
      nextOffset?: number | null;
    }>({ items: [], unread: 0 }),
    [error, setError] = useState("");
  async function load() {
    setData(await api("/notifications"));
  }
  useEffect(() => {
    publishNotificationUnread(data.unread);
  }, [data.unread]);
  useEffect(() => () => publishNotificationUnread(0), []);
  useEffect(() => {
    const action = (event: Event) => {
      if ((event as CustomEvent).detail !== "doca.notifications") return;
      const entry = document.activeElement?.closest<HTMLElement>('[data-entry-id="doca.notifications"]')
        ?? panelRef.current?.closest(".global-header-tools")?.querySelector<HTMLElement>('[data-entry-id="doca.notifications"]')
        ?? null;
      // An entry inside a details menu vanishes with the menu, so the panel follows the menu's summary instead.
      triggerRef.current = entry?.closest("details.menu")?.querySelector<HTMLElement>("summary") ?? entry;
      setOpen((current) => !current);
      void load().catch((e) => setError(e.message));
    };
    const close = () => setOpen(false);
    window.addEventListener("doca-navigation-action", action);
    window.addEventListener("hashchange", close);
    return () => {
      window.removeEventListener("doca-navigation-action", action);
      window.removeEventListener("hashchange", close);
    };
  }, []);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const trigger = triggerRef.current;
      if (!trigger?.isConnected) { setOpen(false); return; }
      const rect = trigger.getBoundingClientRect();
      const panel = panelRef.current?.querySelector<HTMLElement>(".notification-panel");
      const width = panel?.offsetWidth ?? Math.min(560, innerWidth - 24);
      const top = rect.bottom + 8;
      setPosition({
        top,
        right: Math.max(12, Math.min(innerWidth - rect.right, innerWidth - width - 12)),
        maxHeight: Math.max(80, Math.min(innerHeight * 0.7, innerHeight - top - 12)),
      });
    };
    place();
    const observer = new ResizeObserver(place);
    const header = triggerRef.current?.closest(".global-header-tools");
    if (header) observer.observe(header);
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [open]);
  useEffect(() => {
    const dismiss = (e: Event) => {
      if (!panelRef.current?.contains(e.target as Node) && !triggerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  useEffect(() => {
    const refresh = () => {
      if (desktopTabActive()) void load().catch(() => {});
    };
    refresh();
    const unsubscribe = realtime.subscribe((m) => {
      if (m.type === "notifications.changed" || m.type === "connected") refresh();
    });
    const timer = setInterval(refresh, 30000);
    window.addEventListener(desktopTabVisibilityEvent, refresh);
    return () => {
      unsubscribe();
      clearInterval(timer);
      window.removeEventListener(desktopTabVisibilityEvent, refresh);
    };
  }, []);
  return (
    <div className="notifications" ref={panelRef}>
      <button
        hidden
        className="icon notification-trigger"
        title={t("shell.notifications")}
        aria-label={`${t("shell.notifications")} ${t("shell.unread", { count: data.unread })}`}
        onClick={() => {
          triggerRef.current = panelRef.current?.querySelector("button") ?? null;
          setOpen(!open);
          void load().catch((e) => setError(e.message));
        }}
      >
        <Bell size={20} />
        {data.unread > 0 && (
          <b className="notification-count" aria-hidden="true">
            {data.unread > 99 ? "99+" : data.unread}
          </b>
        )}
      </button>
      {open && (
        <section className="notification-panel" style={position}>
          <header className="notification-heading">
            <h3>{t("shell.notifications")}</h3>
            <button
              className="text-button"
              disabled={!data.unread}
              onClick={() =>
                void api("/notifications/read-all", "POST", {})
                  .then(load)
                  .catch((e) => setError(e.message))
              }
            >
              {t("shell.markRead")}
            </button>
          </header>
          {error && <Feedback message={error} tone="error" />}
          {!data.items.length && <p>{t("shell.noNotifications")}</p>}
          {data.items.map((n) => {
            const baseDescription = n.description ?? t(notificationMessageKey(n.type));
            const grantedRole = n.grantedPermission?.role;
            const roleLabel = ({
              reader: t("role.reader"),
              commenter: t("role.commenter"),
              editor: t("role.editor"),
              manager: t("role.manager"),
            } as Record<string, string>)[grantedRole ?? ""] ?? grantedRole;
            const description = grantedRole ? `${baseDescription} · ${roleLabel}（${n.grantedPermission?.includeDescendants ? t("role.scope.descendants") : t("role.scope.node")}）` : baseDescription;
            const documentTitle = n.title || (n.ticket_id ? t("shell.ticket") : t("shell.unnamed"));
            const href = n.href ?? (n.ticket_id
              ? `#/tickets/${n.ticket_id}`
              : n.type === "resource.invited" || n.type.startsWith("access.")
                ? "#/tickets"
                : `#/r/${n.resource_id}${n.comment_id ? `?comment=${encodeURIComponent(n.comment_id)}` : ""}`);
            return (
              <div
                key={n.id}
                className={"notification-row" + (n.read_at ? "" : " unread")}
              >
                <div className="notification-person">
                  <span
                    title={`${n.actorName ?? t("shell.system")} ${description} · ${documentTitle}`}
                  >
                    <strong>{n.actorName ?? t("shell.system")}</strong> {description}
                    <span className="notification-document">
                      {documentTitle}
                    </span>
                  </span>
                </div>
                <small title={n.created_at}>{relativeTime(n.created_at)}</small>
                {(n.href || n.ticket_id || n.resource_id) && (
                  <a
                    href={href}
                    onClick={() => {
                      setOpen(false);
                      void api("/notifications/read", "POST", { ids: [n.id] })
                        .then(load)
                        .catch((e) => setError(e.message));
                      if (location.hash === href) {
                        window.dispatchEvent(new HashChangeEvent("hashchange"));
                        if (n.comment_id)
                          setTimeout(
                            () =>
                              document
                                .getElementById(`comment-${n.comment_id}`)
                                ?.scrollIntoView({
                                  block: "center",
                                  behavior: "smooth",
                                }),
                            100,
                          );
                      }
                    }}
                  >
                    {t("shell.view")}
                  </a>
                )}
              </div>
            );
          })}
          {data.nextOffset != null && (
            <button
              className="text-button"
              onClick={() => {
                void api<typeof data>(
                  "/notifications?offset=" + data.nextOffset,
                )
                  .then((page) =>
                    setData((v) => ({
                      ...page,
                      items: [...v.items, ...page.items],
                    })),
                  )
                  .catch((e) => setError(e.message));
              }}
            >
              {t("shell.olderNotifications")}
            </button>
          )}
        </section>
      )}
    </div>
  );
}
function Account({ user, logout }: { user: User; logout: () => void }) {
  const { t } = useI18n();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <section className="password-section">
      <form
        className="settings-card"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const f = new FormData(e.currentTarget);
          try {
            await api("/auth/password", "POST", {
              newPassword: f.get("new"),
            });
            logout();
            location.hash = "/mine";
          } catch (e) {
            setError(errorText(e, t("common.failed")));
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2>{t("shell.changePassword")}</h2>
        <p className="subtle">{t("shell.changePasswordHint")}</p>

        <label>
          {t("shell.newPassword")}
          <input
            name="new"
            type="password"
            autoComplete="new-password"
            required
            minLength={12}
            maxLength={128}
          />
        </label>
        {error && <Feedback message={error} tone="error" />}
        <button className="primary" disabled={busy}>
          {t("shell.changePasswordSubmit")}
        </button>
      </form>
      <button
        onClick={() =>
          void api("/auth/logout", "POST")
            .then(() => {
              logout();
              location.hash = "/mine";
            })
            .catch((e) => setError(e.message))
        }
      >
        <LogOut size={16} />
        {t("account.signOut")}
      </button>
    </section>
  );
}
import { Tickets } from "@web/features/tickets/tickets.js";
