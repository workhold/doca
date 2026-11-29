import { useEffect, type RefObject } from "react";

/**
 * Dismisses a <details> popover the way the header menus do: an outside pointer press or
 * Escape closes it, Escape also returns focus to its summary, and a hash navigation
 * closes it so no popover outlives the page it was opened on.
 */
export function useDismissibleDetails(ref: RefObject<HTMLDetailsElement | null>) {
  useEffect(() => {
    const close = () => {
      if (ref.current) ref.current.open = false;
    };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !ref.current?.open) return;
      close();
      ref.current.querySelector("summary")?.focus();
    };
    // Capture phase: a document-level Escape handler that closes every open menu must
    // run after this one, or the summary would never receive the focus.
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("hashchange", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("hashchange", close);
    };
  }, [ref]);
}
