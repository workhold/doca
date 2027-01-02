// The picker, outbox and sender share one explicit-effort vocabulary. The
// server further limits these values for the selected model on admission.
export function isComposerEffort(
  kind: string,
  level: unknown,
): level is "low" | "medium" | "high" | "max" {
  return (
    level === "low" ||
    level === "medium" ||
    level === "high" ||
    (kind === "compatible" && level === "max")
  );
}
