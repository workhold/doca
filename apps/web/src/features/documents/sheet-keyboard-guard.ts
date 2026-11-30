import { useLayoutEffect, useRef, type RefObject } from "react";
import { isTouchScreen } from "@web/features/documents/touch-screen.js";

/** The installed editor's root. Its grid, formula bar and dialogs live inside it; the host's comments and search do not. */
const SHEET_EDITOR = ".uos-editor";
/** Input types that open no keyboard. */
const NOT_TEXT = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

function textEntry(element: EventTarget | null): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  if (
    element.isContentEditable ||
    element.matches('[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"]') ||
    element instanceof HTMLTextAreaElement
  )
    return true;
  return element instanceof HTMLInputElement && !NOT_TEXT.has(element.type);
}

/** True when `origin` is `target` or lies inside it, so a press there asked for exactly this focus. */
function pressedOn(origin: Element | null, target: Element) {
  return !!origin && (origin === target || target.contains(origin));
}

/**
 * Decides which focus inside a sheet being read is wanted. The editor keeps a text input
 * focused to catch typing, and moves focus into it whenever its grid is pressed; on a touch
 * screen that raises the software keyboard. Focus is kept only when the press that led to
 * it began on the text-entry element itself.
 */
export function createSheetKeyboardGuard() {
  let origin: Element | null = null;
  return {
    /** A press began on `target`. */
    press(target: EventTarget | null) {
      origin = target instanceof Element ? target : null;
    },
    /** Whether focus on `target` came without a press on it. */
    unrequested(target: EventTarget | null): boolean {
      return (
        textEntry(target) &&
        target instanceof Element &&
        !!target.closest(SHEET_EDITOR) &&
        !pressedOn(origin, target)
      );
    },
  };
}

/** Gives up text-entry focus the editor already holds inside `scope`. */
function release(scope: HTMLElement) {
  const active = document.activeElement;
  if (textEntry(active) && scope.contains(active) && active.closest(SHEET_EDITOR))
    active.blur();
}

/**
 * View mode on a touch screen: touching the sheet never raises the software keyboard. The
 * editor may take text-entry focus only from a press on the text-entry element itself, and
 * loses any it holds whenever the sheet starts being read. Mouse-driven windows are left alone:
 * they have no software keyboard, and the editor needs its focus for shortcuts.
 */
export function useSheetKeyboardGuard(
  surface: RefObject<HTMLElement | null>,
  reading: boolean,
) {
  const watching = useRef(false);
  // Runs before the editor's own effects of the same commit, so focus it takes on a change is caught too.
  useLayoutEffect(() => {
    const next = reading && isTouchScreen();
    if (next && !watching.current && surface.current) release(surface.current);
    watching.current = next;
  }, [surface, reading]);
  useLayoutEffect(() => {
    const element = surface.current;
    if (!element) return;
    const guard = createSheetKeyboardGuard();
    const press = (event: Event) => guard.press(event.target);
    const focus = (event: FocusEvent) => {
      if (watching.current && guard.unrequested(event.target))
        (event.target as HTMLElement).blur();
    };
    element.addEventListener("pointerdown", press, true);
    element.addEventListener("focusin", focus, true);
    return () => {
      element.removeEventListener("pointerdown", press, true);
      element.removeEventListener("focusin", focus, true);
    };
  }, [surface]);
}
