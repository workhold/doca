// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setPhoneBeta, usePhoneBetas } from "@web/features/settings/phone-betas.js";
import { LocaleProvider } from "@web/shared/i18n.js";
import { PersonalSettings } from "@web/features/account/profile.js";
import { phonePreferences } from "../apps/mobile/src/phone-preferences.js";
import {
  mobileEditorScript,
  phoneKeyboardInset,
  phoneAIButtonScript,
  phoneBetasScript,
} from "../apps/mobile/src/mobile-editor-css.js";

let root: Root | undefined;

beforeEach(() => {
  // Node's global localStorage can shadow the window provided by Vitest.
  vi.stubGlobal("localStorage", jsdom.window.localStorage);
  vi.stubGlobal("Storage", jsdom.window.Storage);
});

it("reserves only the Android keyboard overlap and restores the complete WebView on hide", () => {
  expect(phoneKeyboardInset(891, 578)).toBe(313);
  expect(phoneKeyboardInset(578, 578)).toBe(0);
  expect(phoneKeyboardInset(565, 578)).toBe(0);
  expect(phoneKeyboardInset(891, undefined)).toBe(0);
});

it("offers independent device toggles in personal settings without updating account defaults", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const saved = vi.fn(async () => {});
  const me = {
    user: { id: "alice", display_name: "Alice", admin: false },
    preferences: { theme: "light", density: "compact", default_sort: "visited_at", sort_order: "asc", version: 4, avatar: "" },
  } as const;
  await act(() => root!.render(createElement(LocaleProvider, {
    initialLocale: "en", children: createElement(PersonalSettings, { me, saved }),
  })));
  const switches = host.querySelectorAll<HTMLButtonElement>('[role="switch"]');
  expect(switches).toHaveLength(2);
  await act(() => switches[1]!.click());
  expect(switches[0]!.getAttribute("aria-checked")).toBe("false");
  expect(switches[1]!.getAttribute("aria-checked")).toBe("true");
  expect(saved).not.toHaveBeenCalled();
});

it("keeps native preferences local to the device, origin and account", async () => {
  const store = new Map<string, string>();
  const device = {
    getItemAsync: async (key: string) => store.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => { store.set(key, value); },
    deleteItemAsync: async (key: string) => { store.delete(key); },
  };
  const alice = phonePreferences(device, "https://one.test:8030", "alice");
  expect(await alice.read()).toEqual({ editor: false, ai: false });
  await alice.set("ai", true);
  await alice.set("editor", true);
  expect(await alice.read()).toEqual({ editor: true, ai: true });
  await alice.set("editor", false);
  expect(await phonePreferences(device, "https://one.test:8030", "alice").read()).toEqual({ editor: false, ai: true });
  expect(await phonePreferences(device, "https://one.test:8030", "bob").read()).toEqual({ editor: false, ai: false });
  expect(await phonePreferences(device, "https://two.test:8030", "alice").read()).toEqual({ editor: false, ai: false });
  expect(localStorage.length).toBe(0);
});

function monitor() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let current!: ReturnType<typeof usePhoneBetas>;
  function Viewer({ user }: { user?: string }) {
    current = usePhoneBetas(user);
    return null;
  }
  root = createRoot(document.createElement("div"));
  return (user?: string) => {
    act(() => root!.render(createElement(Viewer, { user })));
    return () => current;
  };
}

it("isolates the four opt-ins per account and updates the current tab", () => {
  const render = monitor();
  const flags = render("alice");
  expect(flags()).toEqual({ editor: false, ai: false });
  act(() => { setPhoneBeta("alice", "ai", true); });
  expect(flags()).toEqual({ editor: false, ai: true });
  act(() => { setPhoneBeta("alice", "editor", true); });
  expect(flags()).toEqual({ editor: true, ai: true });
  act(() => { setPhoneBeta("alice", "ai", false); });
  expect(flags()).toEqual({ editor: true, ai: false });
  expect(render("bob")()).toEqual({ editor: false, ai: false });
  expect(render()()).toEqual({ editor: false, ai: false });
  expect(render("alice")()).toEqual({ editor: true, ai: false });
  localStorage.clear();
  act(() => { window.dispatchEvent(new StorageEvent("storage")); });
  expect(flags()).toEqual({ editor: false, ai: false });
});

it("fails closed on denied browser storage and reports a rejected write", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
  expect(setPhoneBeta("alice", "editor", true)).toBe(false);
  expect(monitor()("alice")()).toEqual({ editor: false, ai: false });
});

it("reads the App settings at page load and on change without using browser preferences", () => {
  setPhoneBeta("alice", "editor", true);
  history.replaceState(null, "", "#/m/r/11223344-1122-1122-1122-334455667788");
  window.eval(phoneBetasScript({ editor: false, ai: true }));
  const render = monitor();
  const flags = render("alice");
  expect(flags()).toEqual({ editor: false, ai: true });
  act(() => { window.eval(phoneBetasScript({ editor: true, ai: true })); });
  expect(flags()).toEqual({ editor: true, ai: true });
  act(() => { window.eval(phoneBetasScript({ editor: false, ai: false })); });
  expect(flags()).toEqual({ editor: false, ai: false });
  history.replaceState(null, "", "#/preferences");
  expect(render("alice")()).toEqual({ editor: true, ai: false });
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.restoreAllMocks();
  jsdom.window.localStorage.clear();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
  document.getElementById("doca-mobile-editor")?.remove();
  document.body.replaceChildren();
  delete document.documentElement.dataset.editorShell;
  delete document.documentElement.dataset.compactEditor;
  delete document.documentElement.dataset.phoneEditor;
  delete document.documentElement.dataset.phoneAi;
});

it("keeps embedded rich text comments visible even when both experiments are off", () => {
  document.body.innerHTML = '<div class="app-shell"><aside class="content-comments"></aside></div>';
  const shell = document.querySelector<HTMLElement>(".app-shell")!;
  const comments = shell.querySelector("aside")!;
  window.eval(mobileEditorScript);
  expect(getComputedStyle(comments).display).toBe("none");
  shell.dataset.phoneRich = "";
  expect(getComputedStyle(comments).display).not.toBe("none");
});

it("routes only opted-in rich text to the in-document assistant", () => {
  let opened = false;
  window.addEventListener("doca:phone-ai", () => { opened = true; }, { once: true });
  for (const format of [undefined, "markdown", "spreadsheet", "canvas", "presentation"]) {
    expect(phoneAIButtonScript(format, true)).toBeUndefined();
  }
  expect(phoneAIButtonScript("rich_text", false)).toBeUndefined();
  window.eval(phoneAIButtonScript("rich_text", true)!);
  expect(opened).toBe(true);
});
