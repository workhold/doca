import messages from "./ai-hub.json";
import entry from "./ai-hub-entry.json";
import type { Locale } from "../locales.js";

function catalog(
  locale: Locale,
): Record<keyof typeof messages.en | keyof typeof entry.en, string> {
  return { ...messages[locale], ...entry[locale] };
}

export const aiHubCatalogs = {
  en: catalog("en"),
  zh: catalog("zh"),
  "zh-Hant": catalog("zh-Hant"),
  ja: catalog("ja"),
  ko: catalog("ko"),
  fr: catalog("fr"),
  es: catalog("es"),
  ru: catalog("ru"),
} satisfies Record<Locale, ReturnType<typeof catalog>>;
