import { useEditorColorMode } from "@web/shared/appearance.js";
import type { MessageKey } from "@doca/i18n";
import { useI18n } from "@web/shared/i18n.js";
import { OfflineEditingNotice } from "@web/features/documents/offline-editing-notice.js";
import { RichSnapshotContext } from "./rich-snapshot.js";
import { DocumentSaveShortcut } from "@web/features/documents/document-save-shortcut.js";
import { replicaCodecs } from "@web/features/documents/replica-database.js";
import { useAIBridge } from "@web/features/ai/ai-context.js";
import { captureRichSelection } from "@web/features/comments/rich-selection-anchor.js";
import { captureRichCodeSelection, resolveRichAnchor, type RichAnchor } from "@core/modules/documents/codecs/rich-anchor.js";
import { useDocumentEditorMode } from "@web/features/documents/document-mode.js";
import { useFitPane } from "@web/features/workspace/fit-pane.js";
import { CommentNavigation, CommentThreadHeading } from "@web/features/comments/comment-navigation.js";
import { CommentToggleSlot } from "@web/features/comments/comment-sidebar.js";
import { ResolvedComments } from "@web/features/comments/resolved-comments.js";
import { useCommentPages } from "@web/features/comments/use-comment-pages.js";
import { useCommentHighlight } from "@web/features/comments/use-comment-highlight.js";
import { scrollCommentIntoView } from "@web/features/comments/comment-scroll.js";
import { EditorRecoveryBoundary } from "@web/features/documents/editor-recovery-boundary.js";
import {
  DocumentDownload,
  downloadResult,
  readAsset,
  reportWarnings,
  saveToPlatformFolder,
} from "@web/features/documents/file-transfer.js";
import { createEditorDocument } from "@smartdoca/slate/headless";
import { renderKatex } from "@smartdoca/slate/katex";
import { useRichTextPdfProjection } from "./rich-text-pdf.js";
import { ModelFind } from "@web/features/search/model-find.js";
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
const SheetDocument = lazy(() => import("@web/features/documents/spreadsheet-editor.js"));
const CanvasDocument = lazy(() => import("@web/features/documents/canvas-editor.js"));
const PresentationDocument = lazy(() => import("@web/features/documents/presentation-editor.js"));
const MarkdownDocument = lazy(() => import("@web/features/documents/markdown-editor.js"));
import { createPortal } from "react-dom";
import { Element, Node, Range } from "slate";
import { selectDropTarget } from "@smartdoca/slate";
import {
  RichTextEditor,
  type RichTextEditorHandle,
  type ResourceConfig,
  type ResourceUploadState,
  type DocumentHeading,
  type CodeSelection,
  type EditorSelectionContext,
  selectedTextRange,
  revealTableTextRange,
  slatePoint,
} from "@smartdoca/slate";
import {
  applyUpdate,
  encodeStateVector,
  encodeStateAsUpdate,
  createYjsAdapter,
} from "@smartdoca/slate/yjs";
import { Check, Pencil, Sparkles, MessageSquare, PanelRightClose, X } from "lucide-react";
import {
  api,
  assetUrl,
  roleRank,
  type Detail,
  type User,
} from "@web/shared/api.js";
import { realtime, toBase64, fromBase64 } from "@web/features/documents/realtime.js";
import { UserBadge } from "@web/shared/components/user-badge.js";
import { RemoteCursors } from "@web/features/documents/editor-presence.js";
import { CommentCards } from "@web/features/comments/comment-layout.js";
import {
  CommentComposer,
  CommentMessage,
  parsedComment,
  lookupUsers,
  CommentPublicationStatus,
  type CommentPublication,
} from "@web/features/comments/rich-comments.js";
import {
  BlockCommentAction,
  TextSelectionActions,
  CommentHighlights,
} from "@web/features/comments/comment-selection.js";
import type { CommentBody } from "@core/modules/interactions/community.js";
import "@smartdoca/slate/style.css";
import "@web/features/documents/editor.css";
import "@web/features/documents/document-page-width.css";
import { officeKey } from "./office-shortcuts.js";
import { selectedMatch, type PhonePresentation } from "./phone-document.js";
import { PhoneAssistant, useSheetViewport, type WritingTarget } from "./phone-assistant.js";
import "./phone-document.css";
import { EditorToolbar } from "@web/features/documents/editor-toolbar.js";
import { documentUploadProblem, uploadDocumentResource } from "./document-upload.js";
import { OutlineDrawer } from "@web/features/documents/outline-drawer.js";
import { DocumentOutline } from "@web/features/documents/document-outline.js";
import { documentPageLayout, documentPaperWidth, paperFitsPane, type DocumentPageWidth } from "@web/features/documents/document-page-layout.js";
import { DocumentPageWidthMenu, canEditPageWidth, useDocumentPageWidth } from "@web/features/documents/document-page-width.js";
import { useAttachmentPreview } from "@web/features/documents/attachment-preview.js";
import { UpdateOutbox } from "@web/features/documents/update-outbox.js";
import { openReplica } from "@web/features/documents/offline-replica.js";
import { documentLinkPlugin } from "@web/features/documents/document-link.js";
import { workspaceDocumentId } from "@web/features/documents/internal-document-id.js";
import { publicWorkspaceUrl } from "@web/shared/desktop-context.js";
import { mentionPlugin, DocumentMentions } from "@web/features/documents/document-mentions.js";
import { createRichEditorSession } from "./rich-editor-session.js";
import { pluginElementPlugin, RichPluginElements } from "./rich-plugin-elements.js";
import { useMarkdownPaste } from "./markdown-paste-prompt.js";

const phoneToolbarBoundary = () => document.querySelector<HTMLElement>(".phone-toolbar");
const documentPlugins = [mentionPlugin, documentLinkPlugin, pluginElementPlugin];
type Anchor = RichAnchor;
export function DocumentEditor({
  detail,
  phone, phoneActions,
  embedded = false,
  user,
  changed,
  targetComment,
  loadMoreComments,
  discussion,
}: {
  detail: Detail;
  phone: PhonePresentation;
  phoneActions: HTMLSpanElement | null;
  embedded?: boolean;
  user: User | null;
  changed: () => void;
  targetComment?: string | null;
  loadMoreComments?: () => Promise<void>;
  discussion?: React.ReactNode;
}) {
  const { t } = useI18n();
  const r = detail.resource;
  if (r.format === "presentation")
    return (
      <Suspense fallback={<p className="empty">{t("common.loading")}</p>}>
        <PresentationDocument
          key={`${r.id}:${user?.id ?? "anonymous"}`}
          detail={detail}
          user={user}
          changed={changed}
          targetComment={targetComment}
          loadMoreComments={loadMoreComments}
        />
      </Suspense>
    );
  if (r.format === "markdown")
    return (
      <>
        <Suspense fallback={<p className="empty">{t("common.loading")}</p>}>
          <MarkdownDocument
            key={`${r.id}:${user?.id ?? "anonymous"}`}
            detail={detail}
            user={user}
            changed={changed}
            targetComment={targetComment}
            loadMoreComments={loadMoreComments}
          />
        </Suspense>
        {discussion}
      </>
    );
  if (r.format === "spreadsheet")
    return (
      <Suspense fallback={<p className="empty">{t("common.loading")}</p>}>
        <SheetDocument
          key={`${r.id}:${user?.id ?? "anonymous"}`}
          detail={detail}
          user={user}
          changed={changed}
          targetComment={targetComment}
          loadMoreComments={loadMoreComments}
        />
      </Suspense>
    );
  if (r.format === "canvas")
    return (
      <Suspense fallback={<p className="empty">{t("common.loading")}</p>}>
        <CanvasDocument
          key={`${r.id}:${user?.id ?? "anonymous"}`}
          detail={detail}
          embedded={embedded}
          user={user}
          changed={changed}
          targetComment={targetComment}
          loadMoreComments={loadMoreComments}
        />
      </Suspense>
    );
  if (r.format !== "rich_text")
    return (
      <div className="empty">
        <h2>{t("editor.notEditable")}</h2>
        <p>{t("editor.notEditableDetail")}</p>
      </div>
    );
  return (
    <RichDocument
      phone={phone} phoneActions={phoneActions}
      key={`${r.id}:${user?.id ?? "anonymous"}`}
      detail={detail}
      user={user}
      changed={changed}
      targetComment={targetComment}
      loadMoreComments={loadMoreComments}
      discussion={discussion}
    />
  );
}
function RichDocument({
  detail,
  phone, phoneActions,
  user,
  changed,
  targetComment,
  loadMoreComments,
  discussion,
}: {
  detail: Detail;
  phone: PhonePresentation;
  phoneActions: HTMLSpanElement | null;
  user: User | null;
  changed: () => void;
  targetComment?: string | null;
  loadMoreComments?: () => Promise<void>;
  discussion?: React.ReactNode;
}) {
  const id = detail.resource.id;
  const [highlightedComment, highlightComment] = useCommentHighlight(id, detail.comments);
  const { locale, t } = useI18n();
  const colorMode = useEditorColorMode();
  const [pageWidth, setPageWidth] = useDocumentPageWidth(
    detail.resource,
    canEditPageWidth(detail.resource),
    changed,
  );
  const attachmentPreview = useAttachmentPreview();
  const session = useMemo(createRichEditorSession, [id]);
  const handle = useRef<RichTextEditorHandle | null>(null);
  const [uploadStates, setUploadStates] = useState<readonly ResourceUploadState[]>([]);
  const [dismissedUploadErrors, setDismissedUploadErrors] = useState<ReadonlySet<string>>(new Set());
  const [mediaCommandError, setMediaCommandError] = useState("");
  const [playbackError, setPlaybackError] = useState<{ name: string; code: number; src: string } | null>(null);
  const [toolbarHandle, setToolbarHandle] =
    useState<RichTextEditorHandle | null>(null);
  const openLinkRef = useRef<(() => void) | null>(null);
  const [writing, setWriting] = useState<WritingTarget | null>(null);
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null);
  const commentToggleSlot = useContext(CommentToggleSlot);
  const [pasteNoticeSlot, setPasteNoticeSlot] = useState<HTMLElement | null>(null);
  const unsaved = useRef(false);
  const epoch = useRef<string | undefined>(undefined);
  const [selectionRevision, setSelectionRevision] = useState(0);
  const selectionFrame = useRef(0);
  // Slate may emit several selection updates while reconciling DOM focus.
  // Refresh host controls once per frame, never synchronously re-enter that cycle.
  const selectionChanged = useCallback(() => {
    if (selectionFrame.current) return;
    selectionFrame.current = requestAnimationFrame(() => {
      selectionFrame.current = 0;
      setSelectionRevision((n) => n + 1);
    });
  }, []);
  useEffect(() => () => cancelAnimationFrame(selectionFrame.current), []);
  const [ready, setReady] = useState(false),
    [localReady, setLocalReady] = useState(false),
    [blocked, setBlocked] = useState(false),
    [connected, setConnected] = useState(false),
    [status, setStatus] = useState<MessageKey>("editor.sync.connecting"),
    [error, setError] = useState(""),
    [canRetrySync, setCanRetrySync] = useState(true),
    [peers, setPeers] = useState<{ id: string; display_name: string }[]>([]),
    [headings, setHeadings] = useState<DocumentHeading[]>([]),
    [outlineCollapsed, setOutlineCollapsed] = useState(false),
    [commentsChoice, setCommentsChoice] = useState<boolean | null>(null),
    [availableWidth, setAvailableWidth] = useState(0),
    [liveInfo, setLiveInfo] = useState<HTMLElement | null>(null),
    [anchor, setAnchor] = useState<Anchor | null>(null),
    [activeThread, setActiveThread] = useState<string | null>(null),
    [reply, setReply] = useState<string | null>(null),
    [revealComment, setRevealComment] = useState<string | null>(null),
    [replyTo, setReplyTo] = useState<Detail["comments"][number] | undefined>(),
    [editingComment, setEditingComment] = useState<{
      id: string;
      version: number;
    } | null>(null),
    [busy, setBusy] = useState(false),
    [revision, setRevision] = useState(0);
  const outlineChanged = useCallback((next: DocumentHeading[]) => {
    setHeadings((previous) =>
      JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
    );
  }, []);
  const editorReady = useCallback((h: RichTextEditorHandle) => {
    handle.current = h;
    setToolbarHandle(h);
  }, []);
  const shell = useRef<HTMLElement | null>(null);
  const contentHost = useRef<HTMLDivElement | null>(null);
  const [presenting, setPresenting] = useState(!!document.fullscreenElement);
  const revealBlock = useCallback((blockId: string) => handle.current?.revealBlock(blockId) ?? null, []);
  const navigateOutline = (blockId: string) => {
    revealBlock(blockId)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const revealCommentAnchor = useCallback((stored: string | null | undefined, navigation?: { scroll: boolean }) => {
    if (!stored) return;
    try {
      const resolved = resolveRichAnchor(session.runtime, JSON.parse(stored))[0];
      if (!resolved) return;
      const block = revealBlock(resolved.blockId);
      const editor = handle.current?.editor;
      if (editor && !resolved.kind && !resolved.inputRange) {
        const anchor = slatePoint(editor, resolved.blockId, resolved.start);
        const focus = slatePoint(editor, resolved.blockId, resolved.end);
        if (anchor && focus) revealTableTextRange(editor, { anchor, focus });
      }
      if (!navigation) return;
      const code = resolved.inputRange && handle.current?.revealCodeRange(resolved.blockId, ...resolved.inputRange);
      if (!navigation.scroll) return;
      if (code) scrollCommentIntoView(code.element, "center", "smooth", code.rect);
      else scrollCommentIntoView(block, "center");
    } catch {}
  }, [revealBlock, session]);
  const activateComment = (comment: Detail["comments"][number], scroll: boolean) => {
    setActiveThread(comment.id);
    highlightComment(comment.id);
    revealCommentAnchor(comment.anchor, { scroll });
  };
  useEffect(() => {
    if (!revealComment || !detail.comments.some(comment => comment.id === revealComment)) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        scrollCommentIntoView(shell.current?.querySelector(`[data-comment-id="${revealComment}"]`), "center", "instant");
        setRevealComment(null);
      });
    });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [detail.comments, revealComment]);
  useEffect(() => {
    if (!ready || !targetComment) return;
    const target = detail.comments.find((c) => c.id === targetComment);
    const root = target?.parent_id
      ? detail.comments.find((c) => c.id === target.parent_id)
      : target;
    if (!root?.anchor || root.resolved || root.deleted_at) return;
    revealCommentAnchor(root.anchor);
    setActiveThread(root.id);
    setCommentsOpen(true);
    const t = setTimeout(
      () =>
        scrollCommentIntoView(shell.current
          ?.querySelector(`[data-thread-id="${root.id}"]`), "center"),
      120,
    );
    return () => clearTimeout(t);
  }, [targetComment, ready, detail.comments.length, revealCommentAnchor]);
  const mobileEditor = /^#\/m\/r\//.test(location.hash);
  const fitPane = useFitPane();
  const outlineWanted = mobileEditor ? false : !outlineCollapsed;
  const laidOut = documentPageLayout(availableWidth, mobileEditor ? "fluid" : pageWidth, outlineWanted);
  const compact = !laidOut.commentsInline;
  const commentsOpen = commentsChoice ?? (!phone.phone && !compact && availableWidth > 0);
  const compactSelection = phone.phone || (availableWidth > 0 && availableWidth < 530);
  const assistantOpen = !!writing && phone.ai && !presenting;
  const showSelectionActions = ready && !assistantOpen && !(phone.phone && commentsOpen);
  const suppressSelectionAI = phone.dsh || (mobileEditor && !phone.ai);
  // Beside the page the comments area is a column. A narrow pane without sideways
  // scrolling shows it as a sheet over the lower part of the page instead.
  const commentsSheet = commentsOpen && (phone.phone || (fitPane && compact && availableWidth > 0 && availableWidth < 720));
  const commentViewport = useSheetViewport(phone.phone && commentsOpen);
  const commentsColumn = commentsOpen && !commentsSheet ? (compact ? Math.min(360, Math.max(240, availableWidth * 0.42)) : 280) : 0;
  // The outline column and the comments column take from the same width, each with the
  // 16px grid gap before it — the same arithmetic documentPageLayout applies to its
  // thresholds, so the page fits a pane exactly where the layout says it should.
  const reserved =
    (laidOut.outlineInline && !outlineCollapsed ? 216 : 0)
    + (commentsOpen && !commentsSheet ? commentsColumn + 16 : 0);
  // A page wider than the room it has in such a pane fills that room instead of its
  // paper. Until the pane is measured, a compact pane assumes it is too narrow.
  const shownPageWidth: DocumentPageWidth =
    mobileEditor || (fitPane && (availableWidth <= 0 || !paperFitsPane(availableWidth - reserved, pageWidth))) ? "fluid" : pageWidth;
  const pageLayout = documentPageLayout(availableWidth, shownPageWidth, outlineWanted);
  useCommentPages(id, commentsOpen, detail.commentsNextCursor, loadMoreComments);
  const outlineInline = !mobileEditor && pageLayout.outlineInline && !outlineCollapsed;
  // Determine the initial responsive state once. Later AI/viewport changes
  // resize the existing sidebar rather than unmounting an in-progress draft.
  useLayoutEffect(() => {
    if (availableWidth > 0 && commentsChoice === null) setCommentsChoice(!phone.phone && !compact);
  }, [availableWidth, commentsChoice, compact, phone.phone]);
  const setCommentsOpen = (open: boolean) => {
    if (open) setWriting(null);
    setCommentsChoice(open);
    if (!open) highlightComment(null);
  };
  useEffect(() => {
    setLiveInfo(document.getElementById("document-live-info"));
    setToolbarSlot(document.getElementById("editor-toolbar-slot"));
    setPasteNoticeSlot(document.getElementById("editor-paste-notice-slot"));
    const measure = () => {
      const root = shell.current;
      if (!root) return;
      setAvailableWidth(root.clientWidth);
    };
    const observer = new ResizeObserver(measure);
    if (shell.current) observer.observe(shell.current);
    window.addEventListener("resize", measure);
    measure();
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, [id]);
  const [serverRank, setServerRank] = useState<number | null>(null);
  const rank = Math.min(roleRank(detail.resource.role), serverRank ?? 5);
  const canCommentSelection = connected && rank >= 2 && !presenting;
  useEffect(() => {
    const changed = () => setPresenting(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  const changeRef = useRef(changed);
  changeRef.current = changed;
  useEffect(() => {
    let joined = false,
      disposed = false,
      hydrated = false,
      writes = 0,
      storageFailed = false;
    let replica: Awaited<ReturnType<typeof openReplica>> | undefined;
    let storing = Promise.resolve();
    const reportStorageError = () => {
      storageFailed = true;
      setLocalReady(false);
      setBlocked(true);
      setError(
        "本地保存失败，请保留页面并下载恢复文件。磁盘空间或浏览器存储权限可能不足。",
      );
    };
    const outbox = new UpdateOutbox(
      ({ id: messageId, update }) =>
        realtime.send({
          type: "update",
          id: messageId,
          room: id,
          update: toBase64(update),
          protocolVersion: 1,
          codec: "slate-kit",
          schemaVersion: 3,
          epochId: epoch.current,
        }),
      (dirty) => {
        unsaved.current = dirty || writes > 0 || storageFailed;
        setStatus(
          joined
            ? unsaved.current
              ? "editor.sync.saving"
              : "editor.sync.cloud"
            : writes
              ? "editor.sync.savingLocal"
              : dirty
                ? "editor.sync.savedLocal"
                : "editor.sync.waiting",
        );
      },
    );
    const origin = { remote: true };
    const join = () => {
      if (!hydrated || disposed) return;
      joined = false;
      outbox.pause();
      setConnected(false);
      setStatus("editor.sync.synchronizing");
      realtime.send({
        type: "join",
        id: crypto.randomUUID(),
        room: id,
        vector: toBase64(encodeStateVector(session.doc)),
        protocolVersion: 1,
        codec: "slate-kit",
        schemaVersion: 3,
        epochId: epoch.current,
      });
    };
    const onUpdate = (bytes: Uint8Array) => {
      const entry = { id: crypto.randomUUID(), update: bytes.slice() };
      if (!replica) {
        outbox.enqueue(bytes, entry.id);
        return;
      }
      writes++;
      unsaved.current = true;
      setStatus(joined ? "editor.sync.saving" : "editor.sync.savingLocal");
      storing = storing
        .then(async () => {
          await replica!.store(entry.update, entry, epoch.current);
          writes--;
          if (!disposed) outbox.enqueue(entry.update, entry.id);
        })
        .catch(reportStorageError);
    };
    const stopLocal = session.runtime.onLocalUpdate(onUpdate);
    const unsubscribe = realtime.subscribe((m) => {
      if (m.type === "connected") join();
      if (m.type === "disconnected") {
        setWriting(previous => previous && { ...previous, invalid: true });
        joined = false;
        outbox.pause();
        setConnected(false);
        setStatus("editor.sync.reconnecting");
      }
      if (m.room !== id) return;
      try {
        if (["sync-response", "update", "ack"].includes(m.type)) {
          if (
            m.codec !== "slate-kit" ||
            m.schemaVersion !== 3 ||
            m.protocolVersion !== 1 ||
            !m.epochId ||
            (epoch.current && epoch.current !== m.epochId)
          )
            throw Error("文档谱系不匹配，原数据保留，请导出本地副本");
          epoch.current = m.epochId;
        }
        if (m.type === "sync-response") {
          if (typeof m.rank === "number") setServerRank(m.rank);
          session.runtime.applyRemoteUpdate(fromBase64(m.update));
          if (replica)
            storing = storing
              .then(() =>
                replica!.store(fromBase64(m.update), undefined, epoch.current),
              )
              .then(() => {})
              .catch(reportStorageError);
          joined = true;
          setReady(session.runtime.initialized);
          setConnected(true);
          if (!storageFailed) setBlocked(false);
          setError("");
          setCanRetrySync(true);
          outbox.resume();
        } else if (m.type === "update") {
          session.runtime.applyRemoteUpdate(fromBase64(m.update));
          if (replica)
            storing = storing
              .then(() =>
                replica!.store(fromBase64(m.update), undefined, epoch.current),
              )
              .then(() => {})
              .catch(reportStorageError);
          setRevision((n) => n + 1);
        } else if (m.type === "ack") {
          // Clear local durable outbox first; a crash before this commit safely replays the same ID.
          if (replica)
            storing = storing
              .then(() => replica!.acknowledge(m.id))
              .then(() => {
                if (!disposed) outbox.acknowledge(m.id);
              })
              .catch(reportStorageError);
          else outbox.acknowledge(m.id);
        } else if (m.type === "error") {
          if (m.operation === "cursor") return;
          outbox.pause();
          setError(m.message);
          setCanRetrySync(m.status >= 500 || m.status === 400);
          setStatus("editor.sync.incomplete");
          setConnected(false);
          setBlocked(true);
          joined = false;
        } else if (m.type === "presence") setPeers(m.users);
        else if (m.type === "document.changed") {
          // A new comment or access change may not have a Yjs revision.
          // Block a pending replacement before the async detail refresh.
          setWriting(previous => previous && { ...previous, invalid: true });
          changeRef.current();
          if (joined)
            realtime.send({
              type: "sync-request",
              id: crypto.randomUUID(),
              room: id,
              vector: toBase64(encodeStateVector(session.doc)),
              protocolVersion: 1,
              codec: "slate-kit",
              schemaVersion: 3,
              epochId: epoch.current,
            });
        }
      } catch (e) {
        outbox.pause();
        setError((e as Error).message);
        setCanRetrySync(false);
        joined = false;
        setConnected(false);
        setBlocked(true);
      }
    });
    const release = realtime.retain();
    void (async () => {
      try {
        if (user) {
          replica = await openReplica(user.id, id, replicaCodecs.rich_text);
          const cached = await replica.load();
          if (disposed) {
            replica.close();
            return;
          }
          applyUpdate(session.doc, cached.checkpoint, origin);
          epoch.current = cached.epochId;
          for (const entry of cached.pending)
            outbox.enqueue(entry.update, entry.id);
          setReady(session.runtime.initialized);
          setLocalReady(true);
        }
      } catch {
        if (!disposed) reportStorageError();
      }
      hydrated = true;
      if (realtime.connected) join();
    })();
    const guard = (e: BeforeUnloadEvent) => {
      if (outbox.pending || writes || storageFailed) {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", guard);
    const retry = setInterval(() => {
      if (joined && outbox.pending && !storageFailed) {
        outbox.pause();
        outbox.resume();
      }
    }, 8000);
    return () => {
      disposed = true;
      outbox.pause();
      void storing.finally(() => replica?.close());
      realtime.send({ type: "leave" });
      unsubscribe();
      release();
      clearInterval(retry);
      stopLocal();
      window.removeEventListener("beforeunload", guard);
      session.runtime.destroy();
      session.doc.destroy();
    };
  }, [id, session, user?.id]);
  const { readOnly: reading, showRemoteSelections, setMode } = useDocumentEditorMode(
    serverRank === null ? undefined : rank >= 3,
  );
  const editable =
    !reading && ready && rank >= 3 && !presenting && !blocked && (connected || localReady);
  const markdownPaste = useMarkdownPaste(handle, contentHost, editable, revision, session.runtime.undoManager);
  const pastePlugin = markdownPaste.plugin;
  const liveDocumentPlugins = useMemo(() => [...documentPlugins, pastePlugin], [pastePlugin]);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setRevision((n) => n + 1));
    };
    session.doc.on("update", update);
    return () => {
      session.doc.off("update", update);
      cancelAnimationFrame(frame);
    };
  }, [session]);
  const snapshot = useContext(RichSnapshotContext);
  const [composing, setComposing] = useState(false);
  const adapter = useMemo(() => {
    const collaboration = createYjsAdapter(session.runtime);
    return {
      ...collaboration,
      setComposing(active: boolean) {
        collaboration.setComposing?.(active);
        setComposing(active);
      },
    };
  }, [session]);
  useLayoutEffect(() => {
    const synced = ready && connected && !blocked && !composing &&
      !unsaved.current && status === "editor.sync.cloud";
    const waiting = status === "editor.sync.cloud" ? "editor.sync.synchronizing" : status;
    snapshot.set(synced ? null : waiting);
  }, [snapshot, ready, connected, blocked, composing, status]);
  useLayoutEffect(() => () => snapshot.set("editor.sync.connecting"), [snapshot]);
  const bodyHasContent = useMemo(
    () =>
      session.runtime.getValue().slice(1).some((node: any) => {
        if (Node.string(node).trim()) return true;
        // Empty paragraphs are only layout placeholders. Other blocks such as
        // images, tables, and embeds still make the document non-empty.
        return node.type !== "paragraph";
      }),
    [session, revision, ready],
  );
  const resources = useMemo<ResourceConfig>(() => {
    const upload: NonNullable<ResourceConfig["uploadImage"]> = async (
      file,
      context,
    ) => uploadDocumentResource(file, context, id);
    return {
      uploadImage: upload,
      uploadVideo: upload,
      uploadAttachment: upload,
      resolveUrl: (path) =>
        /^[a-f0-9-]{36}$/.test(path) ? assetUrl(path) : "",
      resolveDownloadUrl: (path) =>
        /^[a-f0-9-]{36}$/.test(path) ? assetUrl(path) + "?download=1" : "",
    };
  }, [id]);
  const pdfProjection = useRichTextPdfProjection({ resources, plugins: documentPlugins, locale, formulaRenderer: renderKatex });
  function captureAISelection(range?: Range) {
      const editor = handle.current?.editor;
      const dom = range ?? (editor ? selectedTextRange(editor, contentHost.current) : null);
      const selection = dom && !Range.isCollapsed(dom) ? dom : editor?.selection;
      if (!editor || !selection) throw new Error("comment_need_selection");
      return captureRichSelection(editor, session.runtime, selection, epoch.current);
  }
  function selectComment(selectedCode?: CodeSelection, range?: Range) {
    try {
      const code = range ? null : selectedCode ?? handle.current?.getCodeSelection();
      setAnchor(code
        ? captureRichCodeSelection(session.runtime, code.blockId, code.value, code.start, code.end, epoch.current)
        : captureAISelection(range));
      setReply(null);
      setEditingComment(null);
      setCommentsOpen(true);
      setError("");
    } catch (e) {
      const message = (e as Error).message;
      setError(message === "comment_need_selection" ? t("comment.needSelection") : message);
    }
  }
  useEffect(() => {
    if (!phone.ai || presenting) {
      setWriting(null);
      return;
    }
    const open = () => {
      setCommentsChoice(false);
      setWriting(previous => previous ? null : { revision });
    };
    if (!mobileEditor) return;
    window.addEventListener("doca:phone-ai", open);
    return () => window.removeEventListener("doca:phone-ai", open);
  }, [mobileEditor, phone.ai, revision, presenting]);
  function commentAnchors() {
    return detail.comments.flatMap(c => c.anchor && !c.deleted_at ? [c.anchor] : []);
  }
  function askSelection(context: EditorSelectionContext) {
    try {
      const anchor = captureAISelection(context.range);
      const match = selectedMatch(session.runtime, anchor, context.match, commentAnchors());
      setWriting({ anchor, match, revision });
      setCommentsChoice(false);
      setError("");
      handle.current?.commands.blur();
    } catch {
      setError(t("phone.changed"));
    }
  }
  const canSend = ready && connected && !blocked && !composing && !unsaved.current;
  function applySuggestion(text: string) {
    const current = handle.current;
    if (!current || !phone.ai || !editable || !canSend || !writing?.anchor || writing.invalid || !writing.match ||
        writing.revision !== revision || epoch.current !== writing.anchor.epochId ||
        !selectedMatch(session.runtime, writing.anchor, writing.match, commentAnchors())) return false;
    session.runtime.undoManager.stopCapturing();
    try {
      return current.replace(writing.match, text);
    } finally {
      session.runtime.undoManager.stopCapturing();
    }
  }
  const [aiHighlightedAnchor, setAIHighlightedAnchor] = useState<unknown>(null);
  useEffect(() => {
    if (!aiHighlightedAnchor) return;
    const timer = setTimeout(() => setAIHighlightedAnchor(null), 5000);
    return () => clearTimeout(timer);
  }, [aiHighlightedAnchor]);
  useAIBridge(id, { capture: captureAISelection, ready: () => ready && connected && !unsaved.current && !blocked,
    reveal: a => {
      if (a.epochId !== epoch.current) throw Error("引用已失效，请重新选择内容");
      const resolved = resolveRichAnchor(session.runtime, a)[0];
      if (!resolved) throw Error("引用内容已删除");
      setAIHighlightedAnchor({ ...a });
      revealBlock(resolved.blockId)?.scrollIntoView({ behavior: "smooth", block: "start" });
    } });
  const roots = detail.comments.filter((c) => {
    if (!c.anchor || c.parent_id || c.resolved || c.deleted_at || !ready)
      return false;
    try {
      const a = JSON.parse(c.anchor);
      return resolveRichAnchor(session.runtime, a).length > 0;
    } catch {
      return false;
    }
  });
  // Navigate in document order, not the reverse-chronological API order.
  const blockOrder = new Map<string, number>();
  if (roots.length && handle.current?.editor) {
    for (const [node] of Node.nodes(handle.current.editor)) {
      if (Element.isElement(node) && typeof node.id === "string")
        blockOrder.set(node.id, blockOrder.size);
    }
    const positions = new Map(
      roots.map((c) => {
        const a = JSON.parse(c.anchor!);
        return [
          c.id,
          resolveRichAnchor(session.runtime, a)[0]!,
        ];
      }),
    );
    roots.sort((a, b) => {
      const left = positions.get(a.id)!,
        right = positions.get(b.id)!;
      return (
        (blockOrder.get(left.blockId) ?? Infinity) -
          (blockOrder.get(right.blockId) ?? Infinity) ||
        left.start - right.start
      );
    });
  }
  function selectThread(comment: Detail["comments"][number]) {
    activateComment(comment, true);
    // The narrow bottom sheet scrolls separately from the document.
    const sheet = shell.current?.querySelector(".comments-sheet > .content-comments");
    if (sheet && sheet.scrollHeight > sheet.clientHeight) {
      scrollCommentIntoView(sheet.querySelector(`[data-thread-id="${comment.id}"] .comment-quote`), "center");
    }
  }
  const [publication, setPublication] = useState<CommentPublication | null>(null);
  async function saveComment(richBody: CommentBody) {
    setBusy(true);
    try {
      if (editingComment) {
        await api(`/resources/${id}/comments/${editingComment.id}`, "PATCH", {
          version: editingComment.version,
          richBody,
        });
        setPublication({ id: editingComment.id, previousVersion: editingComment.version });
      } else {
        const created = await api<{ id: string }>(`/resources/${id}/comments`, "POST", {
          richBody,
          parentId: reply,
          ...(!reply && anchor ? { anchor: JSON.stringify(anchor) } : {}),
        });
        setRevealComment(created.id);
        setPublication({ id: created.id });
      }
      setEditingComment(null);
      setAnchor(null);
      setReply(null);
      changed();
    } finally {
      setBusy(false);
    }
  }
  const editTarget = editingComment && detail.comments.find(
    c => c.id === editingComment.id && !c.deleted_at,
  );
  const composer = (
    <CommentComposer
      autoFocus
      key={editingComment?.id ?? reply ?? anchor?.start ?? "new"}
      resourceId={id}
      replyTo={reply ? replyTo : undefined}
      initial={editTarget ? parsedComment(editTarget) : undefined}
      disabled={busy || !connected || unsaved.current}
      submit={saveComment}
      close={() => {
        setReply(null);
        setAnchor(null);
        setEditingComment(null);
      }}
    />
  );
  const commentButton = (
    <button
      className="icon comment-control editor-panel-toggle"
      aria-label={t(commentsOpen ? "comment.closeRegion" : "comment.openRegion")}
      title={t("comment.region")}
      aria-expanded={commentsOpen}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => setCommentsOpen(!commentsOpen)}
    >
      <MessageSquare size={18} />
      {roots.length > 0 && <small className="comment-control-count">{roots.length}</small>}
    </button>
  );
  const phoneControls = <>
    {phone.ai && !mobileEditor && (
      <button type="button" className="icon phone-ask" aria-label={t("nav.assistant")}
        aria-expanded={assistantOpen} onClick={() => {
          setCommentsChoice(false);
          setWriting(assistantOpen ? null : { revision });
        }}><Sparkles size={20} /></button>
    )}
    {phone.editor && rank >= 3 && (
      <button type="button" className="icon phone-mode" disabled={!ready || blocked}
        aria-label={t(reading ? "doc.mode.edit" : "phone.done")}
        onClick={() => {
          if (!reading) handle.current?.commands.blur();
          setMode?.(reading ? "edit" : "read");
        }}>
        {reading ? <Pencil size={19} /> : <Check size={20} />}
        {mobileEditor && <span>{t(reading ? "doc.mode.edit" : "phone.done")}</span>}
      </button>
    )}
  </>;
  return (
    <RichPluginElements documentId={id} handle={toolbarHandle} editable={editable}>{elementInsert => <section
      ref={shell}
      data-page-width={shownPageWidth}
      data-phone-editing={phone.editor && !reading ? "" : undefined}
      style={{ "--document-paper-width": `${pageLayout.paper}px` } as React.CSSProperties}
      className={`document-editor-shell ${compact ? "compact-document" : ""}`}
      onKeyDownCapture={(e) => {
        if ((e.target as HTMLElement).closest(".rich-comment-composer")) return;
        if (e.key === "Escape") markdownPaste.dismiss();
        if (editable && handle.current && (e.target as HTMLElement).closest(".sk-editable[data-slate-editor]")) {
          const key = officeKey(e.nativeEvent);
          const align = key === "l" ? "left" : key === "e" ? "center" : key === "r" ? "right" : null;
          if (align || key === "k") {
            e.preventDefault();
            e.stopPropagation();
            if (e.repeat) return;
            if (align) handle.current.commands.alignParagraph(align);
            else openLinkRef.current?.();
            return;
          }
        }
        if (
          (e.metaKey || e.ctrlKey) &&
          e.altKey &&
          (e.key.toLowerCase() === "m" || e.code === "KeyM") &&
          !e.nativeEvent.isComposing &&
          connected &&
          rank >= 2 &&
          !presenting
        ) {
          e.preventDefault();
          e.stopPropagation();
          selectComment();
        }
      }}
    >
      <OfflineEditingNotice editable={editable && localReady} connected={connected} />
      <DocumentSaveShortcut
        editable={editable}
        blocked={blocked}
        status={status}
        rich={{ id, host: contentHost, composing, connected: connected && realtime.connected, unsaved }}
      />
      <DocumentPageWidthMenu
        mode={pageWidth}
        change={setPageWidth}
        disabled={!canEditPageWidth(detail.resource)}
      />
      {attachmentPreview.dialog}
      {pdfProjection.view}
      <DocumentDownload
        disabled={!ready}
        onError={setError}
        options={[...(["docx", "markdown", "pdf"] as const).map((format) => ({
          label:
            format === "docx"
              ? "Word (.docx)"
              : format === "markdown"
                ? "Markdown (.md)"
                : "PDF (.pdf)",
          run: async () => {
            const { exportDocument } =
              await import("@smartdoca/slate/conversion");
            const signal = new AbortController().signal;
            if (format === "pdf") {
              const page = shell.current?.querySelector<HTMLElement>(".sk-page");
              if (!page) throw Error(t("pdf.previewNotReady"));
              // The export keeps the chosen paper — and its page-width attribute — even
              // where the on-screen page fills a narrower pane.
              const paper = mobileEditor ? 0 : documentPaperWidth(pageWidth);
              downloadResult(await pdfProjection.exportPdf(session.runtime.getValue(), id, detail.resource.title, paper || page.getBoundingClientRect().width, shell.current, paper ? pageWidth : undefined));
              return;
            }
            downloadResult(
              await exportDocument(session.runtime.getValue(), {
                format,
                filename: detail.resource.title,
                resources: {
                  signal,
                  resolveResource: async (r, purpose) => {
                    const blob = await readAsset(r.path, signal);
                    return purpose === "embed"
                      ? {
                          bytes: blob,
                          mimeType: blob.type || r.mimeType,
                          filename: r.name,
                        }
                      : {
                          url: publicWorkspaceUrl(assetUrl(r.path) + "?download=1") ??
                            assetUrl(r.path) + "?download=1",
                        };
                  },
                },
              }),
            );
          },
        })), {
          label: t("editor.file.saveMarkdown"),
          run: async () => {
            const { exportDocument } =
              await import("@smartdoca/slate/conversion");
            const signal = new AbortController().signal;
            const exported = await exportDocument(session.runtime.getValue(), {
              format: "markdown",
              filename: detail.resource.title,
              signal,
              resources: {
                signal,
                resolveResource: async (r, purpose) => {
                  const blob = await readAsset(r.path, signal);
                  return purpose === "embed"
                    ? { bytes: blob }
                    : {
                        url: publicWorkspaceUrl(assetUrl(r.path) + "?download=1") ??
                          assetUrl(r.path) + "?download=1",
                      };
                },
              },
            });
            reportWarnings(exported.warnings);
            await saveToPlatformFolder(exported.blob, detail.resource.title + ".md");
          },
        }]}
      />
      {!presenting && phoneActions && createPortal(phoneControls, phoneActions)}
      {assistantOpen && writing && (
        <PhoneAssistant key={writing.anchor?.start ?? "document"} id={id} title={detail.resource.title}
          target={writing} stale={revision !== writing.revision} synced={canSend}
          editable={editable} close={() => setWriting(null)} replace={applySuggestion} />
      )}
      {!presenting &&
        (!phone.editor || (!reading && !commentsOpen && !assistantOpen)) &&
        rank >= 3 &&
        !(error && !ready) &&
        toolbarSlot &&
        createPortal(
          <EditorToolbar
            phone={phone.editor}
            openLinkRef={openLinkRef}
            handle={toolbarHandle}
            disabled={!editable}
            selectionRevision={selectionRevision}
            elementInsert={elementInsert}
          />,
          toolbarSlot,
        )}
      {pasteNoticeSlot &&
        markdownPaste.notice &&
        createPortal(markdownPaste.notice, pasteNoticeSlot)}
      {liveInfo &&
        createPortal(
          <span className="document-live-details">
            <span role="status">{t(status)}</span>
            <span>{t("doc.online", { count: peers.length })}</span>
            <span className="editor-peers">
              {peers.map((p) => (
                <UserBadge
                  key={p.id}
                  id={p.id}
                  name={p.display_name}
                  avatarOnly
                />
              ))}
            </span>
          </span>,
          liveInfo,
        )}
      {mobileEditor && phone.editor
        ? !presenting && toolbarSlot && createPortal(
            <div className="phone-doc-actions embedded-mode">
              <span className="subtle">{t(reading ? "doc.mode.read" : status)}</span>
              {phoneControls}
              {commentButton}
            </div>,
            toolbarSlot,
          )
        : commentToggleSlot
          ? createPortal(commentButton, commentToggleSlot)
          : !commentsOpen && <div className="comment-toggle-anchor">{commentButton}</div>}
      {error && (
        <div className="error" role="alert">
          {error}{" "}
          {canRetrySync && (
            <button onClick={() => realtime.socket?.close()}>{t("editor.sync.reconnect")}</button>
          )}
        </div>
      )}
      {(uploadStates.some((upload) => upload.status === "error" && !dismissedUploadErrors.has(upload.blockId)) || mediaCommandError || playbackError) && <div className="document-media-errors">
      <button className="icon document-media-errors-close" aria-label={t("dialog.close")} onClick={() => {
        setDismissedUploadErrors(new Set(uploadStates.map((upload) => upload.blockId)));
        setMediaCommandError("");
        setPlaybackError(null);
      }}><X size={16} /></button>
      {uploadStates.filter((upload) => upload.status === "error" && !dismissedUploadErrors.has(upload.blockId)).map((upload) => (
        <div className="document-media-error" role="alert" key={upload.blockId}>
          {t("editor.uploadFailed", {
            name: upload.file.name,
            reason: upload.error instanceof Error ? upload.error.message : t("editor.uploadFailedUnknown"),
          })}
        </div>
      ))}
      {mediaCommandError && <div className="document-media-error" role="alert">{mediaCommandError}</div>}
      {playbackError && (
        <div className="document-media-error" role="alert">
          {t("editor.videoPlaybackFailed", {
            name: playbackError.name,
            reason: t(playbackError.code === 2 ? "editor.videoNetworkError" : playbackError.code === 3 ? "editor.videoDecodeError" : "editor.videoUnsupported"),
          })}
        </div>
      )}
      </div>}
      {(blocked || (ready && !connected)) && (
        <div className="subtle small">
          {blocked
            ? t("editor.sync.pausedDetail")
            : !localReady && t("editor.sync.keepOpen")}
          <button
            onClick={() => {
              const blob = new Blob(
                [
                  JSON.stringify({
                    codec: "slate-kit",
                    schemaVersion: 3,
                    epochId: epoch.current,
                    resourceId: id,
                    checkpoint: toBase64(encodeStateAsUpdate(session.doc)),
                  }),
                ],
                { type: "application/json" },
              );
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `doca-recovery-${id}.json`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}
          >
            {t("editor.sync.downloadRecovery")}
          </button>
        </div>
      )}
      <OutlineDrawer
        container={shell}
        headings={headings}
        always={outlineCollapsed}
        compactLauncher={phone.dsh && availableWidth < 640}
        inlineAvailable={pageLayout.outlineInline}
        restore={() => setOutlineCollapsed(false)}
        hidden={presenting || mobileEditor}
        navigate={navigateOutline}
      />
      <div className={`editor-columns ${commentsOpen ? "with-comments" : ""} ${!outlineInline ? "outline-collapsed" : ""} ${commentsSheet ? "comments-sheet" : ""}`}
        style={{
          gridTemplateColumns: mobileEditor || commentsSheet ? "minmax(0, 1fr)" : `${outlineInline ? "200px " : ""}minmax(0, 1fr)${commentsOpen ? compact ? " min(360px, max(240px, 42cqw))" : " 280px" : ""}`,
          minWidth: mobileEditor || commentsOpen ? 0 : pageLayout.paper ? pageLayout.paper + 40 + (outlineInline ? 216 : 0) : 0,
        }}>
        {ready && (
          <ModelFind documentId={detail.resource.id} handle={handle} revision={revision} canEdit={editable} />
        )}
        {ready && (
          <DocumentMentions
            handle={toolbarHandle}
            revision={selectionRevision}
            enabled={editable}
          />
        )}
        {outlineInline && <DocumentOutline headings={headings} container={shell}
          collapse={() => setOutlineCollapsed(true)}
          navigate={navigateOutline}
        />}
        <div
          className="editor-content"
          data-compact-editor={compactSelection ? "" : undefined}
          onDoubleClick={phone.editor && reading && rank >= 3 && ready && !blocked
            ? event => {
                if (!(event.target as HTMLElement).closest("a,button,input,textarea,video,img,.discussion")) setMode?.("edit");
              } : undefined}
          style={{ maxWidth: mobileEditor ? "none" : pageLayout.paper || "none" }}
          ref={contentHost}
          onDragOverCapture={(event) => {
            if (editable && (event.target as HTMLElement).closest("[data-slate-editor]") && event.dataTransfer.types.includes("Files")) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
            }
          }}
          onDropCapture={(event) => {
            const editorHandle = handle.current;
            const files = Array.from(event.dataTransfer.files);
            if (!editable || rank < 3 || presenting || !editorHandle || !files.length || !(event.target as HTMLElement).closest("[data-slate-editor]")) return;
            event.preventDefault();
            event.stopPropagation();
            const problem = files.map(documentUploadProblem).find(Boolean);
            if (problem) { setMediaCommandError(t(problem.key, problem.values)); return; }
            // Use the native upload command at the drop location; it owns placeholders and the live insertion range.
            try {
              selectDropTarget(editorHandle.editor, event);
              editorHandle.commands.focus();
              setMediaCommandError("");
              for (const file of files) void editorHandle.commands.uploadMedia(file).catch((error: Error) => setMediaCommandError(error.message));
            } catch (error) {
              setMediaCommandError((error as Error).message);
            }
          }}
          onErrorCapture={(event) => {
            if (event.target instanceof HTMLVideoElement && event.target.error && event.target.error.code !== 1) setPlaybackError({
              name: event.target.getAttribute("aria-label") || t("editor.video"),
              code: event.target.error.code,
              src: event.target.currentSrc || event.target.src,
            });
          }}
          onLoadedDataCapture={(event) => {
            if (event.target instanceof HTMLVideoElement) {
              const src = event.target.currentSrc || event.target.src;
              setPlaybackError((current) => current?.src === src ? null : current);
            }
          }}
          onPasteCapture={(e) => {
            markdownPaste.capture(e.nativeEvent);
            if (editable && (e.target as HTMLElement).closest("[data-slate-editor]") && e.clipboardData.files.length) {
              const problem = Array.from(e.clipboardData.files).map(documentUploadProblem).find(Boolean);
              if (problem) {
                e.preventDefault();
                e.stopPropagation();
                setMediaCommandError(t(problem.key, problem.values));
              } else setMediaCommandError("");
              return;
            }
            if (
              !editable ||
              rank < 3 ||
              presenting ||
              !handle.current ||
              !(e.target as HTMLElement).closest("[data-slate-editor]") ||
              e.clipboardData.files.length
            )
              return;
            if (
              workspaceDocumentId(e.clipboardData.getData("text/plain").trim())
            ) {
              e.preventDefault();
              e.stopPropagation();
              handle.current.editor.insertData(e.clipboardData);
            }
          }}
        >
          {ready ? (
            <EditorRecoveryBoundary
              key={`editor:${id}`}
              onFailure={() => {
                handle.current = null;
                setBlocked(true);
                setError("编辑器显示异常，本地数据仍保留，请先下载恢复文件。");
              }}
              readText={() => {
                const lines: string[] = [];
                const visit = (n: any) => {
                  if (typeof n.text === "string") lines.push(n.text);
                  else {
                    if (typeof n.code === "string") lines.push(n.code);
                    if (typeof n.label === "string") lines.push(n.label);
                    n.children?.forEach(visit);
                  }
                };
                session.runtime.getValue().forEach(visit);
                return lines.join("\n");
              }}
              backup={() => {
                const blob = new Blob(
                  [
                    JSON.stringify({
                      codec: "slate-kit",
                      schemaVersion: 3,
                      epochId: epoch.current,
                      resourceId: id,
                      checkpoint: toBase64(encodeStateAsUpdate(session.doc)),
                    }),
                  ],
                  { type: "application/json" },
                );
                const url = URL.createObjectURL(blob),
                  a = document.createElement("a");
                a.href = url;
                a.download = `doca-recovery-${id}.json`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
              render={() => (
                <RichTextEditor colorMode={colorMode}
                  locale={locale}
                  formulaRenderer={renderKatex}
                  onChange={selectionChanged}
                  selectionActions={showSelectionActions ? {
                    compact: compactSelection,
                    bottomBoundary: phone.editor ? phoneToolbarBoundary : undefined,
                    render: context => (
                      <TextSelectionActions
                        context={context}
                        canComment={canCommentSelection}
                        suppressAI={suppressSelectionAI}
                        onAsk={phone.ai ? askSelection : undefined}
                        create={selectComment}
                      />
                    ),
                  } : undefined}
                  firstLineTitle
                  headingFolding={!presenting}
                  plugins={liveDocumentPlugins}
                  initialValue={session.runtime.getValue()}
                  collaboration={adapter}
                  resources={resources}
                  onAttachmentPreview={attachmentPreview.onRichAttachmentPreview}
                  onMediaPreview={attachmentPreview.onRichMediaPreview}
                  onUploadStateChange={setUploadStates}
                  mode={editable ? "edit" : "readonly"}
                  onReady={editorReady}
                  onOutlineChange={outlineChanged}
                  placeholder={t("editor.bodyPlaceholder")}
                  bodyPlaceholder={
                    bodyHasContent ? "" : t("editor.bodyPlaceholder")
                  }
                />
              )}
            />
          ) : (
            <p className="empty">{t("common.loading")}</p>
          )}
          {ready && (
            <>
              {showSelectionActions && <BlockCommentAction
                host={contentHost}
                handle={handle}
                canComment={canCommentSelection}
                compact={compactSelection}
                suppressAI={suppressSelectionAI || phone.ai}
                create={selectComment}
              />}
              <CommentHighlights
                host={contentHost}
                handle={handle}
                runtime={session.runtime}
                comments={roots}
                transientAnchor={assistantOpen ? writing?.anchor : aiHighlightedAnchor}
                active={commentsOpen ? highlightedComment : null}
                select={(threadId) => {
                  setActiveThread(threadId);
                  if (!threadId) return;
                  setCommentsOpen(true);
                  requestAnimationFrame(() =>
                    scrollCommentIntoView(shell.current
                      ?.querySelector(`[data-thread-id="${threadId}"]`)),
                  );
                }}
              />
            </>
          )}
          {ready && (
            <RemoteCursors
              id={id}
              handle={handle}
              runtime={session.runtime}
              host={contentHost}
              editable={connected && editable}
              visible={showRemoteSelections}
            />
          )}
          {discussion}
        </div>
        {commentsOpen && (
          <aside style={commentViewport} className={`content-comments ${compact ? "document-comments-drawer" : ""}`} aria-label={compact ? t("comment.drawer") : t("comment.region")}>
            <header>
              <h3>{t("comment.region")}<small>{roots.length}</small>
              </h3>
              <div className="comment-sidebar-actions">
              <ResolvedComments detail={detail} user={user} rank={rank} changed={changed} loadMore={loadMoreComments}
                quote={comment => {
                  try { return JSON.parse(comment.anchor!).quote || t("comment.quoteDeleted"); }
                  catch { return t("comment.quoteDeleted"); }
                }} />
              <CommentNavigation
                roots={roots}
                index={roots.findIndex((c) => c.id === activeThread)}
                select={selectThread}
              />
              <button
                className="icon comment-control"
                aria-label={t("comment.closeRegion")}
                title={t("comment.closeRegion")}
                onClick={() => setCommentsOpen(false)}
              >
                <PanelRightClose size={18} />
              </button>
              </div>
              <CommentPublicationStatus publication={publication} comments={detail.comments} />
            </header>
            {!roots.length && !anchor && (
              <p className="subtle">{t(phone.phone || phone.dsh ? "comment.compactHint" : "comment.selectionHint")}</p>
            )}
            <CommentCards
              stacked={phone.phone}
              handle={handle}
              contentHost={contentHost}
              runtime={session.runtime}
            >
              {roots.map((c, index) => {
                let quote = t("comment.quoteDeleted");
                try {
                  const a = JSON.parse(c.anchor!);
                  const resolved = resolveRichAnchor(session.runtime, a)[0];
                  quote = resolved ? a.quote : t("comment.quoteDeleted");
                } catch {}
                return (
                  <article
                    className={`selection-thread ${activeThread === c.id ? "active" : ""}`}
                    data-thread-id={c.id}
                    onClick={(event) => {
                      const target = event.target as HTMLElement;
                      if (target.closest("button,a,input,textarea,select,[contenteditable]")) return;
                      activateComment(c, false);
                    }}
                    key={c.id}
                    data-anchor={c.anchor}
                    aria-label={t("comment.thread", { quote })}
                  >
                    <CommentThreadHeading
                      roots={roots}
                      index={index}
                      select={selectThread}
                      quote={quote}
                      resourceId={id}
                      user={user}
                      rank={rank}
                      changed={changed}
                      onError={setError}
                    />
                    {[c, ...detail.comments.filter((x) => x.parent_id === c.id)]
                      .map((item) => (
                        <CommentMessage
                          key={item.id}
                          resourceId={id}
                          comment={item}
                          user={user}
                          rank={rank}
                          reply={() => {
                            setReply(c.id);
                            setReplyTo(item);
                            setAnchor(null);
                            setEditingComment(null);
                          }}
                          edit={() => {
                            setEditingComment({
                              id: item.id,
                              version: item.version,
                            });
                            setReply(null);
                            setAnchor(null);
                          }}
                          act={(patch) => {
                            void api(
                              `/resources/${id}/comments/${item.id}`,
                              "PATCH",
                              { version: item.version, ...patch },
                            )
                              .then(changed)
                              .catch((e) => setError(e.message));
                          }}
                        />
                      ))}
                    {(reply === c.id ||
                      (editTarget && (editTarget.parent_id ?? editTarget.id) === c.id)) &&
                      composer}
                  </article>
                );
              })}
              {anchor && (
                <article
                  className="selection-thread draft"
                  data-anchor={JSON.stringify(anchor)}
                >
                  <blockquote>{anchor.quote}</blockquote>
                  {composer}
                </article>
              )}
            </CommentCards>
          </aside>
        )}
      </div>
    </section>}</RichPluginElements>
  );
}
