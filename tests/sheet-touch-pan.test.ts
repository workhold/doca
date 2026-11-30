import { expect, it, vi } from "vitest";
import type { SpreadsheetEditorHandle } from "@smartdoca/sheet";
import {
  createSheetPan,
  sheetPanHost,
  type SheetPanHost,
} from "../apps/web/src/features/documents/sheet-touch-pan.js";

function fixture(begin = vi.fn(() => true)) {
  const host: SheetPanHost = {
    begin,
    panBy: vi.fn(),
    end: vi.fn(),
  };
  return { host, begin, pan: createSheetPan(host) };
}
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

it("lets a tap and a drift inside the threshold through to the editor", () => {
  const { host, pan } = fixture();
  pan.down(1, 100, 200);
  expect(pan.move(1, 103, 204)).toBe(false);
  expect(pan.up(1)).toBe(false);
  expect(host.begin).not.toHaveBeenCalled();
  expect(host.panBy).not.toHaveBeenCalled();
  expect(host.end).not.toHaveBeenCalled();
});

it("claims the drag once the finger passes the threshold and pans from where it started", () => {
  const { host, pan } = fixture();
  pan.down(1, 100, 200);
  expect(pan.move(1, 106, 200)).toBe(true);
  expect(pan.move(1, 106, 186)).toBe(true);
  expect(host.begin).toHaveBeenCalledTimes(1);
  expect(host.panBy).toHaveBeenCalledTimes(2);
  const total = vi.mocked(host.panBy).mock.calls.reduce(
    ([x, y], [dx, dy]) => [x + dx, y + dy] as [number, number],
    [0, 0] as [number, number],
  );
  expect(total).toEqual([6, -14]);
});

it("keeps every touch move from the editor while panning, but follows only its own finger", () => {
  const { host, pan } = fixture();
  pan.down(1, 100, 200);
  pan.move(1, 120, 200);
  expect(pan.move(2, 300, 300)).toBe(true);
  expect(host.panBy).toHaveBeenCalledTimes(1);
  expect(pan.up(2)).toBe(false);
  expect(host.end).not.toHaveBeenCalled();
});

it("follows a finger without claiming it, and measures the claim from wherever the finger is once it may", () => {
  const { host, pan } = fixture();
  pan.down(1, 100, 200);
  expect(pan.move(1, 200, 260, false)).toBe(false);
  expect(pan.move(1, 205, 260)).toBe(false);
  expect(host.begin).not.toHaveBeenCalled();
  expect(host.panBy).not.toHaveBeenCalled();
  expect(pan.move(1, 210, 260)).toBe(true);
  expect(host.panBy).toHaveBeenCalledTimes(1);
  expect(host.panBy).toHaveBeenCalledWith(10, 0);
});

it("returns the gesture when the tracked finger lifts, once", () => {
  const { host, pan } = fixture();
  pan.down(1, 100, 200);
  pan.move(1, 100, 240);
  expect(pan.up(1)).toBe(true);
  expect(pan.up(1)).toBe(false);
  expect(pan.move(1, 100, 260)).toBe(false);
  expect(host.end).toHaveBeenCalledTimes(1);
});

it("ignores moves and releases of fingers it does not track", () => {
  const { host, pan } = fixture();
  pan.down(1, 100, 200);
  expect(pan.move(2, 160, 260)).toBe(false);
  expect(pan.up(2)).toBe(false);
  pan.up(1);
  expect(host.begin).not.toHaveBeenCalled();
});

it("hands the gesture straight back when the host gives it up on the first move", () => {
  let pan!: ReturnType<typeof createSheetPan>;
  const end = vi.fn();
  pan = createSheetPan({ begin: () => true, panBy: () => pan.cancel(), end });
  pan.down(1, 100, 200);
  expect(pan.move(1, 130, 200)).toBe(false);
  expect(end).toHaveBeenCalledTimes(1);
  expect(pan.move(1, 160, 200)).toBe(false);
  expect(end).toHaveBeenCalledTimes(1);
});

it("leaves the whole gesture to the editor when the host cannot claim it", () => {
  const { host, pan } = fixture(vi.fn(() => false));
  pan.down(1, 100, 200);
  expect(pan.move(1, 130, 200)).toBe(false);
  expect(pan.move(1, 160, 200)).toBe(false);
  expect(host.panBy).not.toHaveBeenCalled();
  expect(host.end).not.toHaveBeenCalled();
});

it("ends a pan that lost its release instead of keeping the sheet to itself", () => {
  const { host, pan } = fixture();
  pan.down(1, 100, 200);
  pan.move(1, 130, 200);
  pan.down(9, 50, 50);
  expect(host.end).toHaveBeenCalledTimes(1);
  expect(pan.move(9, 80, 50)).toBe(true);
  expect(host.begin).toHaveBeenCalledTimes(2);
});

it("cancels a running pan once and is harmless without one", () => {
  const { host, pan } = fixture();
  pan.cancel();
  pan.down(1, 100, 200);
  pan.cancel();
  expect(host.end).not.toHaveBeenCalled();
  pan.down(1, 100, 200);
  pan.move(1, 100, 220);
  pan.cancel();
  pan.cancel();
  expect(host.end).toHaveBeenCalledTimes(1);
});

function runtime(zoom = 1, withSwitch = true, executeCommand = vi.fn(async () => true)) {
  const workbook = {
    getActiveSheet: () => ({ getZoom: () => zoom }),
    disableSelection: withSwitch ? vi.fn() : undefined,
    enableSelection: withSwitch ? vi.fn() : undefined,
  };
  const handle = {
    getRuntime: () => ({ univerAPI: { getActiveWorkbook: () => workbook, executeCommand } }),
  } as unknown as SpreadsheetEditorHandle;
  return { workbook, executeCommand, handle };
}

it("switches drag selection off for the pan and back on afterwards", async () => {
  const { workbook, handle } = runtime();
  const host = sheetPanHost(handle, vi.fn());
  expect(host.begin()).toBe(true);
  host.panBy(10, 0);
  await settle();
  expect(workbook.disableSelection).toHaveBeenCalledTimes(1);
  expect(workbook.enableSelection).not.toHaveBeenCalled();
  host.end();
  expect(workbook.enableSelection).toHaveBeenCalledTimes(1);
  expect(host.begin()).toBe(true);
  host.end();
  expect(workbook.disableSelection).toHaveBeenCalledTimes(2);
  expect(workbook.enableSelection).toHaveBeenCalledTimes(2);
});

it("scrolls against the finger's direction and divides screen pixels by the zoom", async () => {
  const { executeCommand, handle } = runtime(0.5);
  const host = sheetPanHost(handle, vi.fn());
  host.begin();
  host.panBy(30, -12);
  await settle();
  expect(executeCommand).toHaveBeenCalledWith("sheet.command.set-scroll-relative", {
    offsetX: -60,
    offsetY: 24,
  });
});

it("does not claim a sheet whose workbook lacks the selection switch", async () => {
  const { executeCommand, handle } = runtime(1, false);
  const host = sheetPanHost(handle, vi.fn());
  expect(host.begin()).toBe(false);
  host.end();
  await settle();
  expect(executeCommand).not.toHaveBeenCalled();
  expect(sheetPanHost({ getRuntime: () => null } as unknown as SpreadsheetEditorHandle, vi.fn()).begin()).toBe(false);
});

it("releases the pan when the scroll command fails", async () => {
  const abort = vi.fn();
  const failing = sheetPanHost(runtime(1, true, vi.fn(async () => false)).handle, abort);
  failing.begin();
  failing.panBy(10, 10);
  await settle();
  const throwing = sheetPanHost(runtime(1, true, vi.fn(async () => { throw new Error("gone"); })).handle, abort);
  throwing.begin();
  throwing.panBy(10, 10);
  await settle();
  expect(abort).toHaveBeenCalledTimes(2);
  const sync = sheetPanHost(runtime(1, true, vi.fn(() => { throw new Error("no sheet"); })).handle, abort);
  sync.begin();
  expect(() => sync.panBy(10, 10)).not.toThrow();
  expect(abort).toHaveBeenCalledTimes(3);
});

it("gives the gesture back even when the workbook no longer takes the switch", () => {
  const { workbook, handle } = runtime();
  const host = sheetPanHost(handle, vi.fn());
  host.begin();
  workbook.enableSelection = vi.fn(() => { throw new Error("disposed"); });
  expect(() => host.end()).not.toThrow();
  expect(workbook.enableSelection).toHaveBeenCalledTimes(1);
});
