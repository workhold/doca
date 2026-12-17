import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { useI18n } from "@web/shared/i18n.js";

const widthKey = "doca.library-sidebar.width";
const defaultWidth = 260;
const minWidth = 180;
const maxWidth = 480;
const limitWidth = (width: number) => Math.round(Math.min(maxWidth, Math.max(minWidth, width)));

function savedWidth() {
  try {
    const stored = localStorage.getItem(widthKey);
    if (stored && Number.isFinite(Number(stored))) return limitWidth(Number(stored));
  } catch {
    // The pane still resizes when local storage is unavailable.
  }
  return defaultWidth;
}

export function LibrarySidebarResize({ sidebarId }: { sidebarId: string }) {
  const { t } = useI18n();
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; x: number; startWidth: number } | null>(null);
  const [width, setWidth] = useState(savedWidth);
  const [dragging, setDragging] = useState(false);

  useLayoutEffect(() => {
    const shell = handle.current?.parentElement;
    shell?.style.setProperty("--library-sidebar-width", `${width}px`);
    return () => { shell?.style.removeProperty("--library-sidebar-width"); };
  }, [width]);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (!drag.current && (event.key === widthKey || event.key === null)) setWidth(savedWidth());
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  function save(next: number) {
    setWidth(next);
    try {
      localStorage.setItem(widthKey, String(next));
    } catch {
      // Keep the current width in memory for this view.
    }
  }

  function finish(event: PointerEvent<HTMLDivElement>, canceled: boolean) {
    const active = drag.current;
    if (!active || event.pointerId !== active.pointerId) return;
    drag.current = null;
    setDragging(false);
    if (canceled) setWidth(active.startWidth);
    else save(limitWidth(active.startWidth + event.clientX - active.x));
  }

  const label = t("nav.resizeLibrarySidebar");
  return (
    <div
      ref={handle}
      className="library-sidebar-resize"
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-controls={sidebarId}
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      tabIndex={0}
      title={label}
      data-dragging={dragging || undefined}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointerId: event.pointerId, x: event.clientX, startWidth: width };
        setDragging(true);
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (active?.pointerId === event.pointerId) {
          setWidth(limitWidth(active.startWidth + event.clientX - active.x));
        }
      }}
      onPointerUp={(event) => finish(event, false)}
      onPointerCancel={(event) => finish(event, true)}
      onLostPointerCapture={(event) => finish(event, true)}
      onKeyDown={(event) => {
        if (drag.current) return;
        const step = event.shiftKey ? 48 : 12;
        let next: number;
        switch (event.key) {
          case "ArrowLeft": next = width - step; break;
          case "ArrowRight": next = width + step; break;
          case "Home": next = minWidth; break;
          case "End": next = maxWidth; break;
          default: return;
        }
        event.preventDefault();
        save(limitWidth(next));
      }}
    />
  );
}
