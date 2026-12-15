type PdfPreviewCompatibilityMode = "auto" | "legacy";

let mode: PdfPreviewCompatibilityMode | undefined;

export function pdfPreviewCompatibilityMode(): PdfPreviewCompatibilityMode {
  mode ??= typeof Promise.withResolvers === "function" && typeof URL.parse === "function"
    ? "auto"
    : "legacy";
  return mode;
}
