import { useEditorColorMode } from "@web/shared/appearance.js";
import { useCurrentUserId } from "@web/shared/components/user-mention.js";
import { useI18n } from "@web/shared/i18n.js";
import { blankTemplateContent } from "@core/modules/templates/content.js";
import { useSheetClipboardWriteFallback } from "@web/features/documents/sheet-clipboard-write-fallback.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { createYDocument, readDocument } from "@smartdoca/slides/core";
import {
  PresentationWorkspace,
  type PresentationWorkspaceHandle,
} from "@smartdoca/slides";
import { CanvasEditor, type CanvasEditorResources } from "@smartdoca/canvas";
import { CanvasModel, type SceneNode } from "@smartdoca/canvas/model";
import {
  SpreadsheetEditor,
  createDefaultSpreadsheetRuntime,
  type SpreadsheetRuntimeFactory,
} from "@smartdoca/sheet";
import {
  createExlsxBaseline,
  createExlsxCollaborationSession,
  restoreExlsxDocument,
  type ExlsxCollaborationSession,
} from "@smartdoca/sheet/yjs";
import { projectExlsxWorkbook } from "@smartdoca/sheet/model";
import * as Y from "yjs";
import {
  RichTextEditor,
  type EditorValue,
  type RichTextEditorHandle,
} from "@smartdoca/slate";
import { renderKatex } from "@smartdoca/slate/katex";
import { mentionPlugin } from "@web/features/documents/document-mentions.js";
import { documentLinkPlugin } from "@web/features/documents/document-link.js";
import { Feedback } from "@web/shared/components/feedback.js";
import type { Resource } from "@web/shared/api.js";
import VersionPreview from "@web/features/documents/version-preview.js";
import {
  CollaborativeMarkdownEditor,
  createHostMarkdownSession,
  initializeMarkdownDocument,
} from "@smartdoca/markdown";
import { markdownComponents } from "./markdown-tools.js";
import { EditorToolbar } from "./editor-toolbar.js";
import MarkdownPreview from "@web/features/documents/markdown-preview.js";
import "@smartdoca/slate/style.css";
import "@web/features/documents/editor.css";
import "@smartdoca/canvas/style.css";
import "@smartdoca/sheet/style.css";
import "@smartdoca/slides/styles.css";
import "@smartdoca/markdown/style.css";
import "katex/dist/katex.min.css";
import "@web/features/documents/markdown.css";
import "@web/features/documents/surface.css";

import { pluginElementPlugin } from "./rich-plugin-elements.js";
const plugins = [mentionPlugin, documentLinkPlugin, pluginElementPlugin];
const spreadsheetRuntimeOwners = new WeakMap<HTMLElement, object>();
// Univer disposes its nested React root from the editor effect cleanup. That
// cleanup runs while the template dialog is still committing, which makes React
// reject the synchronous unmount. Dispose on the next turn, and skip a runtime
// that has already been replaced in the same container.
const templateSpreadsheetRuntime: SpreadsheetRuntimeFactory = (context) => {
  const runtime = createDefaultSpreadsheetRuntime(context);
  spreadsheetRuntimeOwners.set(context.container, runtime);
  const dispose = runtime.univer.dispose.bind(runtime.univer);
  runtime.univer.dispose = () => {
    window.setTimeout(() => {
      if (spreadsheetRuntimeOwners.get(context.container) !== runtime) return;
      spreadsheetRuntimeOwners.delete(context.container);
      dispose();
    }, 0);
  };
  return runtime;
};
const denyUpload = async () => {
  throw Error("模板不能上传素材");
};
const canvasResources: CanvasEditorResources = {
  uploadImage: denyUpload,
  resolveUrl: () => "",
  resolveDownloadUrl: () => "",
  readImage: denyUpload,
};

export function TemplateSurface({
  format,
  content,
  readOnly = false,
  onContent,
}: {
  format: Resource["format"];
  content: unknown;
  readOnly?: boolean;
  onContent?: (read: () => Promise<unknown>) => void;
}) {
  if (format === "markdown")
    return (
      <MarkdownSurface
        content={typeof content === "string" ? content : ""}
        readOnly={readOnly}
        onContent={onContent}
      />
    );
  if (format === "rich_text")
    return (
      <RichSurface
        content={
          Array.isArray(content)
            ? (content as EditorValue)
            : (blankTemplateContent("rich_text") as EditorValue)
        }
        readOnly={readOnly}
        onContent={onContent}
      />
    );
  if (format === "spreadsheet")
    return (
      <SheetSurface
        content={content}
        readOnly={readOnly}
        onContent={onContent}
      />
    );
  if (format === "canvas")
    return (
      <CanvasSurface
        content={content}
        readOnly={readOnly}
        onContent={onContent}
      />
    );
  return (
    <SlideSurface content={content} readOnly={readOnly} onContent={onContent} />
  );
}

function MarkdownSurface({
  content,
  readOnly,
  onContent,
}: {
  content: string;
  readOnly: boolean;
  onContent?: (read: () => Promise<unknown>) => void;
}) {
  const { locale } = useI18n();
  const colorMode = useEditorColorMode();
  const [session, setSession] =
    useState<ReturnType<typeof createHostMarkdownSession>>();
  useEffect(() => {
    if (readOnly) return;
    const doc = new Y.Doc();
    initializeMarkdownDocument(doc, content);
    const local = createHostMarkdownSession({
      doc,
      state: "ready",
      saveState: "unavailable",
      ready: true,
    });
    setSession(local);
    onContent?.(async () => local.text.toString());
    return () => {
      local.dispose?.();
      doc.destroy();
    };
  }, [content, onContent, readOnly]);
  if (readOnly) return <MarkdownPreview value={content} />;
  return (
    <div className="doca-markdown markdown-sdk-container">
      {session && (
        <CollaborativeMarkdownEditor
          colorMode={colorMode}
          locale={locale}
          collaboration={session}
          mode="edit"
          selectionToolbar
          resources={markdownResources}
          components={markdownComponents}
          height="100%"
        />
      )}
    </div>
  );
}

const markdownResources = { uploadImage: denyUpload };
const richResources = {
  uploadImage: denyUpload,
  uploadVideo: denyUpload,
  uploadAttachment: denyUpload,
  resolveUrl: () => "",
};

function RichSurface({
  content,
  readOnly,
  onContent,
}: {
  content: EditorValue;
  readOnly: boolean;
  onContent?: (read: () => Promise<unknown>) => void;
}) {
  const { locale, t } = useI18n();
  const colorMode = useEditorColorMode();
  const [handle, setHandle] = useState<RichTextEditorHandle | null>(null);
  const [selectionRevision, changed] = useState(0);
  useEffect(() => {
    if (handle) onContent?.(async () => handle.getValue());
  }, [onContent, handle]);
  if (readOnly) return <VersionPreview value={content} />;
  return (
    <div className="tl-writing">
      <EditorToolbar
        handle={handle}
        disabled={!handle}
        selectionRevision={selectionRevision}
        selfContained
      />
      <div className="template-rich">
        <RichTextEditor
          colorMode={colorMode}
          locale={locale}
          formulaRenderer={renderKatex}
          plugins={plugins}
          initialValue={content}
          headingFolding
          mode="edit"
          resources={richResources}
          onReady={setHandle}
          onChange={() => changed((value) => value + 1)}
          placeholder={t("editor.bodyPlaceholder")}
        />
      </div>
    </div>
  );
}

function SheetSurface({
  content,
  readOnly,
  onContent,
}: {
  content: unknown;
  readOnly: boolean;
  onContent?: (read: () => Promise<unknown>) => void;
}) {
  // Copies from a template sheet get the same fallback as the document page.
  useSheetClipboardWriteFallback();
  const { locale } = useI18n();
  const colorMode = useEditorColorMode();
  const currentUserId = useCurrentUserId();
  const [session, setSession] = useState<ExlsxCollaborationSession | null>(
    null,
  );
  const [workbookId, setWorkbookId] = useState("template");
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    let dispose = () => {};
    void (async () => {
      const source = content ?? blankTemplateContent("spreadsheet");
      const bundle = await createExlsxBaseline(
        structuredClone(source) as never,
        crypto.randomUUID(),
      );
      const doc = await restoreExlsxDocument({
        baseline: bundle.baseline,
        update: bundle.update,
        checkpointSeq: 0,
      });
      const value = await createExlsxCollaborationSession({
        doc,
        baseline: bundle.baseline,
        sessionId: "template",
        readOnly,
      });
      dispose = () => {
        value.dispose();
        doc.destroy();
      };
      if (!alive) {
        dispose();
        return;
      }
      onContent?.(async () =>
        projectExlsxWorkbook({
          baseline: bundle.baseline,
          update: Y.encodeStateAsUpdate(doc),
          checkpointSeq: 0,
        }),
      );
      setWorkbookId(bundle.baseline.workbookId);
      setSession(value);
    })().catch((reason: Error) => {
      if (alive) setError(reason.message || "表格模板无法打开");
    });
    return () => {
      alive = false;
      dispose();
    };
  }, [content, onContent, readOnly]);
  return (
    <div className="surface-editor template-surface">
      {error && <Feedback message={error} tone="error" />}
      {!session && !error && <p className="empty">正在打开表格模板…</p>}
      {session && (
        <SpreadsheetEditor
          maxInlineImageHeight={120}
          colorMode={colorMode}
          locale={locale}
          currentUserId={currentUserId}
          workbookId={workbookId}
          collaboration={session}
          runtimeFactory={templateSpreadsheetRuntime}
          readOnly={readOnly}
          autoSave={false}
          showHeader={false}
          toolbarLayout="two-row"
          autoFitContent={false}
          showInsertToolbar={false}
          showSaveState={false}
          onError={(reason) => setError(reason.message)}
        />
      )}
    </div>
  );
}

function CanvasSurface({
  content,
  readOnly,
  onContent,
}: {
  content: unknown;
  readOnly: boolean;
  onContent?: (read: () => Promise<unknown>) => void;
}) {
  const { locale } = useI18n();
  const colorMode = useEditorColorMode();
  const [model, setModel] = useState<CanvasModel | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const source = (content ?? blankTemplateContent("canvas")) as {
      scene?: SceneNode;
      name?: string;
    };
    let next: CanvasModel;
    try {
      next = CanvasModel.initialize(crypto.randomUUID(), {
        version: 1,
        name: source.name || "模板",
        scene: source.scene ?? { children: [] },
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "画板模板无法打开");
      return;
    }
    next.setReadOnly(readOnly);
    setModel(next);
    onContent?.(() =>
      Promise.resolve(JSON.parse(JSON.stringify(next.getValue()))),
    );
    return () => {
      next.dispose();
      setModel(null);
    };
  }, [content, onContent, readOnly]);
  return (
    <div className="surface-editor template-surface">
      {error && <Feedback message={error} tone="error" />}
      {!model && !error && <p className="empty">正在打开画板模板…</p>}
      {model && (
        <CanvasEditor
          colorMode={colorMode}
          locale={locale}
          model={model}
          hostManaged
          autoSave={false}
          mode={readOnly ? "readonly" : "edit"}
          showHeader={false}
          className="doca-canvas"
          resources={canvasResources}
          style={{ height: "100%", minHeight: 0 }}
        />
      )}
    </div>
  );
}

function SlideSurface({
  content,
  readOnly,
  onContent,
}: {
  content: unknown;
  readOnly: boolean;
  onContent?: (read: () => Promise<unknown>) => void;
}) {
  const { locale, t } = useI18n();
  const shortcutLabels = useMemo(
    () => ({
      "toolbar.redo": t("toolbar.redo"),
      "format.link": t("toolbar.link"),
    }),
    [t],
  );
  const colorMode = useEditorColorMode();
  const handle = useRef<PresentationWorkspaceHandle | null>(null);
  const [doc, setDoc] = useState<Y.Doc | null>(null);
  useEffect(() => {
    const next = createYDocument(
      (content ?? blankTemplateContent("presentation")) as never,
    );
    setDoc(next);
    onContent?.(() => {
      handle.current?.commitTextEdit();
      return Promise.resolve(readDocument(next));
    });
    return () => {
      next.destroy();
      setDoc(null);
    };
  }, [content, onContent]);
  return (
    <div className="surface-editor template-surface">
      {!doc && <p className="empty">正在打开演示文稿模板…</p>}
      {doc && (
        <PresentationWorkspace
          colorMode={colorMode}
          locale={locale}
          ref={handle}
          document={doc}
          chrome="embedded"
          messages={shortcutLabels}
          readOnly={readOnly}
          resources={{
            resolveUrl: () => "",
            uploadImage: denyUpload,
          }}
        />
      )}
    </div>
  );
}
