import skills from "./hub-skills.json";
import messages from "./ai-hub.json";
import dialogs from "./hub-model-dialogs.json";
import v2 from "./hub-v2.json";
import entry from "./ai-hub-entry.json";
import type { Locale } from "../locales.js";

function catalog(
  locale: Locale,
): Record<
  | keyof typeof messages.en
  | keyof typeof entry.en
  | keyof typeof dialogs.en
  | keyof typeof v2.en
  | keyof typeof skills.en,
  string
> {
  return {
    ...messages[locale],
    ...entry[locale],
    ...v2[locale],
    ...dialogs[locale],
    ...skills[locale],
  };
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
