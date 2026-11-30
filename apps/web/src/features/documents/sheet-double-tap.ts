/** Two taps this close, this soon, are one double tap. */
export const SHEET_DOUBLE_TAP_INTERVAL = 400;
export const SHEET_DOUBLE_TAP_DISTANCE = 24;

/**
 * Tells presses apart that continue the tap before them. A press is a tap while it is down only
 * if it stays near where it landed and lifts without having been taken for a drag.
 */
export function createSheetDoubleTap(
  interval = SHEET_DOUBLE_TAP_INTERVAL,
  distance = SHEET_DOUBLE_TAP_DISTANCE,
) {
  let pending: { x: number; y: number } | null = null;
  let last: { x: number; y: number } | null = null;
  const near = (from: { x: number; y: number }, x: number, y: number) => {
    const dx = x - from.x,
      dy = y - from.y;
    return dx * dx + dy * dy <= distance * distance;
  };
  return {
    /** A press lands; true when it continues the tap before it. Either way it replaces that tap. */
    press(x: number, y: number, sinceTap: number): boolean {
      const again = !!last && sinceTap <= interval && near(last, x, y);
      last = null;
      pending = { x, y };
      return again;
    },
    /** The press moved too far to still be a tap. */
    drift(x: number, y: number) {
      if (pending && !near(pending, x, y)) pending = null;
    },
    /** The press lifted where it stayed a tap. */
    lift() {
      last = pending;
      pending = null;
    },
    /** The press ended some other way. */
    reset() {
      pending = null;
      last = null;
    },
  };
}
