import { CONFIG } from "../config.js";

/**
 * Formats an instant for the migrated document in the configured time zone
 * (default Asia/Shanghai). Persisted timestamps stay RFC 3339 UTC; only the
 * human-readable document text uses this format.
 */
export function formatLocalTime(
  value: string | Date,
  timeZone: string = CONFIG.migrationTimeZone,
): string {
  if (typeof value === "string") {
    const raw = value.trim();
    // Excel threaded comments may store a wall-clock time without an offset;
    // do not reinterpret it through the server's local timezone.
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(raw))
      return raw.slice(0, 16).replace("T", " ");
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`;
}

export function formatMigrationTime(
  value: string | Date,
  timeZone: string = CONFIG.migrationTimeZone,
): string {
  return formatLocalTime(value, timeZone);
}
