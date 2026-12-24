import { useSheetImageHeight } from "./sheet-image-height.js";
import { officeKey } from "./office-shortcuts.js";
import { useEditorColorMode } from "@web/shared/appearance.js";
import { useI18n } from "@web/shared/i18n.js";
import { OfflineEditingNotice } from "@web/features/documents/offline-editing-notice.js";
import { DocumentSaveShortcut } from "@web/features/documents/document-save-shortcut.js";
import { replicaCodecs } from "@web/features/documents/replica-database.js";
import { useAI } from "@web/features/ai/ai-context.js";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { DocumentDownload, downloadResult } from "@web/features/documents/file-transfer.js";
import { spreadsheetXlsxOptions } from "@web/features/documents/spreadsheet-xlsx.js";
import { useDocumentEditorMode } from "@web/features/documents/document-mode.js";
import { useSheetZoomPreference } from "@web/features/documents/sheet-zoom-preference.js";
import { revealSheetComment } from "@web/features/documents/sheet-comment-reveal.js";
import {
  createTranslator,
  SpreadsheetEditor,
  type SpreadsheetEditorHandle,
  type ResourceAdapter,
  type SpreadsheetCellSelection,
  type SpreadsheetMenuExtension,
  type SpreadsheetViewPreferences,
} from "@smartdoca/sheet";
import {
  restoreExlsxDocument,
  createExlsxCollaborationSession,
  EXLSX_SCHEMA_VERSION,
  type ExlsxCollaborationSession,
} from "@smartdoca/sheet/yjs";
import * as Y from "yjs";
import {
  assetUrl,
  uploadFile,
  roleRank,
  type Detail,
  type User,
} from "@web/shared/api.js";
import { realtime } from "@web/features/documents/realtime.js";
import { SheetFind } from "@web/features/search/sheet-find.js";
import { Feedback } from "@web/shared/components/feedback.js";
import { useSurfaceSync, type SurfaceFactory } from "@web/features/documents/surface-sync.js";
import { RegionComments, type RegionController } from "@web/features/comments/region-comments.js";
import { useCommentHighlight } from "@web/features/comments/use-comment-highlight.js";
import { activeCommentCandidate } from "@web/features/comments/region-comment-interaction.js";
import { renderSheetObject } from "@web/features/documents/sheet-interactions.js";
import { useAttachmentPreview } from "@web/features/documents/attachment-preview.js";
import { SheetNativeMentions, useSheetMentionKeyboard } from "@web/features/documents/sheet-native-mentions.js";
import { useSheetDocumentLinks } from "@web/features/documents/sheet-document-links.js";
import { useSheetDocumentPicker } from "@web/features/documents/sheet-document-picker.js";
import { useSheetPluginElements } from "./sheet-plugin-elements.js";
import { useSheetTouch } from "@web/features/documents/sheet-touch-pan.js";
import { useSheetKeyboardGuard } from "@web/features/documents/sheet-keyboard-guard.js";
import { useSheetQuickEdit } from "@web/features/documents/sheet-quick-edit.js";
import { useSheetClipboardWriteFallback } from "@web/features/documents/sheet-clipboard-write-fallback.js";
import "@smartdoca/sheet/style.css";
import "@web/features/documents/surface.css";
import { Sparkles, MessageSquare } from "lucide-react";

async function commitCellEdit(handle: SpreadsheetEditorHandle | null) {
  if (!handle) return false;
  const draft = handle.getNativeText();
  if (!draft?.getState()) return true;
  // Sheet exposes a narrower workbook type than the installed Univer UI facade.
  // endEditingAsync(true) submits the native draft through normal cell validation.
  const book = handle.getRuntime()?.univerAPI.getActiveWorkbook();
  if (!book || !("endEditingAsync" in book) || typeof book.endEditingAsync !== "function")
    return false;
  return (await book.endEditingAsync(true)) && !draft.getState();
}

const factory: SurfaceFactory<ExlsxCollaborationSession> = async (
  b,
  sessionId,
) => {
  const doc = await restoreExlsxDocument({
    baseline: b.baseline,
    update: b.update,
    checkpointSeq: 0,
  });
  const value = await createExlsxCollaborationSession({
    doc,
    baseline: b.baseline,
    sessionId,
    readOnly: true,
  });
  return {
    value,
    vector: () => Y.encodeStateVector(doc),
    checkpoint: () => Y.encodeStateAsUpdate(doc),
    apply: (update) =>
      value.applyUpdate({
        codec: "exlsx-cell-registers",
        schemaVersion: b.baseline.schemaVersion,
        epochId: b.epochId,
        update,
      }),
    local: (callback) => value.onLocalTransaction((t) => callback(t.update)),
    dispose: () => {
      value.dispose();
      doc.destroy();
    },
  };
};
export default function SheetDocument({
  detail,
  user,
  changed,
  targetComment,
  loadMoreComments,
}: {
  detail: Detail;
  user: User | null;
  changed(): void;
  targetComment?: string | null;
  loadMoreComments?: () => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const colorMode = useEditorColorMode();
  const mentionKeyboard = useSheetMentionKeyboard();
  const id = detail.resource.id,
    sync = useSurfaceSync(
      id,
      user?.id,
      replicaCodecs.spreadsheet,
      factory,
      changed,
      EXLSX_SCHEMA_VERSION,
    );
  const createComment = useRef<() => void>(() => {});
  const { zoomRatio, status: zoomStatus, onChange: changeZoom } = useSheetZoomPreference(user?.id, id);
  const viewPreferences = useMemo<SpreadsheetViewPreferences>(() => ({ zoomRatio }), [zoomRatio]);
  const changeViewPreferences = useCallback((value: SpreadsheetViewPreferences) => changeZoom(value.zoomRatio), [changeZoom]);
  const zoomWarning = zoomStatus === "unsupported"
    ? t("editor.sheetZoomUnsupported")
    : zoomStatus === "unavailable" ? t("editor.sheetZoomUnavailable") : "";
  const rank = Math.min(roleRank(detail.resource.role), sync.rank);
  const { readOnly: reading, showRemoteSelections, mode, setMode } = useDocumentEditorMode(
    sync.binding ? rank >= 3 : undefined,
  );
  const editable = !reading && rank >= 3 && !!sync.binding && !sync.blocked;
  const ref = useRef<SpreadsheetEditorHandle>(null),
    [handle, setHandle] = useState<SpreadsheetEditorHandle | null>(null);
  const [active, setActive] = useState<string | null>(null),
    [candidateIds, setCandidateIds] = useState<string[]>([]),
    [error, setError] = useState("");
  const [showCommentMarks, setShowCommentMarks] = useState(false);
  const [highlightedComment, highlightComment] = useCommentHighlight(id, detail.comments);
  const attachmentPreview = useAttachmentPreview({ sheetImages: () => ref.current?.getImageGallery() ?? [] });
  const surface = useRef<HTMLElement>(null);
  const linkShortcut = useEffectEvent((e: KeyboardEvent) => {
    if (!editable || officeKey(e) !== "k") return;
    const grid = (e.target as Element).closest(".uos-editor");
    if (!grid || !surface.current?.contains(grid)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    // Use the native dialog, which retains the current cell draft and selection.
    const label = createTranslator(locale);
    const dropdown = (root: ParentNode, key: string) =>
      Array.from(root.querySelectorAll<HTMLButtonElement>("button[aria-expanded]"))
        .find(b => b.ariaLabel === label(key));
    let insert = dropdown(grid, "toolbar.insertGroup");
    if (!insert) {
      const more = dropdown(grid, "toolbar.more");
      if (more && more.ariaExpanded !== "true") flushSync(() => more.click());
      const overflow = document.querySelector(".uos-office-popover");
      if (overflow) insert = dropdown(overflow, "toolbar.insertGroup");
    }
    if (!insert || insert.disabled) return;
    if (insert.ariaExpanded !== "true") flushSync(() => insert.click());
    Array.from(document.querySelectorAll<HTMLButtonElement>('.uos-office-popover [role="menuitem"]'))
      .find(item => item.textContent === label("insert.link"))?.click();
  });
  // Register before the grid installs its own window capture listener.
  useLayoutEffect(() => {
    window.addEventListener("keydown", linkShortcut, true);
    return () => window.removeEventListener("keydown", linkShortcut, true);
  }, []);
  // Reading on a touch screen: the soft keyboard stays down, a drag pans, and a reader who may edit
  // double-taps one cell to edit it, after which the sheet is read again.
  const mayEdit = rank >= 3 && !!sync.binding && !sync.blocked;
  const quickEdit = useSheetQuickEdit(handle, mode, setMode);
  useSheetKeyboardGuard(surface, reading);
  useSheetClipboardWriteFallback();
  useSheetImageHeight(handle);
  useSheetTouch(surface, handle, { open: () => reading, wants: () => mayEdit, doubleTap: quickEdit });
  const pasteDocumentLink = useSheetDocumentLinks(handle, editable, setError);
  const documentPicker = useSheetDocumentPicker(id, editable);
  const [slots, setSlots] = useState<{
    live: HTMLElement | null;
    download: HTMLElement | null;
  }>({ live: null, download: null });
  useEffect(() => {
    setSlots({
      live: document.getElementById("document-live-info"),
      download: document.getElementById("document-export-slot"),
    });
  }, [id]);
  const ai = useAI();
  const aiRef = useRef(ai); aiRef.current = ai;
  const session = sync.binding?.value;
  const [, refreshSessionPermissions] = useState(0);
  useLayoutEffect(() => {
    if (!session) return;
    session.setReadOnly(!editable);
    // The package samples session.capabilities during render. Publish the
    // current host permission before painting its toolbar after a mode change.
    refreshSessionPermissions((revision) => revision + 1);
  }, [session, editable]);
  const elements = useSheetPluginElements(id, handle, editable);
  const menus = useMemo<SpreadsheetMenuExtension[]>(
    () => [
      ...elements.menus,
      { id: "doca-ai", title: t("editor.citeAi"), ariaLabel: t("editor.citeAi"), path: "ribbon.others.others", order: 998, icon: <Sparkles size={18} />, requiresEditPermission: false, enabled: context => !!context.selection && !!aiRef.current?.userId, action: () => aiRef.current?.add() },
      {
        id: "doca-region-comment",
        title: t("editor.comment"),
        ariaLabel: t("editor.commentSelection"),
        path: "ribbon.others.others",
        order: 999,
        icon: <MessageSquare size={18} />,
        tone: "amber",
        requiresEditPermission: false,
        enabled: (context) =>
          !!context.selection && rank >= 2 && sync.connected && !sync.blocked,
        action: () => createComment.current(),
      },
    ],
    [elements.menus, rank, sync.connected, sync.blocked, t],
  );
  const publish = useCallback(
    (selection: SpreadsheetCellSelection | null) => {
      if (!selection && !document.hasFocus() && editable && sync.connected)
        return;
      if (sync.connected)
        realtime.send({
          type: "cursor",
          id: crypto.randomUUID(),
          room: id,
          epochId: session?.baseline.epochId,
          selection:
            editable && selection ? { ...selection, kind: "cells" } : null,
        });
    },
    [id, session, sync.connected, editable],
  );
  useEffect(() => { if (!editable && session) publish(null); }, [editable, session, publish]);
  const remoteSelections = useMemo(
    () =>
      sync.connected && editable && showRemoteSelections
        ? sync.presence.sessions
            .filter((p) => p.selection?.kind === "cells")
            .map((p) => ({
              sessionId: p.connectionId,
              userId: p.userId,
              name: p.name,
              color: p.color,
              selection: { ...p.selection, type: "cells" as const },
            }))
        : [],
    [sync.presence, sync.connected, editable, showRemoteSelections],
  );
  const controller = useMemo<RegionController | null>(
    () =>
      handle
        ? {
            capture: () => handle.captureCommentAnchor(),
            valid: (a) => handle.resolveCommentAnchorRanges(a).length > 0,
            reveal: (a) => {
              void revealSheetComment(handle, a).catch((error) => setError(error.message));
            },
            label: (a) =>
              a.version === 3
                ? t("editor.selection.sheetRecords", { count: a.rowIds.length })
                : t("editor.selection.sheetRows", { start: +a.startRowId.slice(2) + 1, end: +a.endRowId.slice(2) + 1 }),
          }
        : null,
    [handle, t],
  );
  const markers = useMemo(
    () =>
      detail.comments
        .filter((c) => c.anchor && !c.parent_id && !c.resolved && !c.deleted_at)
        .flatMap((c) => {
          try {
            const anchor = JSON.parse(c.anchor!);
            return controller?.valid(anchor)
              ? [
                  {
                    id: c.id,
                    anchor,
                    color: active === c.id ? "#e5a000" : "#f2c94c",
                  },
                ]
              : [];
          } catch {
            return [];
          }
        }),
    [detail.comments, controller, active, sync.revision],
  );
  const resources = useMemo<ResourceAdapter>(
    () => ({
      upload: async (file, resource, context) => {
        const a = await uploadFile(file, "attachment", id, context.signal);
        return {
          id: a.id,
          kind: resource.kind,
          name: a.filename,
          size: a.size,
          mimeType: a.mime,
        };
      },
      resolve: async (r) =>
        /^[a-f0-9-]{36}$/.test(r.id) ? assetUrl(r.id) : "",
      download: async (r) =>
        /^[a-f0-9-]{36}$/.test(r.id) ? assetUrl(r.id) + "?download=1" : "",
    }),
    [id],
  );
  return (
    <section ref={surface} className={`surface-editor sheet-document ${reading ? "is-reading" : ""}`}>
      <OfflineEditingNotice editable={!!user && editable} connected={sync.connected} />
      <DocumentSaveShortcut
        editable={editable}
        blocked={sync.blocked}
        status={sync.statusKey}
        commit={() => commitCellEdit(ref.current)}
      />
      {documentPicker.picker}
      {attachmentPreview.dialog}
      {slots.live &&
        createPortal(<span role="status">{sync.status}</span>, slots.live)}
      <DocumentDownload
        disabled={!handle}
        onError={setError}
        options={[
          {
            label: "Excel（.xlsx）",
            run: async () => {
              if (handle)
                downloadResult({
                  ...(await handle.exportXlsx(spreadsheetXlsxOptions())),
                  filename: `${detail.resource.title}.xlsx`,
                });
            },
          },
        ]}
      />
      <Feedback message={sync.error || error} tone="error" />
      <Feedback message={zoomWarning} tone="warning" />
      {sync.binding && (!sync.connected || sync.blocked) && (
        <button
          className="surface-recovery"
          onClick={() =>
            void sync.exportRecovery().catch((e) => setError(e.message))
          }
        >
          {t("editor.sync.exportRecovery")}
        </button>
      )}
      {handle && (
        <SheetNativeMentions
          keyboard={mentionKeyboard}
          handle={handle}
          enabled={editable}
          onError={setError}
        />
      )}
      {handle && (
        <SheetFind documentId={id} handle={handle} revision={sync.revision} canEdit={editable} />
      )}
      {session ? (
        <SpreadsheetEditor colorMode={colorMode}
          locale={locale}
          toolbarLayout="two-row"
          viewPreferences={viewPreferences}
          onViewPreferencesChange={changeViewPreferences}
          menus={menus}
          cellRenderers={elements.renderers}
          renderCellObject={(object) => renderSheetObject(object, attachmentPreview.previewFile)}
          onAttachmentPreview={attachmentPreview.onSheetAttachmentPreview}
          onImagePreview={attachmentPreview.onSheetImagePreview}
          onPasteContent={pasteDocumentLink}
          ref={ref}
          workbookId={id}
          collaboration={session}
          onReady={setHandle}
          readOnly={!editable}
          autoSave={false}
          autoFitContent={false}
          showHeader={false}
          showInsertToolbar={false}
          showSaveState={false}
          currentUserId={user?.id}
          currentSessionId={sync.presence.self}
          remoteSelections={remoteSelections}
          onSelectionChange={publish}
          resourceAdapter={resources}
          inlineActions={documentPicker.actions}
          commentMarkers={showCommentMarks ? markers : []}
          activeCommentId={showCommentMarks ? active : null}
          commentHighlightAnchor={showCommentMarks
            ? markers.find(marker => marker.id === highlightedComment)?.anchor ?? null
            : null}
          onCommentAnchorsClick={({ candidateIds: ids }) => {
            setCandidateIds(ids);
            setActive(current => activeCommentCandidate(current, ids));
          }}
          onError={(e) => setError(e.message)}
          style={{ flex: 1, height: "100%", minHeight: 0 }}
        />
      ) : (
        <p className="empty">{t("common.loading")}</p>
      )}
      <RegionComments
        onHighlightChange={highlightComment}
        onOpenChange={setShowCommentMarks}
        candidateIds={candidateIds}
        createAction={createComment}
        detail={detail}
        user={user}
        rank={rank}
        connected={sync.connected}
        dirty={sync.dirty}
        controller={controller}
        changed={changed}
        revision={sync.revision}
        active={active}
        setActive={setActive}
        targetComment={targetComment}
        loadMoreComments={loadMoreComments}
      />
      {elements.ui}
    </section>
  );
}
