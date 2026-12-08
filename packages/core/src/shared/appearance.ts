export const appearanceOptions = ["light", "soft", "dark"] as const;

export type Appearance = (typeof appearanceOptions)[number];

export function editorColorMode(appearance: Appearance): "light" | "dark" {
  return appearance === "dark" ? "dark" : "light";
}
