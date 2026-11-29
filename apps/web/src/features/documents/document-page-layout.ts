export type DocumentPageWidth = "a4" | "a3" | "fluid";
export function parseDocumentPageWidth(
  value: string | null,
): DocumentPageWidth {
  return value === "a3" || value === "fluid" ? value : "a4";
}

// CSS pixels at 96 dpi, portrait paper width. These are view settings, not print settings.
export function documentPaperWidth(mode: DocumentPageWidth): number {
  return mode === "a4" ? 794 : mode === "a3" ? 1123 : 0;
}

// The page keeps this much room around the paper.
const paperMargins = 40;

/**
 * Whether a page keeps its paper width in a pane of the given width. A page without a
 * paper width always fits; so does one whose pane has not been measured yet.
 */
export function paperFitsPane(width: number, mode: DocumentPageWidth): boolean {
  const paper = documentPaperWidth(mode);
  return paper === 0 || width <= 0 || width >= paper + paperMargins;
}

export function documentPageLayout(
  width: number,
  mode: DocumentPageWidth,
  outlineWanted: boolean,
) {
  const paper = documentPaperWidth(mode);
  const budget = Math.max(0, width - paperMargins);
  const body = paper || 540;
  // Preserve navigation first; comments move into a drawer before the outline.
  const outlineInline = paper ? budget >= body + 216 : width >= 800;
  const commentsInline = paper
    ? budget >= body + 296 + (outlineWanted ? 216 : 0)
    : width > (outlineWanted ? 1050 : 800);
  return { paper, commentsInline, outlineInline };
}
