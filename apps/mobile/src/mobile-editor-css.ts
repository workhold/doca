export const mobileEditorCss = `
html, body { width: 100% !important; max-width: 100% !important; overflow-x: hidden !important; }
.editor-columns, .editor-columns.with-comments, .compact-document .editor-columns {
  display: block !important; width: 100% !important; max-width: 100% !important; min-width: 0 !important; padding: 8px 0 0 !important;
}
.editor-content { width: 100% !important; max-width: 100% !important; min-width: 0 !important; box-sizing: border-box !important; }
.document-scroll-buttons, .document-outline,
.outline-floating-toggle, .outline-drawer-host, .app-shell:not([data-phone-rich]) .content-comments, .note-float, .note-float-pill {
  display: none !important;
}
`;

export const mobileEditorScript = `
(function applyMobileLayout() {
  if (!document.documentElement) {
    document.addEventListener("DOMContentLoaded", applyMobileLayout, { once: true });
    return;
  }
  document.documentElement.setAttribute("data-compact-editor", "");
  var style = document.getElementById("doca-mobile-editor");
  if (!style) {
    style = document.createElement("style");
    style.id = "doca-mobile-editor";
    (document.head || document.documentElement).appendChild(style);
  }
  style.textContent = ${JSON.stringify(mobileEditorCss)};
  document.documentElement.dataset.editorShell = "mobile";
})();
true;
`;

export function phoneAIButtonScript(format: string | undefined, enabled: boolean) {
  if (enabled && format === "rich_text") {
    return 'window.dispatchEvent(new Event("doca:phone-ai")); true;';
  }
}

// The Android layout may already have resized beneath the native header.
export function phoneKeyboardInset(viewBottom: number, keyboardTop: number | undefined) {
  return keyboardTop === undefined ? 0 : Math.max(0, viewBottom - keyboardTop);
}

export function phoneBetasScript(flags: { editor: boolean; ai: boolean }) {
  return `
(function applyPhoneBetas() {
  if (!document.documentElement) {
    document.addEventListener("DOMContentLoaded", applyPhoneBetas, { once: true });
    return;
  }
  document.documentElement.dataset.phoneEditor = "${flags.editor ? "1" : "0"}";
  document.documentElement.dataset.phoneAi = "${flags.ai ? "1" : "0"}";
  window.dispatchEvent(new Event("doca:phone-betas"));
})();
true;
`;
}
