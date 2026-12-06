// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMenuFlipsUp } from "@web/shared/menu-flip.js";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no layout: give the elements the geometry the cases need.
function layout(menu: HTMLElement, details: HTMLElement, scroller: HTMLElement, o: { rowTop: number; menuHeight: number; scrollerBottom: number }) {
  vi.spyOn(details, "getBoundingClientRect").mockReturnValue({ top: o.rowTop, bottom: o.rowTop + 60, left: 0, right: 300, width: 300, height: 60, x: 0, y: o.rowTop } as DOMRect);
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: o.scrollerBottom, left: 0, right: 552, width: 552, height: o.scrollerBottom, x: 0, y: 0 } as DOMRect);
  Object.defineProperty(menu, "offsetHeight", { configurable: true, get: () => o.menuHeight });
}

let details!: HTMLDetailsElement;
// One ref object for the whole test: the hook reads `ref.current` when it runs, after the element exists.
const detailsRef: { current: HTMLDetailsElement | null } = { current: null };
function Menu() {
  useMenuFlipsUp(detailsRef);
  details = detailsRef.current!;
  return createElement(
    "details",
    {
      ref: (e: HTMLElement | null) => { detailsRef.current = e as HTMLDetailsElement | null; details = e as HTMLDetailsElement; },
      className: "menu",
    },
    createElement("summary", null, "More"),
    createElement("div", { className: "menu-items" }, createElement("button", { type: "button" }, "Delete")),
  );
}

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
async function mount(scrollerStyle = "overflow-y: auto") {
  host = document.createElement("div");
  host.className = "dashboard-scroll-host";
  host.setAttribute("style", scrollerStyle);
  document.body.append(host);
  root = createRoot(host);
  await act(() => root.render(createElement(Menu)));
}
const toggle = () => act(() => { details.open = true; details.dispatchEvent(new Event("toggle")); });

beforeEach(() => { vi.spyOn(window, "innerHeight", "get").mockReturnValue(718); });
afterEach(async () => { await act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });

it("leaves the menu pointing down when it fits inside the scrolling list", async () => {
  await mount();
  layout(details.lastElementChild as HTMLElement, details, host, { rowTop: 200, menuHeight: 53, scrollerBottom: 718 });
  await toggle();
  expect(details.classList.contains("flip-up")).toBe(false);
});

it("flips the menu up when it would run past the bottom of the scrolling list", async () => {
  await mount();
  // row at 640, menu 53 tall, 35 below the row's top: the menu ends at 693, past the list's bottom at 660.
  layout(details.lastElementChild as HTMLElement, details, host, { rowTop: 640, menuHeight: 53, scrollerBottom: 660 });
  await toggle();
  expect(details.classList.contains("flip-up")).toBe(true);
});

it("measures against the window when no ancestor scrolls", async () => {
  await mount("overflow-y: visible");
  layout(details.lastElementChild as HTMLElement, details, host, { rowTop: 690, menuHeight: 53, scrollerBottom: 4000 });
  await toggle();
  // against the window (718): the menu ends at 690 + 53 + 35 = 778, so it flips.
  expect(details.classList.contains("flip-up")).toBe(true);
});

it("flips back down when it is opened again with room below", async () => {
  await mount();
  const menu = details.lastElementChild as HTMLElement;
  layout(menu, details, host, { rowTop: 640, menuHeight: 53, scrollerBottom: 660 });
  await toggle();
  expect(details.classList.contains("flip-up")).toBe(true);
  await act(() => { details.open = false; details.dispatchEvent(new Event("toggle")); });
  layout(menu, details, host, { rowTop: 200, menuHeight: 53, scrollerBottom: 718 });
  await toggle();
  expect(details.classList.contains("flip-up")).toBe(false);
});
