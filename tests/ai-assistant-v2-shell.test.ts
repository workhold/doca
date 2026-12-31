import { describe, expect, it } from "vitest";
import {
  assistantV2HeaderActions,
  assistantV2SurfaceClass,
  clampAssistantPanelWidth,
  shouldShowAssistantEmptyStage,
} from "../apps/web/src/features/ai/assistant-v2-shell.js";

describe("AI assistant V2 shell", () => {
  it("keeps only the prototype header actions on the full page", () => {
    expect(assistantV2HeaderActions("full")).toEqual([
      "recent",
      "more",
      "settings",
      "new",
    ]);
    expect(assistantV2HeaderActions("document-side")).toEqual([
      "recent",
      "more",
      "settings",
      "new",
      "open-full",
      "collapse",
    ]);
  });

  it("uses a distinct surface class without creating a second business state machine", () => {
    expect(assistantV2SurfaceClass("full")).toBe("ai-v2-surface-full");
    expect(assistantV2SurfaceClass("document-side")).toBe(
      "ai-v2-surface-document-side",
    );
    expect(assistantV2SurfaceClass("browser")).toBe("ai-v2-surface-browser");
  });

  it("shows the centered empty stage only before a conversation has content", () => {
    expect(
      shouldShowAssistantEmptyStage({
        full: true,
        messages: 0,
        jobs: 0,
        pending: 0,
      }),
    ).toBe(true);
    expect(
      shouldShowAssistantEmptyStage({
        full: true,
        messages: 1,
        jobs: 0,
        pending: 0,
      }),
    ).toBe(false);
    expect(
      shouldShowAssistantEmptyStage({
        full: false,
        messages: 0,
        jobs: 0,
        pending: 0,
      }),
    ).toBe(false);
    expect(
      shouldShowAssistantEmptyStage({
        full: true,
        messages: 0,
        jobs: 1,
        pending: 0,
      }),
    ).toBe(false);
  });

  it("keeps document sidebars inside the agreed width range", () => {
    expect(clampAssistantPanelWidth(280, 900)).toBe(360);
    expect(clampAssistantPanelWidth(500, 1400)).toBe(500);
    expect(clampAssistantPanelWidth(900, 1200)).toBe(600);
  });
});
