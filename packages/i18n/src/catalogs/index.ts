import { aiHubCatalogs } from "./ai-hub.js";
import { en, type MessageKey } from "./en";
import { zh } from "./zh";
import { desktopCatalogs } from "./desktop";
import es from "./es.json";
import fr from "./fr.json";
import ja from "./ja.json";
import ko from "./ko.json";
import ru from "./ru.json";
import zhHant from "./zh-Hant.json";
import { localeMessages, type Locale } from "../locales";

export const catalogs = {
  en,
  zh,
  "zh-Hant": {
    ...zhHant,
    ...aiHubCatalogs["zh-Hant"],
    ...desktopCatalogs["zh-Hant"],
    ...localeMessages,
  },
  ja: { ...ja, ...aiHubCatalogs.ja, ...desktopCatalogs.ja, ...localeMessages },
  fr: { ...fr, ...aiHubCatalogs.fr, ...desktopCatalogs.fr, ...localeMessages },
  ko: { ...ko, ...aiHubCatalogs.ko, ...desktopCatalogs.ko, ...localeMessages },
  es: { ...es, ...aiHubCatalogs.es, ...desktopCatalogs.es, ...localeMessages },
  ru: { ...ru, ...aiHubCatalogs.ru, ...desktopCatalogs.ru, ...localeMessages },
} satisfies Record<Locale, Readonly<Record<MessageKey, string>>>;
