import { useMemo, useSyncExternalStore } from "react";

type PhoneBeta = "editor" | "ai";
const event = "doca:phone-betas";

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(event, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(event, refresh);
  };
}

function key(userId: string, name: PhoneBeta) {
  return `doca.phone.${name}.${userId}`;
}

function usePhoneBeta(userId: string | undefined, name: PhoneBeta) {
  return useSyncExternalStore(subscribe, () => {
    if (!userId) return false;
    // The embedded route receives its own device preferences from the App.
    if (location.hash.startsWith("#/m/r/"))
      return document.documentElement.getAttribute(`data-phone-${name}`) === "1";
    try {
      return localStorage.getItem(key(userId, name)) === "1";
    } catch {
      return false;
    }
  }, () => false);
}

export function usePhoneBetas(userId?: string) {
  const editor = usePhoneBeta(userId, "editor");
  const ai = usePhoneBeta(userId, "ai");
  return useMemo(() => ({ editor, ai }), [editor, ai]);
}

export function setPhoneBeta(userId: string, name: PhoneBeta, value: boolean) {
  if (!userId) return false;
  try {
    if (value) localStorage.setItem(key(userId, name), "1");
    else localStorage.removeItem(key(userId, name));
    window.dispatchEvent(new Event(event));
    return true;
  } catch {
    return false;
  }
}
