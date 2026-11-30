/** jsdom ships no PointerEvent; the touch suites need the fields the sheet's listeners read. */
export function ensurePointerEvent() {
  if (typeof PointerEvent !== "undefined") return;
  class PointerEventShim extends MouseEvent {
    readonly pointerId: number;
    readonly pointerType: string;
    readonly isPrimary: boolean;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
      this.pointerType = init.pointerType ?? "";
      this.isPrimary = init.isPrimary ?? false;
    }
  }
  Object.defineProperty(globalThis, "PointerEvent", { value: PointerEventShim, configurable: true, writable: true });
}
