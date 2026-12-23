import { lazy, Suspense } from "react";
import type { EditorValue } from "@smartdoca/slate";
import type { SurfacePreviewData } from "./surface-preview.js";

const VersionPreview = lazy(() => import("./version-preview.js"));
const MarkdownPreview = lazy(() => import("./markdown-preview.js"));
export const SurfacePreview = lazy(() => import("./surface-preview.js"));

export type HistorySnapshot = {
  id: string;
  title: string;
  createdAt: string;
  text: string;
  currentSeq: number;
  canRestore?: boolean;
} & (
  | { surface: SurfacePreviewData; markdown?: never; value?: never }
  | { surface?: never; markdown: string; value?: never }
  | { surface?: never; markdown?: never; value: EditorValue }
);

export function HistorySnapshotPreview({
  id,
  snapshot,
}: {
  id: string;
  snapshot: HistorySnapshot;
}) {
  return (
    <Suspense key={snapshot.id} fallback={<pre>{snapshot.text}</pre>}>
      {snapshot.surface ? (
        <SurfacePreview id={id} surface={snapshot.surface} />
      ) : typeof snapshot.markdown === "string" ? (
        <MarkdownPreview value={snapshot.markdown} />
      ) : (
        <VersionPreview value={snapshot.value} />
      )}
    </Suspense>
  );
}
