import { useSyncExternalStore } from "react";
import { editorColorMode, type Appearance } from "@core/shared/appearance.js";

let appearance: Appearance = "light";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function applyAppearance(next: Appearance) {
  document.documentElement.dataset.theme = next;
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
