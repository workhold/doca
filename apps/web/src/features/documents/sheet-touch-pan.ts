import { useEffect, type RefObject } from "react";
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
    move(id: number, x: number, y: number) {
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

/** View mode on a touch screen: a one-finger drag across the sheet pans it instead of selecting cells.
 * Taps, comment-marker clicks, other fingers, mouse and pen keep the editor's own behaviour. */
export function useSheetTouchPan(
  surface: RefObject<HTMLElement | null>,
  handle: SpreadsheetEditorHandle | null,
  enabled: boolean,
) {
  useEffect(() => {
    const element = surface.current;
    if (!element || !handle || !enabled) return;
    const pan = createSheetPan(sheetPanHost(handle, () => pan.cancel()));
    let clickUntil = 0;
    const down = (event: PointerEvent) => {
      clickUntil = 0;
      if (
        !event.isPrimary ||
        event.pointerType !== "touch" ||
        !window.matchMedia("(pointer: coarse)").matches ||
        !(event.target instanceof HTMLCanvasElement) ||
        !event.target.closest(SHEET_CANVAS)
      )
        return;
      pan.down(event.pointerId, event.clientX, event.clientY);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch" && pan.move(event.pointerId, event.clientX, event.clientY))
        event.stopPropagation();
    };
    const up = (event: PointerEvent) => {
      if (event.pointerType === "touch" && pan.up(event.pointerId))
        clickUntil = performance.now() + CLICK_GRACE;
    };
    const click = (event: MouseEvent) => {
      if (performance.now() >= clickUntil) return;
      clickUntil = 0;
      event.stopPropagation();
      event.preventDefault();
    };
    element.addEventListener("pointerdown", down, true);
    element.addEventListener("pointermove", move, true);
    element.addEventListener("click", click, true);
    // A touch stays with the canvas it landed on; the window still sees the release if that canvas is gone.
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      element.removeEventListener("pointerdown", down, true);
      element.removeEventListener("pointermove", move, true);
      element.removeEventListener("click", click, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      pan.cancel();
    };
  }, [surface, handle, enabled]);
}
