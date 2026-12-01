import { createTranslator, defaultLocale, htmlLang, type Locale } from "@doca/i18n";

export function relativeTime(value: string, locale: Locale = defaultLocale) {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return "";
  const delta = Date.now() - time;
  const minute = 60_000;
  const t = createTranslator(locale);
  if (delta < minute) return t("time.justNow");
  if (delta < 60 * minute) return t("time.minutes", { count: Math.floor(delta / minute) });
  if (delta < 24 * 60 * minute) return t("time.hours", { count: Math.floor(delta / (60 * minute)) });
  return new Date(time).toLocaleDateString(htmlLang(locale), { month: "numeric", day: "numeric" });
}

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
