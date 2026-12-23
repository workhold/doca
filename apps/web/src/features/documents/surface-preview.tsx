import { useEditorColorMode } from "@web/shared/appearance.js";
import { useCanvasRichExtensions } from "./canvas-rich-extensions.js";
import { useSheetClipboardWriteFallback } from "@web/features/documents/sheet-clipboard-write-fallback.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { useCurrentUserId } from "@web/shared/components/user-mention.js";
import { useI18n } from "@web/shared/i18n.js";
import * as Y from "yjs";
import {
  PresentationWorkspace,
  type PresentationWorkspaceHandle,
} from "@smartdoca/slides";
import { readDocument } from "@smartdoca/slides/core";
import {
  canvasIndex,
  sheetIndex,
  slideIndex,
  type SurfaceIndex,
  type SurfaceTarget,
} from "./history-surface-diff.js";
import { revealSheetComment } from "./sheet-comment-reveal.js";
import "@smartdoca/slides/styles.css";
import { CanvasEditor, type CanvasEditorRef } from "@smartdoca/canvas";
import { CanvasModel } from "@smartdoca/canvas/model";
import {
  SpreadsheetEditor,
  type SpreadsheetEditorHandle,
} from "@smartdoca/sheet";
import {
  restoreExlsxDocument,
  createExlsxCollaborationSession,
  type ExlsxCollaborationSession,
} from "@smartdoca/sheet/yjs";
import { fromBase64 } from "@web/features/documents/realtime.js";
import { assetUrl } from "@web/shared/api.js";
import { Feedback } from "@web/shared/components/feedback.js";
import { useAttachmentPreview } from "./attachment-preview.js";
import { canvasImageGallery } from "./canvas-image-gallery.js";
import "@smartdoca/canvas/style.css";
import "@smartdoca/sheet/style.css";
import "@web/features/documents/surface.css";
export type SurfacePreviewData = {
  format: string;
  epochId: string;
  baseline?: any;
  update: string;
};
export default function SurfacePreview({
  id,
  surface,
  trash = false,
  audit = false,
  resolveAssetUrl,
  onIndex,
  target,
}: {
  onIndex?: (index: SurfaceIndex | null) => void;
  target?: SurfaceTarget;
  id: string;
  surface: SurfacePreviewData;
  trash?: boolean;
  audit?: boolean;
  resolveAssetUrl?: (id: string) => string;
}) {
  const { t, locale } = useI18n();
  const colorMode = useEditorColorMode();
  const currentUserId = useCurrentUserId();
  const richTextExtensions = useCanvasRichExtensions();
  // The sheet is shown read only here, yet a reader may still copy from it.
  useSheetClipboardWriteFallback(surface.format === "spreadsheet");
  const sheetHandle = useRef<SpreadsheetEditorHandle | null>(null);
  const slides = useRef<PresentationWorkspaceHandle>(null);
  const [canvas, setCanvas] = useState<CanvasEditorRef | null>(null);
  const [sheet, setSheet] = useState<SpreadsheetEditorHandle | null>(null);
  const sheetReady = useCallback(
    (handle: SpreadsheetEditorHandle) => {
      sheetHandle.current = handle;
      if (onIndex) setSheet(handle);
    },
    [onIndex],
  );
  const [model, setModel] = useState<
      CanvasModel | ExlsxCollaborationSession | Y.Doc | null
    >(null),
    [error, setError] = useState("");
  const attachmentPreview = useAttachmentPreview({
    trash,
    audit,
    resolveAssetUrl,
    imageResources: () =>
      model instanceof CanvasModel
        ? canvasImageGallery(model.getValue().scene)
        : [],
    sheetImages: () => sheetHandle.current?.getImageGallery() ?? [],
  });
  useEffect(() => {
    let disposed = false,
      cleanup = () => {};
    void (async () => {
      const update = fromBase64(surface.update);
      if (surface.format === "presentation") {
        const doc = new Y.Doc();
        Y.applyUpdate(doc, update);
        cleanup = () => doc.destroy();
        if (!disposed) setModel(doc);
      } else if (surface.format === "canvas") {
        const m = CanvasModel.restore({
          codec: "aidcanvas-yjs",
          schemaVersion: 1,
          epochId: surface.epochId,
          update,
        });
        m.setReadOnly(true);
        cleanup = () => m.dispose();
        if (!disposed) setModel(m);
      } else {
        const doc = await restoreExlsxDocument({
          baseline: surface.baseline,
          update,
          checkpointSeq: 0,
        });
        const session = await createExlsxCollaborationSession({
          doc,
          baseline: surface.baseline,
          sessionId: crypto.randomUUID(),
          readOnly: true,
        });
        cleanup = () => {
          session.dispose();
          doc.destroy();
        };
        if (!disposed) setModel(session);
      }
      if (disposed) cleanup();
    })().catch((e) => {
      if (!disposed) setError(e.message);
    });
    return () => {
      disposed = true;
      cleanup();
    };
  }, [surface]);
  // Index only the two comparison views, once the native projection is ready.
  // A selection or locale change must not restore the model a second time.
  useEffect(() => {
    if (!onIndex) return;
    if (error) return onIndex(null);
    if (!model) return;
    try {
      if (model instanceof Y.Doc) onIndex(slideIndex(readDocument(model)));
      else if (model instanceof CanvasModel) {
        if (canvas) onIndex(canvasIndex(model.getValue().scene));
      } else if (sheet) {
        if (!model.captureCellAnchor) return onIndex(null);
        onIndex(
          sheetIndex(sheet.getSnapshot(), model.captureCellAnchor.bind(model)),
        );
      }
    } catch {
      onIndex(null);
    }
  }, [model, sheet, canvas, onIndex, error]);

  useEffect(() => {
    if (!target) return;
    if (target.kind === "canvas") {
      canvas?.revealElements([target.id], { padding: 48, maxZoom: 1 });
    } else if (target.kind === "slide") {
      slides.current?.revealAnchor(
        target.elementId
          ? {
              type: "element",
              slideId: target.slideId,
              elementId: target.elementId,
            }
          : { type: "slide", slideId: target.slideId },
      );
    } else if (sheet && target.kind === "cell") {
      void revealSheetComment(sheet, target.anchor).catch((e) =>
        setError(e.message),
      );
    } else if (sheet && target.kind === "sheet") {
      sheet.revealRange(
        {
          sheetId: target.sheetId,
          startRow: 0,
          endRow: 0,
          startColumn: 0,
          endColumn: 0,
        },
        { select: false },
      );
    }
  }, [target, canvas, sheet]);

  const resolve = (id: string) =>
    /^[a-f0-9-]{36}$/.test(id)
      ? (resolveAssetUrl?.(id) ??
        assetUrl(id) + (audit ? "?audit=1" : trash ? "?trashPreview=1" : ""))
      : "";
  return (
    <div className="surface-editor" style={{ height: "65vh" }}>
      {attachmentPreview.dialog}
      <Feedback message={error} tone="error" />
      {model instanceof Y.Doc ? (
        <PresentationWorkspace
          colorMode={colorMode}
          ref={slides}
          commentMarkers={
            target?.kind === "slide" && target.elementId
              ? [
                  {
                    id: "history-change",
                    anchor: {
                      type: "element",
                      slideId: target.slideId,
                      elementId: target.elementId,
                    },
                  },
                ]
              : undefined
          }
          activeCommentId={
            target?.kind === "slide" && target.elementId
              ? "history-change"
              : null
          }
          locale={locale}
          document={model}
          onImagePreview={attachmentPreview.onSlidesImagePreview}
          readOnly
          chrome="embedded"
          resources={{
            resolveUrl: resolve,
            uploadImage: async () => {
              throw Error("只读预览不能上传");
            },
          }}
        />
      ) : model instanceof CanvasModel ? (
        <CanvasEditor
          colorMode={colorMode}
          onReady={onIndex ? setCanvas : undefined}
          anchors={
            target?.kind === "canvas"
              ? [
                  {
                    anchorId: "history-change",
                    anchor: {
                      type: "elements",
                      epochId: surface.epochId,
                      elementIds: [target.id],
                    },
                  },
                ]
              : undefined
          }
          activeAnchorId={target?.kind === "canvas" ? "history-change" : null}
          locale={locale}
          model={model}
          hostManaged
          mode="readonly"
          showHeader={false}
          richTextExtensions={richTextExtensions}
          className="doca-canvas"
          resources={{
            resolveUrl: resolve,
            resolveDownloadUrl: (path) => {
              const url = resolve(path);
              return url
                ? `${url}${url.includes("?") ? "&" : "?"}download=1`
                : "";
            },
          }}
          onResourcePreview={attachmentPreview.onCanvasResourcePreview}
          onAttachmentPreview={attachmentPreview.onCanvasAttachmentPreview}
        />
      ) : model ? (
        <SpreadsheetEditor
          colorMode={colorMode}
          locale={locale}
          currentUserId={currentUserId}
          onAttachmentPreview={attachmentPreview.onSheetAttachmentPreview}
          onImagePreview={attachmentPreview.onSheetImagePreview}
          onReady={sheetReady}
          commentHighlightAnchor={
            target?.kind === "cell" ? target.anchor : null
          }
          onError={(error) => setError(error.message)}
          workbookId={id}
          collaboration={model}
          readOnly
          showHeader={false}
          showSaveState={false}
          autoSave={false}
          resourceAdapter={{
            upload: async () => {
              throw Error("只读预览不能上传");
            },
            resolve: async (r) => resolve(r.id),
          }}
          style={{ height: "100%", minHeight: 0 }}
        />
      ) : (
        <p>{t("trash.loadingPreview")}</p>
      )}
    </div>
  );
}
