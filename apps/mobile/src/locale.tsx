import {
  createTranslator,
  defaultLocale,
  isLocale,
  matchLocale,
  type Locale,
  type MessageKey,
  type MessageValues,
} from "@doca/i18n";
import * as SecureStore from "expo-secure-store";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, readSiteLocale } from "./api";
import { useAuth } from "./auth";
import { setAPIErrorLocale } from "./system-errors";

const storageKey = "doca.locale";
const preferencePath = `/me/page-state?key=${encodeURIComponent("ui.locale")}`;

type I18nValue = {
  locale: Locale;
  t: (key: MessageKey, values?: MessageValues) => string;
  setLocale: (locale: Locale) => Promise<void>;
};

const I18nContext = createContext<I18nValue | null>(null);

export function LocaleProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const [cachedLocale, setCachedLocale] = useState<Locale>(defaultLocale);
  const [resolved, setResolved] = useState<{ origin: string; token: string; locale: Locale } | null>(null);
  const localeRequest = useRef<AbortController | null>(null);
  const locale = resolved && session?.origin === resolved.origin && session.token === resolved.token
    ? resolved.locale
    : cachedLocale;
  useLayoutEffect(() => {
    setAPIErrorLocale(locale);
  }, [locale]);
  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(storageKey)
      .then((value) => {
        if (!active) return;
        const next = matchLocale(value);
        if (next) setCachedLocale(next);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!session) return;
    const { origin, token } = session;
    const controller = new AbortController();
    const { signal } = controller;
    localeRequest.current = controller;
    void api<{ item: { value?: unknown } | null }>(
      preferencePath, { session, signal },
    )
      .then(async (result) => {
        if (signal.aborted) return;
        const preference = matchLocale(result.item?.value);
        const next = preference ?? await readSiteLocale(origin, signal);
        if (signal.aborted) return;
        setResolved({ origin, token, locale: next });
        if (preference) {
          setCachedLocale(preference);
          await SecureStore.setItemAsync(storageKey, preference);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [session?.origin, session?.token]);
  const setLocale = useCallback(async (next: Locale) => {
    if (!isLocale(next)) return;
    localeRequest.current?.abort();
    if (session) setResolved({ origin: session.origin, token: session.token, locale: next });
    setCachedLocale(next);
    await SecureStore.setItemAsync(storageKey, next);
    if (!session) return;
    try {
      const current = await api<{ item: { version?: number } | null }>(
        preferencePath, { session },
      );
      await api("/me/page-state", {
        session,
        method: "PUT",
        body: { key: "ui.locale", value: next, version: current.item?.version ?? 0 },
      });
    } catch {}
  }, [session]);
  const value = useMemo<I18nValue>(
    () => ({ locale, t: createTranslator(locale), setLocale }),
    [locale, setLocale],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n must be used within LocaleProvider");
  return value;
}
