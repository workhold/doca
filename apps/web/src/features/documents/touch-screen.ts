/** The primary pointer is a finger: phones and tablets. A desktop window, however narrow, has a fine one. */
export const touchScreenQuery = "(pointer: coarse)";

export function isTouchScreen(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(touchScreenQuery).matches
  );
}
