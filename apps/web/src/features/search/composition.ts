/** IME confirmation/cancellation keys belong to the input method. */
export function composingKey(event: {
  isComposing?: boolean;
  keyCode?: number;
}) {
  return event.isComposing || event.keyCode === 229;
}

/** Keep unfinished IME text out of find/reveal, which can move editor focus. */
export function createCompositionGate(commit: (value: string) => void) {
  let composing = false;
  return {
    get composing() {
      return composing;
    },
    start() {
      composing = true;
    },
    change(value: string) {
      if (!composing) commit(value);
    },
    end(value: string) {
      composing = false;
      commit(value);
    },
  };
}

/** Keep the find panel usable from its own fields without stealing keys from other inputs. */
export function findShortcut(event: KeyboardEvent) {
  if (composingKey(event) || event.ctrlKey === event.metaKey || event.altKey || event.shiftKey)
    return;
  const key = event.key.toLowerCase();
  if (key !== "f" && key !== "h") return;
  const target = event.target;
  if (target instanceof Element && (
    target.closest('[role="dialog"], .rich-comment-composer') ||
    (target.closest("input,textarea,select") && !target.closest(".document-find-panel"))
  )) return;
  return key === "h" ? "replace" : "find";
}
