import type { Resource } from "@web/shared/api.js";

const importTargets = new Map<string, readonly Resource["format"][]>([
  [".docx", ["rich_text"]],
  [".md", ["rich_text", "markdown"]],
  [".markdown", ["rich_text", "markdown"]],
  [".pdf", ["rich_text", "markdown"]],
  [".xlsx", ["spreadsheet"]],
  [".png", ["canvas"]],
  [".jpg", ["canvas"]],
  [".jpeg", ["canvas"]],
  [".webp", ["canvas"]],
  [".svg", ["canvas"]],
  [".pptx", ["presentation"]],
]);

export const documentImportExtensions = [...importTargets.keys()];

export function documentImportTargets(name: string): readonly Resource["format"][] {
  const extension = name.match(/\.[^.]+$/u)?.[0].toLowerCase();
  return (extension && importTargets.get(extension)) || [];
}
