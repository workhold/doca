// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AIDocumentLayout } from "@web/features/ai/ai-document-layout.js";
import { ModelFind } from "@web/features/search/model-find.js";
import { searchDocumentHash } from "@web/features/search/document-search-navigation.js";

vi.mock("@web/shared/i18n.js", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

it("keeps search-result find and replace in the document pane, outside the AI panel", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const hash = location.hash;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const editor = {
    find: vi.fn(() => ["match"]),
    reveal: vi.fn(),
    replace: vi.fn(),
    replaceAll: vi.fn(),
  };
  try {
    history.replaceState(
      null,
      "",
      searchDocumentHash({ id: "note", kind: "document" }, "terms"),
    );
    await act(async () =>
      root.render(
        createElement(AIDocumentLayout, {
          children: createElement(ModelFind<string>, {
            documentId: "note",
            revision: 1,
            canEdit: true,
            handle: { current: editor },
          }),
        }),
      ),
    );
    const panel = host.querySelector<HTMLElement>(
      ".ai-document-main > .document-find-panel",
    );
    expect(panel).toBeTruthy();
    expect(panel?.querySelector("input")?.value).toBe("terms");
    expect(editor.reveal).toHaveBeenCalledWith("match");
    await act(async () =>
      panel
        ?.querySelector<HTMLButtonElement>('[aria-label="doc.findExpand"]')
        ?.click(),
    );
    expect(panel?.querySelector(".document-replace-row")).toBeTruthy();
    await act(async () => {
      panel?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(document.querySelector(".document-find-panel")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    history.replaceState(null, "", location.pathname + hash);
    vi.unstubAllGlobals();
  }
});
