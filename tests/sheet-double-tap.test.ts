import { expect, it } from "vitest";
import {
  createSheetDoubleTap,
  SHEET_DOUBLE_TAP_DISTANCE,
  SHEET_DOUBLE_TAP_INTERVAL,
} from "../apps/web/src/features/documents/sheet-double-tap.js";

const tap = (taps: ReturnType<typeof createSheetDoubleTap>, at: number, x = 100, y = 200) => {
  taps.press(x, y, at);
  taps.lift();
};

it("pairs a press that lands on the last tap soon after it, and only once", () => {
  const taps = createSheetDoubleTap();
  tap(taps, 0);
  expect(taps.press(100, 200, SHEET_DOUBLE_TAP_INTERVAL)).toBe(true);
  // The continuing press took the place of the tap it continued.
  expect(taps.press(100, 200, 10)).toBe(false);
  tap(taps, 0);
  expect(taps.press(110, 190, SHEET_DOUBLE_TAP_INTERVAL + 1)).toBe(false);
  tap(taps, 0);
  const outside = SHEET_DOUBLE_TAP_DISTANCE + 1;
  expect(taps.press(100 + outside, 200, 10)).toBe(false);
  tap(taps, 0);
  const inside = SHEET_DOUBLE_TAP_DISTANCE - 1;
  expect(taps.press(100 + inside, 200, SHEET_DOUBLE_TAP_INTERVAL)).toBe(true);
});

it("forgets a press that moved, was cut short, or was a drag", () => {
  const taps = createSheetDoubleTap();
  taps.press(100, 200, 0);
  taps.drift(130, 240);
  taps.lift();
  expect(taps.press(100, 200, 10)).toBe(false);
  taps.press(100, 200, 0);
  taps.reset();
  expect(taps.press(100, 200, 10)).toBe(false);
  // A drift inside the tap slop keeps the press a tap.
  taps.press(100, 200, 0);
  taps.drift(104, 203);
  taps.lift();
  expect(taps.press(104, 203, SHEET_DOUBLE_TAP_INTERVAL)).toBe(true);
});

it("starts with nothing to continue", () => {
  expect(createSheetDoubleTap().press(50, 50, 0)).toBe(false);
});
