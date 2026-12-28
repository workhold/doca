/**
 * Extract text parts from the persisted file_extracts JSON without mutating
 * the source record. Invalid or non-text extract payloads simply produce no
 * text, matching the existing file projection behavior.
 */
export function fileExtractText(result: string | null | undefined) {
  if (!result) return "";
  try {
    const parsed: unknown = JSON.parse(result);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !Array.isArray((parsed as { parts?: unknown }).parts)
    )
      return "";
    return (parsed as { parts: unknown[] }).parts
      .filter(
        (part): part is { type: "text"; text: string } =>
          !!part &&
          typeof part === "object" &&
          (part as { type?: unknown }).type === "text" &&
          typeof (part as { text?: unknown }).text === "string" &&
          (part as { text: string }).text.length > 0,
      )
      .map((part) => part.text)
      .join("\n")
      .trim();
  } catch {
    return "";
  }
}
