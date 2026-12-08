import { useSyncExternalStore } from "react";
import { editorColorMode, type Appearance } from "@core/shared/appearance.js";

const root = typeof document === "undefined" ? undefined : document.documentElement;
let appearance: Appearance = root?.dataset.theme === "dark" ? "dark" : "light";
const browserTheme = root?.ownerDocument.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
const lightBrowserColor = browserTheme?.content ?? "#f4f5f7";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function applyAppearance(next: Appearance) {
  document.documentElement.dataset.theme = next;
  if (browserTheme) browserTheme.content = next === "dark" ? "#1b1d20" : lightBrowserColor;
  if (next === appearance) return;
  appearance = next;
  for (const listener of listeners) listener();
}

export function useAppearance() {
  return useSyncExternalStore(subscribe, () => appearance);
}

export function useEditorColorMode() {
  return editorColorMode(useAppearance());
}
