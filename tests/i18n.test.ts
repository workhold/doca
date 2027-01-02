import { expect, it } from "vitest";
import {
  catalogs,
  createTranslator,
  encodeSystemError,
  en,
  htmlLang,
  interpolate,
  locales,
  lookupTemplate,
  matchLocale,
  navigationTitle,
  systemErrorMessage,
  translate,
  type MessageKey,
} from "@doca/i18n";
import { normalizePageStateValue } from "@core/modules/page-state.js";
import { builtinNavigation } from "../packages/web-plugin-registry/src/index.js";

it.each(locales)("keeps the %s catalog aligned with the English keys and placeholders", (locale) => {
  const catalog = catalogs[locale];
  const keys = Object.keys(en).sort() as Array<keyof typeof en>;
  expect(Object.keys(catalog).sort()).toEqual(keys);
  const tokens = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();
  for (const key of keys) {
    expect(catalog[key].trim(), key).not.toBe("");
    expect(tokens(catalog[key]), key).toEqual(tokens(en[key]));
  }
});

it.each(locales)("directs missing image models to the AI Hub slot in %s", (locale) => {
  const t = createTranslator(locale);
  const message = systemErrorMessage(encodeSystemError({ code: "image_model_missing" }), t);
  expect(message).toContain(t("aiHub.title"));
  expect(message).toContain(t("aiHub.slot.image_generation"));
});

it("translates with English keys, placeholders, and an English fallback", () => {
  expect(translate("zh", "nav.documents")).toBe("在线文档");
  expect(translate("en", "account.expires", { date: "Jan 1" })).toBe("Expires Jan 1");
  expect(interpolate("Hello {name}", {})).toBe("Hello {name}");
  expect(lookupTemplate({ "files.count.one": "{count} file" }, {}, "files.count", { count: 1 })).toBe(
    "{count} file",
  );
  expect(lookupTemplate({}, { "files.count.other": "{count} files" }, "files.count", { count: 2 })).toBe(
    "{count} files",
  );
  expect(translate("zh", "common.failed")).toBe("操作失败");
});

it("accepts only supported interface locales", () => {
  for (const locale of locales) {
    expect(normalizePageStateValue("ui.locale", locale)).toBe(locale);
    expect(matchLocale(htmlLang(locale))).toBe(locale);
  }
  for (const value of ["ar", "zh-TW", "fr-FR", "constructor", null, {}]) {
    expect(() => normalizePageStateValue("ui.locale", value)).toThrow(/invalid_locale/);
  }
});

it("recognizes regional interface tags without changing canonical write values", () => {
  expect(["zh-TW", "zh-HK", "zh_mo", "zh-Hant-HK"].map(matchLocale))
    .toEqual(["zh-Hant", "zh-Hant", "zh-Hant", "zh-Hant"]);
  expect(["zh-CN", "zh-Hans-TW", "en-GB", "ja-JP", "fr-CA", "ko-KR", "es-MX", "ru-RU"].map(matchLocale))
    .toEqual(["zh", "zh", "en", "ja", "fr", "ko", "es", "ru"]);
  expect(matchLocale("ar-SA")).toBeNull();
});

it.each([
  ["zh-Hant", "搜尋"],
  ["ja", "検索"],
  ["fr", "Rechercher"],
  ["ko", "검색"],
  ["es", "Buscar"],
  ["ru", "Поиск"],
] as const)("translates a common control in %s", (locale, label) => {
  expect(translate(locale, "common.search")).toBe(label);
});

it.each(locales)("localizes the built-in admin navigation in %s", (locale) => {
  const keys: Record<string, MessageKey> = {
    "doca.admin.overview": "admin.overview",
    "doca.admin.login": "admin.login",
    "doca.admin.users": "admin.users",
    "doca.admin.registration": "admin.registration",
    "doca.admin.access": "admin.access",
    "doca.admin.templates": "templates.manage",
    "doca.admin.ai": "admin.ai",
    "doca.admin.mcp": "mcp.adminTitle",
    "doca.admin.file-recognition": "admin.recognition",
    "doca.admin.platform": "admin.platform",
    "doca.admin.uploads": "admin.uploads",
    "doca.admin.plugins": "plugins.title",
    "doca.admin.navigation": "navigation.title",
    "doca.admin.hooks": "admin.hooks",
  };
  const entries = builtinNavigation.filter((entry) => entry.defaults.includes("web.admin"));
  expect(entries.map((entry) => entry.id).sort()).toEqual(Object.keys(keys).sort());
  for (const entry of entries) {
    const expected = locale === "zh" || locale === "en"
      ? entry.title[locale]
      : translate(locale, keys[entry.id]!);
    expect(navigationTitle(locale, entry), entry.id).toBe(expected);
  }
});

it("respects explicit titles and bilingual plugin contributions in admin navigation", () => {
  const title = { zh: "管理目录", en: "Administration directory" };
  const users = builtinNavigation.find((entry) => entry.id === "doca.admin.users")!;
  expect(navigationTitle("ko", users, title)).toBe(title.en);
  expect(navigationTitle("zh", users, title)).toBe(title.zh);
  expect(navigationTitle("ko", { id: "example.admin", title })).toBe(title.en);
});
