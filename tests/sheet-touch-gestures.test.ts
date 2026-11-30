// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { ensurePointerEvent } from "./support/pointer-event.js";

ensurePointerEvent();
import type { SpreadsheetEditorHandle } from "@smartdoca/sheet";
import { listenSheetTouch } from "../apps/web/src/features/documents/sheet-touch-pan.js";
import { touchScreenQuery } from "../apps/web/src/features/documents/touch-screen.js";

afterEach(() => {
  Reflect.deleteProperty(window, "matchMedia");
  document.body.replaceChildren();
});

/** One finger at a time, on the grid of a sheet in an editor that can be panned. */
function fixture() {
  window.matchMedia = (query: string): MediaQueryList =>
    ({ matches: query === touchScreenQuery, media: query }) as MediaQueryList;
  const section = document.createElement("section"),
    canvasBox = document.createElement("div"),
    grid = document.createElement("canvas");
  canvasBox.className = "uos-editor__canvas";
  canvasBox.append(grid);
  section.append(canvasBox);
  document.body.append(section);
  // What a listener at the engine's place (the grid) ends up receiving.
  const seen: string[] = [];
  for (const type of ["pointerdown", "pointermove", "pointerup", "click"])
    grid.addEventListener(type, () => seen.push(type));
  const workbook = {
    getActiveSheet: () => ({ getZoom: () => 1 }),
    disableSelection: vi.fn(),
    enableSelection: vi.fn(),
  };
  const executeCommand = vi.fn(async (_id: string, _params?: { offsetX: number; offsetY: number }) => true);
  const handle = {
    getRuntime: () => ({ univerAPI: { getActiveWorkbook: () => workbook, executeCommand } }),
    // The cell the first tap selected: it spans x 88..112, so a tap at 118 is on the next cell.
    getSelectionRect: () => ({ left: 88, top: 188, right: 112, bottom: 252 }),
  } as unknown as SpreadsheetEditorHandle;
  const state = { open: true, wants: true };
  const doubleTap = vi.fn();
  let clock = 0;
  const disconnect = listenSheetTouch(
    section,
    handle,
    { open: () => state.open, wants: () => state.wants, doubleTap },
    () => clock,
  );
  const touch = (
    type: string,
    x: number,
    y: number,
    rest: PointerEventInit & { target?: EventTarget } = {},
  ) =>
    (rest.target ?? grid).dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: 7,
        pointerType: "touch",
        isPrimary: true,
        clientX: x,
        clientY: y,
        ...rest,
      }),
    );
  return {
    seen, workbook, executeCommand, doubleTap, state, disconnect, touch,
    grid, section,
    later: (ms: number) => { clock += ms; },
    tap: (x: number, y: number) => { touch("pointerdown", x, y); touch("pointerup", x, y); touch("click", x, y); },
  };
}

it("passes a single tap through to the editor and asks for nothing", () => {
  const f = fixture();
  f.tap(100, 200);
  expect(f.seen).toEqual(["pointerdown", "pointerup", "click"]);
  expect(f.doubleTap).not.toHaveBeenCalled();
  f.disconnect();
});

it("keeps the second press of a double tap from the editor and asks for the edit once", () => {
  const f = fixture();
  f.tap(100, 200);
  f.later(200);
  f.tap(104, 198);
  expect(f.seen).toEqual(["pointerdown", "pointerup", "click"]);
  expect(f.doubleTap).toHaveBeenCalledTimes(1);
  f.later(100);
  f.tap(104, 198);
  // The tap that completed the double tap cannot start another one.
  expect(f.seen).toEqual(["pointerdown", "pointerup", "click", "pointerdown", "pointerup", "click"]);
  expect(f.doubleTap).toHaveBeenCalledTimes(1);
  f.disconnect();
});

it("treats two taps on different spots, or too far apart in time, as two taps", () => {
  const f = fixture();
  f.tap(100, 200);
  f.later(100);
  f.tap(300, 400);
  expect(f.seen).toHaveLength(6);
  f.later(600);
  f.tap(300, 400);
  expect(f.seen).toHaveLength(9);
  expect(f.doubleTap).not.toHaveBeenCalled();
  f.disconnect();
});

it("turns a press that follows a tap but drags into a pan, from where the press began", async () => {
  const f = fixture();
  f.tap(100, 200);
  f.later(100);
  f.touch("pointerdown", 100, 200);
  f.touch("pointermove", 103, 201);
  // A held press is not the editor's while it may still be the second tap.
  expect(f.seen).toEqual(["pointerdown", "pointerup", "click"]);
  f.touch("pointermove", 140, 230);
  f.touch("pointermove", 150, 260);
  f.touch("pointerup", 150, 260);
  f.touch("click", 150, 260);
  await Promise.resolve();
  expect(f.doubleTap).not.toHaveBeenCalled();
  expect(f.workbook.disableSelection).toHaveBeenCalledTimes(1);
  expect(f.workbook.enableSelection).toHaveBeenCalledTimes(1);
  // The whole travel since the press began, in two moves.
  expect(f.executeCommand.mock.calls.map(([, params]) => [params?.offsetX, params?.offsetY])).toEqual([[-40, -30], [-10, -30]]);
  expect(f.seen).toEqual(["pointerdown", "pointerup", "click"]);
  f.disconnect();
});

it("does not count a drag before a tap as a double tap", () => {
  const f = fixture();
  f.touch("pointerdown", 100, 200);
  f.touch("pointermove", 160, 200);
  f.touch("pointerup", 160, 200);
  f.later(60);
  f.tap(160, 200);
  expect(f.doubleTap).not.toHaveBeenCalled();
  f.disconnect();
});

it("claims nothing while a cell is being edited", () => {
  const f = fixture();
  f.state.open = false;
  f.tap(100, 200);
  f.later(100);
  f.tap(100, 200);
  expect(f.seen).toHaveLength(6);
  expect(f.doubleTap).not.toHaveBeenCalled();
  f.touch("pointerdown", 100, 200);
  f.touch("pointermove", 160, 240);
  f.touch("pointerup", 160, 240);
  expect(f.workbook.disableSelection).not.toHaveBeenCalled();
  expect(f.seen.slice(-3)).toEqual(["pointerdown", "pointermove", "pointerup"]);
  f.disconnect();
});

it("pans a drag that began during an edit once the sheet is being browsed again, from where the finger is by then", async () => {
  const f = fixture();
  f.state.open = false;
  f.touch("pointerdown", 100, 200);
  f.touch("pointermove", 130, 230);
  expect(f.workbook.disableSelection).not.toHaveBeenCalled();
  f.state.open = true;
  f.touch("pointermove", 150, 250);
  f.touch("pointerup", 150, 250);
  await Promise.resolve();
  expect(f.workbook.disableSelection).toHaveBeenCalledTimes(1);
  expect(f.executeCommand.mock.calls.map(([, params]) => [params?.offsetX, params?.offsetY])).toEqual([[-20, -20]]);
  // The editor saw the press begin and the first move; it also sees the release, which ends its own gesture.
  expect(f.seen).toEqual(["pointerdown", "pointermove", "pointerup"]);
  f.disconnect();
});

it("ignores a second finger, a mouse and a touch that starts off the grid", () => {
  const f = fixture();
  f.touch("pointerdown", 100, 200, { isPrimary: false });
  f.touch("pointerup", 100, 200, { isPrimary: false });
  f.touch("pointerdown", 100, 200, { pointerType: "mouse" });
  f.touch("pointerup", 100, 200, { pointerType: "mouse" });
  f.touch("pointerdown", 100, 200, { target: f.section });
  f.touch("pointerup", 100, 200, { target: f.section });
  expect(f.seen).toEqual(["pointerdown", "pointerup", "pointerdown", "pointerup"]);
  f.later(100);
  f.tap(100, 200);
  f.later(100);
  f.tap(100, 200);
  expect(f.doubleTap).toHaveBeenCalledTimes(1);
  f.disconnect();
});

it("treats a close second press on another cell as that cell's own tap, not a double tap", () => {
  const f = fixture();
  f.tap(100, 200);
  f.later(100);
  // 18 pixels right: within the pair distance, but past the selected cell's right edge at 112.
  f.tap(118, 200);
  expect(f.doubleTap).not.toHaveBeenCalled();
  expect(f.seen).toEqual(["pointerdown", "pointerup", "click", "pointerdown", "pointerup", "click"]);
  f.disconnect();
});

it("keeps a pan running when another finger is cancelled, and ends it for its own finger", () => {
  const f = fixture();
  f.touch("pointerdown", 100, 200);
  f.touch("pointermove", 130, 230);
  f.touch("pointercancel", 100, 200, { pointerId: 8 });
  f.touch("pointermove", 150, 250);
  expect(f.workbook.enableSelection).not.toHaveBeenCalled();
  f.touch("pointercancel", 150, 250, { pointerId: 7 });
  expect(f.workbook.enableSelection).toHaveBeenCalledTimes(1);
  f.touch("pointermove", 170, 250);
  expect(f.executeCommand).toHaveBeenCalledTimes(2);
  f.disconnect();
});

it("opens no edit for a held press that turned into a drag", () => {
  const f = fixture();
  f.tap(100, 200);
  f.later(100);
  f.touch("pointerdown", 100, 200);
  f.state.open = false; // the pan may not claim; the press stays held
  f.touch("pointermove", 160, 200);
  f.touch("pointermove", 170, 210);
  f.touch("pointerup", 170, 210);
  f.touch("click", 170, 210);
  expect(f.doubleTap).not.toHaveBeenCalled();
  expect(f.workbook.disableSelection).not.toHaveBeenCalled();
  // The whole held gesture stayed away from the editor.
  expect(f.seen).toEqual(["pointerdown", "pointerup", "click"]);
  f.disconnect();
});

it("holds the second press only for a reader who may edit, and passes a read-only one through", () => {
  const f = fixture();
  f.tap(100, 200);
  f.later(100);
  f.state.wants = false;
  f.tap(104, 198);
  expect(f.doubleTap).not.toHaveBeenCalled();
  // The read-only reader's second tap went to the editor like any tap.
  expect(f.seen).toEqual(["pointerdown", "pointerup", "click", "pointerdown", "pointerup", "click"]);
  f.state.wants = true;
  f.later(100);
  f.tap(104, 198);
  expect(f.doubleTap).toHaveBeenCalledTimes(1);
  f.disconnect();
});

it("stops listening when disconnected", () => {
  const f = fixture();
  f.tap(100, 200);
  f.later(100);
  f.disconnect();
  f.tap(100, 200);
  expect(f.seen).toHaveLength(6);
  expect(f.doubleTap).not.toHaveBeenCalled();
});
