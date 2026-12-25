import { translate, type Locale } from "@doca/i18n";
import { convertEditablePdf } from "@doca/editor-conversion";
export { pdfTextBlocks, type PdfTextRun } from "@doca/editor-conversion";

export function importEditablePdf(file: File, signal?: AbortSignal, locale: Locale = "zh") {
  return convertEditablePdf(file, signal, locale, key => translate(locale, key));
}
