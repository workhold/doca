import { useEffect, useRef, type RefObject } from "react";
import { createSheetDoubleTap, SHEET_DOUBLE_TAP_DISTANCE } from "@web/features/documents/sheet-double-tap.js";
import { isTouchScreen } from "@web/features/documents/touch-screen.js";
import type { SpreadsheetEditorHandle, SpreadsheetFacade } from "@smartdoca/sheet";

/** A finger travels this many CSS pixels before a drag stops being a tap. */
export const SHEET_PAN_THRESHOLD = 6;
/** A pan that stayed inside the browser's own tap slop still ends in a click; drop that one. */
const CLICK_GRACE = 400;
/** Scrolls by sheet units. The engine's wheel handler and its mobile controller call it per frame. */
const SCROLL_RELATIVE = "sheet.command.set-scroll-relative";
/** The package's canvas container; floating objects and comment markers live outside it. */
const SHEET_CANVAS = ".uos-editor__canvas";

/** Univer's drag-selection switch. The package's declared workbook type leaves it out. */
type SelectionSwitch = { disableSelection(): void; enableSelection(): void };
type Workbook = NonNullable<ReturnType<SpreadsheetFacade["getActiveWorkbook"]>>;

export type SheetPanHost = {
  /** Claim the gesture; false leaves the whole gesture to the editor. */
  begin(): boolean;
  /** Move the sheet content by as many CSS pixels as the finger moved. */
  panBy(x: number, y: number): void;
  /** Give the gesture back; called once for every accepted claim. */
  end(): void;
};

/** Follows the primary touch pointer: a tap passes through, a drag past `threshold` pans.
 * Every method answers whether the pan owns the event, so the caller keeps it from the editor. */
export function createSheetPan(host: SheetPanHost, threshold = SHEET_PAN_THRESHOLD) {
  let pointer: { id: number; x: number; y: number } | null = null;
  let panning = false;
  const release = () => {
    const ended = panning;
    pointer = null;
    panning = false;
    if (ended) host.end();
    return ended;
  };
  return {
    down(id: number, x: number, y: number) {
      // Only the primary touch is reported here, and a new one cannot start while the tracked
      // finger is down: so a pan still running lost its release and ends instead of keeping
      // the sheet to itself.
      release();
      pointer = { id, x, y };
      return false;
    },
    /** `allowed` false follows the finger without claiming it; the claim is then measured from wherever the finger is once it may. */
    move(id: number, x: number, y: number, allowed = true) {
      const tracked = pointer;
      if (panning) {
        if (tracked?.id === id) {
          host.panBy(x - tracked.x, y - tracked.y);
          tracked.x = x;
          tracked.y = y;
        }
        return true;
      }
      if (tracked?.id !== id) return false;
      if (!allowed) {
        tracked.x = x;
        tracked.y = y;
        return false;
      }
      const dx = x - tracked.x,
        dy = y - tracked.y;
      if (dx * dx + dy * dy < threshold * threshold) return false;
      if (!host.begin()) {
        pointer = null;
        return false;
      }
      panning = true;
      host.panBy(dx, dy);
      // The host may hand the gesture straight back.
      if (!panning) return false;
      tracked.x = x;
      tracked.y = y;
      return true;
    },
    up(id: number) {
      return pointer?.id === id && release();
    },
    cancel: release,
  };
}

/** Drives the pan through the package handle's public runtime only. */
export function sheetPanHost(handle: SpreadsheetEditorHandle, abort: () => void): SheetPanHost {
  let api: SpreadsheetFacade | null = null;
  let workbook: SelectionSwitch | null = null;
  let zoom = 1;
  return {
    begin() {
      const runtime = handle.getRuntime()?.univerAPI ?? null;
      const target = runtime?.getActiveWorkbook() as unknown as (Workbook & SelectionSwitch) | null;
      if (
        !runtime ||
        typeof target?.disableSelection !== "function" ||
        typeof target.enableSelection !== "function"
      )
        return false;
      api = runtime;
      workbook = target;
      zoom = target.getActiveSheet().getZoom() || 1;
      target.disableSelection();
      return true;
    },
    panBy(x, y) {
      // A finger moves in screen pixels while the command counts pre-zoom sheet units;
      // content follows the finger, which is the opposite direction of the scroll offset.
      try {
        void api
          ?.executeCommand(SCROLL_RELATIVE, { offsetX: -x / zoom, offsetY: -y / zoom })
          .then(
            (done) => {
              if (!done) abort();
            },
            abort,
          );
      } catch {
        abort();
      }
    },
    end() {
      const current = workbook;
      api = null;
      workbook = null;
      zoom = 1;
      try {
        current?.enableSelection();
      } catch {
        // The workbook went away with the gesture; nothing is left to switch back on.
      }
    },
  };
}

/** Touches on a sheet the host takes part in: a drag pans, two taps on one cell ask for an edit. */
export type SheetTouchState = {
  /** Whether the sheet is being browsed (read); while it is not, the editor keeps every touch. */
  open(): boolean;
  /** Whether a press at this point, continuing a tap, is a double tap the host wants; absent means yes. */
  wants?(x: number, y: number): boolean;
  /** The second tap of a double tap, which the editor never sees. */
  doubleTap(): void;
};

/**
 * Follows the primary finger on the sheet's grid. A tap passes through to the editor. A drag past the
 * threshold pans the sheet. A press that continues a tap soon after, near it, is held back from the
 * editor, since the editor would take two taps for its own double click; it is a double tap unless
 * it turns into a drag. The returned function stops listening.
 */
export function listenSheetTouch(
  element: HTMLElement,
  handle: SpreadsheetEditorHandle,
  state: SheetTouchState,
  now: () => number = () => performance.now(),
): () => void {
  const pan = createSheetPan(sheetPanHost(handle, () => pan.cancel()));
  const taps = createSheetDoubleTap();
  let clickUntil = 0;
  let pressed: number | null = null;
  // The press that continues a tap: kept from the editor until it is known to be a tap or a drag.
  let held: number | null = null;
  let heldAt: { x: number; y: number } | null = null;
  let lifted = 0;
  const forget = () => {
    pan.cancel();
    taps.reset();
    pressed = null;
    held = null;
  };
  const down = (event: PointerEvent) => {
    clickUntil = 0;
    if (
      !event.isPrimary ||
      event.pointerType !== "touch" ||
      !isTouchScreen() ||
      !(event.target instanceof HTMLCanvasElement) ||
      !event.target.closest(SHEET_CANVAS)
    )
      return;
    pressed = event.pointerId;
    held = null;
    pan.down(event.pointerId, event.clientX, event.clientY);
    if (!state.open()) {
      taps.reset();
      return;
    }
    const continues = taps.press(event.clientX, event.clientY, now() - lifted) && (state.wants?.(event.clientX, event.clientY) ?? true);
    if (!continues) return;
    // A pair is two taps on one cell: the editor opens the cell the first tap selected, so a press
    // outside that cell is a tap on another cell and goes to the editor, however close it landed.
    const cell = handle.getSelectionRect();
    if (
      !cell ||
      event.clientX < cell.left ||
      event.clientX > cell.right ||
      event.clientY < cell.top ||
      event.clientY > cell.bottom
    )
      return;
    held = event.pointerId;
    heldAt = { x: event.clientX, y: event.clientY };
    event.stopPropagation();
  };
  const move = (event: PointerEvent) => {
    if (event.pointerType !== "touch") return;
    if (pressed === event.pointerId) taps.drift(event.clientX, event.clientY);
    const claimed = pan.move(event.pointerId, event.clientX, event.clientY, state.open());
    if (claimed) taps.reset();
    if (claimed || held === event.pointerId) event.stopPropagation();
  };
  const up = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || pressed !== event.pointerId) return;
    pressed = null;
    const wasHeld = held === event.pointerId;
    held = null;
    const panned = pan.up(event.pointerId);
    if (panned || wasHeld) clickUntil = now() + CLICK_GRACE;
    if (panned) {
      taps.reset();
      // The editor saw this press begin, so it gets to see it end; only a held press is the host's alone.
      if (wasHeld) event.stopPropagation();
      return;
    }
    if (wasHeld) {
      event.stopPropagation();
      // A held press that travelled was a drag the pan could not take; it opens no edit.
      const travel = heldAt ? Math.hypot(event.clientX - heldAt.x, event.clientY - heldAt.y) : 0;
      heldAt = null;
      taps.reset();
      if (travel <= SHEET_DOUBLE_TAP_DISTANCE) state.doubleTap();
      return;
    }
    taps.lift();
    lifted = now();
  };
  const cancel = (event: PointerEvent) => {
    // Only the tracked finger ending cancels the gesture; another finger's cancel leaves it running.
    if (event.pointerType !== "touch" || pressed !== event.pointerId) return;
    forget();
  };
  const click = (event: MouseEvent) => {
    if (now() >= clickUntil) return;
    clickUntil = 0;
    event.stopPropagation();
    event.preventDefault();
  };
  element.addEventListener("pointerdown", down, true);
  element.addEventListener("pointermove", move, true);
  element.addEventListener("click", click, true);
  // A touch stays with the canvas it landed on; the window still sees the release if that canvas is gone.
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", cancel, true);
  return () => {
    element.removeEventListener("pointerdown", down, true);
    element.removeEventListener("pointermove", move, true);
    element.removeEventListener("click", click, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", cancel, true);
    forget();
  };
}

/** Touch handling for a sheet on a touch screen; see `listenSheetTouch`. */
export function useSheetTouch(
  surface: RefObject<HTMLElement | null>,
  handle: SpreadsheetEditorHandle | null,
  state: SheetTouchState,
) {
  // The listener is installed once per editor; what it asks is read fresh at every touch.
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => {
    const element = surface.current;
    if (!element || !handle) return;
    return listenSheetTouch(element, handle, {
      open: () => latest.current.open(),
      wants: (x, y) => latest.current.wants?.(x, y) ?? true,
      doubleTap: () => latest.current.doubleTap(),
    });
  }, [surface, handle]);
}
