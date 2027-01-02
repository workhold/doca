import type { ReactNode } from "react";

export type AssistantV2Surface = "full" | "document-side" | "browser";
export type AssistantV2HeaderAction =
  "recent" | "more" | "settings" | "new" | "open-full" | "collapse";

export function assistantV2HeaderActions(
  surface: AssistantV2Surface,
): AssistantV2HeaderAction[] {
  const actions: AssistantV2HeaderAction[] = [
    "recent",
    "more",
    "settings",
    "new",
  ];
  if (surface === "document-side") actions.push("open-full", "collapse");
  return actions;
}

export function assistantV2SurfaceClass(surface: AssistantV2Surface) {
  return `ai-v2-surface-${surface}`;
}

export function shouldShowAssistantEmptyStage(input: {
  full: boolean;
  messages: number;
  jobs: number;
  pending: number;
}) {
  return (
    input.full &&
    input.messages === 0 &&
    input.jobs === 0 &&
    input.pending === 0
  );
}

export function clampAssistantPanelWidth(width: number, viewportWidth: number) {
  const maximum = Math.max(
    360,
    Math.min(640, Math.floor(viewportWidth * 0.5), viewportWidth - 400),
  );
  return Math.min(maximum, Math.max(360, Math.round(width)));
}

export function AssistantV2Shell({
  surface,
  children,
}: {
  surface: AssistantV2Surface;
  children: ReactNode;
}) {
  return (
    <div
      className={`ai-v2-shell ${assistantV2SurfaceClass(surface)}`}
      data-ai-surface={surface}
    >
      {children}
    </div>
  );
}
