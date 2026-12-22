import { officeKey } from "./office-shortcuts.js";
import { flushSync } from "react-dom";
import { useEditorColorMode } from "@web/shared/appearance.js";
import { useI18n } from "@web/shared/i18n.js";
import { OfflineEditingNotice } from "@web/features/documents/offline-editing-notice.js";
import { DocumentSaveShortcut } from "@web/features/documents/document-save-shortcut.js";
import { replicaCodecs } from "@web/features/documents/replica-database.js";
import { useCommentHighlight } from "@web/features/comments/use-comment-highlight.js";
import { AIReferenceButton } from "@web/features/ai/ai-context.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Y from "yjs";
import { MessageSquare, Play } from "lucide-react";
import { useDocumentEditorMode } from "@web/features/documents/document-mode.js";
import { useAttachmentPreview } from "./attachment-preview.js";
import {
  PresentationWorkspace,
  type PresentationWorkspaceHandle,
  type PresentationResources,
} from "@smartdoca/slides";
import {
  isLocalContentOrigin,
  REMOTE_ORIGIN,
  readDocument,
  resolveAnchor,
  findText,
  replaceMatches,
  type CommentAnchor,
  type CommentMarker,
  type TextMatch,
} from "@smartdoca/slides/core";
import {
  assetUrl,
  uploadFile,
  roleRank,
  type Detail,
  type User,
} from "@web/shared/api.js";
import { realtime } from "@web/features/documents/realtime.js";
import {
  useSurfaceSync,
  type SurfaceFactory,
} from "@web/features/documents/surface-sync.js";
import {
  RegionComments,
  type RegionController,
} from "@web/features/comments/region-comments.js";
import {
  DocumentDownload,
  downloadResult,
  readAsset,
} from "@web/features/documents/file-transfer.js";
import { Feedback } from "@web/shared/components/feedback.js";
import { ModelFind, type FindHandle } from "@web/features/search/model-find.js";
import { EditorRecoveryBoundary } from "@web/features/documents/editor-recovery-boundary.js";
import "@smartdoca/slides/styles.css";
import "@web/features/documents/surface.css";

type Replica = { doc: Y.Doc; epochId: string };
const factory: SurfaceFactory<Replica> = async (b) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, b.update, REMOTE_ORIGIN);
  return {
    value: { doc, epochId: b.epochId },
    vector: () => Y.encodeStateVector(doc),
    checkpoint: () => Y.encodeStateAsUpdate(doc),
    apply: (update) => Y.applyUpdate(doc, update, REMOTE_ORIGIN),
    local: (callback) => {
      const listener = (bytes: Uint8Array, origin: unknown) => {
        if (isLocalContentOrigin(origin) || origin instanceof Y.UndoManager)
          callback(bytes);
      };
      doc.on("update", listener);
      return () => doc.off("update", listener);
    },
    dispose: () => doc.destroy(),
  };
};
export default function PresentationDocument({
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
  const shortcutLabels = useMemo(() => ({
    "toolbar.redo": t("toolbar.redo"),
    "format.link": t("toolbar.link"),
  }), [t]);
  const colorMode = useEditorColorMode();
  const attachmentPreview = useAttachmentPreview();
  const id = detail.resource.id;
  const [highlightedComment, highlightComment] = useCommentHighlight(id, detail.comments);
  const sync = useSurfaceSync(id, user?.id, replicaCodecs.presentation, factory, changed, 2);
  const model = sync.binding?.value;
  const rank = Math.min(roleRank(detail.resource.role), sync.rank);
  const [presenting, setPresenting] = useState(false),
    [failed, setFailed] = useState(false),
    [annotationsVisible, setAnnotationsVisible] = useState(false);
  const root = useRef<HTMLElement>(null);
  const { readOnly: reading, showRemoteSelections } = useDocumentEditorMode(
    model ? rank >= 3 : undefined,
  );
  const editable =
    !reading && rank >= 3 && !!model && !sync.blocked && !presenting && !failed;
  const ref = useRef<PresentationWorkspaceHandle | null>(null);
  const [ready, setReady] = useState(false);
  // The SDK renews its imperative handle on every render. Keep a stable host
  // facade and read the latest ref; reflecting each handle into state loops.
  const onReady = useCallback((h: PresentationWorkspaceHandle | null) => {
    ref.current = h;
    if (h) setReady(true);
  }, []);
  useEffect(() => {
    const section = root.current;
    if (!section || !ready) return;
    const toolbar = section.querySelector<HTMLElement>(".eppt-toolbar");
    const footer = section.querySelector<HTMLElement>(".eppt-status");
    const measure = () => {
      section.style.setProperty(
        "--ppt-toolbar-height",
        `${toolbar?.offsetHeight ?? 72}px`,
      );
      section.style.setProperty(
        "--ppt-status-height",
        `${footer?.offsetHeight ?? 24}px`,
      );
    };
    const observer = new ResizeObserver(measure);
    if (toolbar) observer.observe(toolbar);
    if (footer) observer.observe(footer);
    measure();
    return () => observer.disconnect();
  }, [ready, presenting]);
  useEffect(() => {
    if (targetComment) setAnnotationsVisible(true);
  }, [targetComment]);
  const handle = useMemo(
    () =>
      ready
        ? {
            captureAnchor: () => ref.current?.captureAnchor() ?? null,
            revealAnchor: (anchor: CommentAnchor) =>
              ref.current?.revealAnchor(anchor) ?? false,
            commitTextEdit: () => ref.current?.commitTextEdit(),
          }
        : null,
    [ready],
  );
  const [active, setActive] = useState<string | null>(null),
    [candidates, setCandidates] = useState<string[]>([]),
    [error, setError] = useState("");
  const createComment = useRef<() => void>(() => {}),
    pendingAnchor = useRef<CommentAnchor | null>(null);
  const changePresentation = useCallback(
    (value: boolean) => {
      const workspace = root.current?.closest<HTMLElement>(".workspace");
      if (!value) {
        setPresenting(false);
        if (workspace && document.fullscreenElement === workspace)
          void document.exitFullscreen().catch(() => undefined);
        return;
      }
      if (root.current?.closest(".mobile-editor-shell")) {
        setError("");
        setPresenting(true);
        return;
      }
      if (!workspace?.requestFullscreen) {
        setError(t("doc.fullscreenUnsupported"));
        setPresenting(false);
        return;
      }
      if (document.fullscreenElement === workspace) {
        setError("");
        setPresenting(true);
        return;
      }
      setError("");
      void workspace
        .requestFullscreen()
        .then(() => setPresenting(true))
        .catch(() => {
          setPresenting(false);
          setError(t("doc.fullscreenUnsupported"));
        });
    },
    [t],
  );
  useEffect(() => {
    const show = (event: Event) => {
      if ((event as CustomEvent).detail === id) changePresentation(true);
    };
    window.addEventListener("doca:presentation", show);
    return () => window.removeEventListener("doca:presentation", show);
  }, [id, changePresentation]);
  useEffect(() => {
    const sync = () => {
      if (root.current?.closest(".mobile-editor-shell")) return;
      const workspace = root.current?.closest<HTMLElement>(".workspace");
      if (document.fullscreenElement !== workspace) setPresenting(false);
    };
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const publish = useCallback(
    (slideId: string, elementIds: string[]) => {
      if (sync.connected)
        realtime.send({
          type: "cursor",
          room: id,
          id: crypto.randomUUID(),
          epochId: model?.epochId,
          selection:
            editable && elementIds.length
              ? { kind: "elements", slideId, elementIds }
              : null,
        });
    },
    [id, sync.connected, editable, model],
  );
  useEffect(() => {
    if (!editable && model) publish("", []);
  }, [editable, model, publish]);
  const members = useMemo(
    () =>
      sync.connected && editable && showRemoteSelections
        ? sync.presence.sessions
            .filter((p) => p.selection?.slideId)
            .map((p) => ({
              sessionId: p.connectionId,
              userId: p.userId,
              name: p.name,
              color: p.color,
              slideId: p.selection.slideId,
              selection: { elementIds: p.selection.elementIds, editing: false },
            }))
        : [],
    [sync.connected, editable, sync.presence, showRemoteSelections],
  );
  const controller = useMemo<RegionController | null>(
    () =>
      handle && model
        ? {
            flush: () => handle.commitTextEdit(),
            capture: () => {
              const a = pendingAnchor.current ?? handle.captureAnchor();
              pendingAnchor.current = null;
              return a ? { ...a, epochId: model.epochId } : null;
            },
            valid: (a) =>
              a.epochId === model.epochId && !!resolveAnchor(model.doc, a),
            reveal: (a) => {
              handle.revealAnchor(a);
            },
            label: (a) =>
              t("editor.selection.slide", { page: readDocument(model.doc).slideOrder.indexOf(a.slideId) + 1 }),
          }
        : null,
    [handle, model, t],
  );
  const markers = useMemo<CommentMarker[]>(
    () =>
      detail.comments.flatMap((c) => {
        if (!c.anchor || c.parent_id || c.resolved || c.deleted_at) return [];
        try {
          const anchor = JSON.parse(c.anchor);
          return controller?.valid(anchor) ? [{ id: c.id, anchor }] : [];
        } catch {
          return [];
        }
      }),
    [detail.comments, controller, sync.revision],
  );
  const resources = useMemo<PresentationResources>(
    () => ({
      resolveUrl: (key) => (/^[a-f0-9-]{36}$/i.test(key) ? assetUrl(key) : ""),
      uploadImage: async (file, context) => {
        if (!file.type.startsWith("image/")) throw Error("请选择图片文件");
        // The server validates size, MIME and decoded image pixels before accepting assets.
        const asset = await uploadFile(file, "attachment", id, context.signal);
        const image = await createImageBitmap(
          await readAsset(asset.id, context.signal),
        );
        try {
          return { id: asset.id, width: image.width, height: image.height };
        } finally {
          image.close();
        }
      },
    }),
    [id],
  );
  const find = useRef<FindHandle<TextMatch> | null>(null);
  find.current =
    model && handle
      ? {
          find: (q) => findText(model.doc, q),
          reveal: (m) => handle.revealAnchor(m.anchor),
          replace: (m, text) => {
            if (editable) replaceMatches(model.doc, [m], text);
          },
          replaceAll: (q, text) => {
            if (editable)
              replaceMatches(model.doc, findText(model.doc, q), text);
          },
        }
      : null;
  return (
    <section
      ref={root}
      onKeyDownCapture={(e) => {
        const target = e.target as Element;
        const workspace = target.closest<HTMLElement>(".eppt-workspace");
        if (!editable || !workspace) return;
        const key = officeKey(e.nativeEvent);
        if (key !== "k" && target.closest('[contenteditable="true"]')) return;
        if (key !== "m" && key !== "k" && !(key === "y" && target.closest(".eppt-slides"))) return;
        const group = key === "k" ? ".eppt-context-toolbar" : ".eppt-history-actions";
        const label = shortcutLabels[key === "k" ? "format.link" : "toolbar.redo"];
        const button = Array.from(workspace.querySelectorAll<HTMLButtonElement>(group + " button"))
          .find(b => b.ariaLabel === label && !b.disabled);
        if (key !== "m" && !button) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        // The embedded SDK owns selection and history. Its handle exposes panel
        // visibility but no insert, format or redo commands.
        if (key === "m") {
          if (!workspace.querySelector(".eppt-add-slide"))
            flushSync(() => ref.current?.setPanels({ slides: true }));
          workspace.querySelector<HTMLButtonElement>(".eppt-add-slide")?.click();
        } else {
          if (button && button.ariaExpanded !== "true") flushSync(() => button.click());
          if (key === "k") workspace.querySelector<HTMLInputElement>(".eppt-link-popover input")?.focus();
        }
      }}
      className={`surface-editor presentation-document ${reading ? "is-reading" : ""} ${presenting ? "is-presenting" : ""}`}
    >
      <OfflineEditingNotice editable={!!user && editable} connected={sync.connected} />
      <DocumentSaveShortcut
        editable={editable}
        blocked={sync.blocked}
        status={sync.statusKey}
        commit={() => handle?.commitTextEdit()}
      />
      {attachmentPreview.dialog}
      <Feedback message={sync.error || error} tone="error" />
      {model && (!sync.connected || sync.blocked) && (
        <button
          className="surface-recovery"
          onClick={() =>
            void sync.exportRecovery().catch((e) => setError(e.message))
          }
        >
          {t("editor.sync.exportRecovery")}
        </button>
      )}
      <DocumentDownload
        disabled={!model || !handle}
        onError={setError}
        options={[
          {
            label: "PowerPoint（.pptx）",
            run: async () => {
              if (!model) return;
              if (editable) handle?.commitTextEdit();
              const snapshot = {
                ...readDocument(model.doc),
                title: detail.resource.title,
              };
              const { exportPptx } = await import("@smartdoca/slides/pptx");
              downloadResult(
                await exportPptx(snapshot, async (key) => {
                  const blob = await readAsset(key);
                  return new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(String(reader.result));
                    reader.onerror = () => reject(Error("图片读取失败"));
                    reader.readAsDataURL(blob);
                  });
                }),
              );
            },
          },
        ]}
      />
      {ready && model && !presenting && !failed && (
        <div className="mobile-presentation-controls">
          <button type="button" onClick={() => changePresentation(true)}>
            <Play size={16} aria-hidden="true" />
            {t("doc.present")}
          </button>
        </div>
      )}
      {model ? (
        <EditorRecoveryBoundary
          onFailure={() => setFailed(true)}
          readText={() => readDocument(model.doc).title}
          backup={() =>
            void sync.exportRecovery().catch((e) => setError(e.message))
          }
          render={() => (
            <PresentationWorkspace colorMode={colorMode}
              locale={locale}
              messages={shortcutLabels}
              ref={onReady}
              document={model.doc}
              chrome="embedded"
              readOnly={!editable}
              resources={resources}
              onImagePreview={attachmentPreview.onSlidesImagePreview}
              presentation={presenting}
              onPresentationChange={changePresentation}
              sessionId={sync.presence.self}
              members={members}
              onPresence={publish}
              status={sync.status}
              commentMarkers={presenting || !annotationsVisible ? [] : markers}
              activeCommentId={presenting || !annotationsVisible ? null : highlightedComment}
              onCommentAnchorClick={(items) => {
                setCandidates(items.map((c) => c.id));
                setActive(items[0]?.id ?? null);
              }}
              renderCommentAction={(anchor) =>
                rank >= 1 && !presenting ? (
                  <span className="ppt-comment-action-group">
                    <AIReferenceButton
                      anchor={{ ...anchor, epochId: model?.epochId }}
                    />
                    <button
                      className="ppt-comment-action"
                      title={t("editor.commentSelection")}
                      aria-label={t("editor.commentSelection")}
                      disabled={rank < 2 || !sync.connected || sync.blocked}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        pendingAnchor.current = anchor;
                        createComment.current();
                      }}
                    >
                      <MessageSquare size={20} />
                    </button>
                  </span>
                ) : null
              }
            />
          )}
        />
      ) : (
        <p className="empty">{t("common.loading")}</p>
      )}
      {handle && !presenting && (
        <ModelFind
          documentId={detail.resource.id}
          handle={find}
          revision={sync.revision}
          canEdit={editable}
        />
      )}
      {!presenting && (
        <RegionComments
          onHighlightChange={highlightComment}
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
          candidateIds={candidates}
          targetComment={targetComment}
          loadMoreComments={loadMoreComments}
          onOpenChange={setAnnotationsVisible}
        />
      )}
    </section>
  );
}
