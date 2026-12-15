import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
// @ts-expect-error jsdom is a runtime-only fixture dependency in this workspace.
import { JSDOM } from "jsdom";

const origin = "https://team.example.com";
const documentHash = "#/r/03de5763-cbc4-4027-968e-727cbd18cdd8?comment=first%20note";
const inviteHash = `#/s/${"a".repeat(43)}`;
const tabTitle = "Long workspace page title that does not fit in the visible tab";
const shell = readFileSync(new URL("../apps/desktop/src-tauri/src/tab-shell.html", import.meta.url), "utf8")
  .replace("__DOCA_DESKTOP_ORIGIN__", JSON.stringify(origin))
  .replace("__DOCA_DESKTOP_MESSAGES__", readFileSync(new URL("../packages/i18n/src/catalogs/desktop.json", import.meta.url), "utf8"));

let windowToClose: Window | undefined;
afterEach(() => {
  windowToClose?.close();
  vi.useRealTimers();
});

async function workspace(replyToAction?: (action: { type: string }) => Response | Promise<Response> | undefined) {
  const { window } = new JSDOM(shell, {
    url: "http://127.0.0.1:43111/_doca/window/fixture",
    runScripts: "outside-only",
  }) as { window: Window & typeof globalThis };
  windowToClose = window;
  const state = { id: "fixture", activeTab: "home", tabs: [{ id: "home", title: tabTitle, hash: "#/home" }] };
  const actions: unknown[] = [];
  const panelRequests: unknown[] = [];
  const sockets: SessionSocket[] = [];
  class SessionSocket {
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    onclose?: () => void;

    constructor(readonly url: URL) {
      sockets.push(this);
    }
  }
  const clipboard = { writeText: vi.fn(async (_value: string) => {}) };
  Object.defineProperty(window.navigator, "clipboard", { value: clipboard });
  Object.assign(window, {
    WebSocket: SessionSocket,
    fetch: async (path: string, options?: RequestInit) => {
      if (path === "/_doca/manager" || path.startsWith("/_doca/maintenance/")) {
        panelRequests.push({ path, method: options?.method, locale: new Headers(options?.headers).get("Accept-Language") });
        return new Response(null, { status: 204 });
      }
      if (path === "/_doca/action") {
        const action = JSON.parse(String(options?.body));
        actions.push(action);
        const reply = replyToAction?.(action);
        if (reply) return reply;
      }
      return Response.json({ window: state });
    },
  });
  const { document } = window;
  window.eval(document.querySelector("script:not([type])")!.textContent!);
  const copy = document.querySelector<HTMLButtonElement>("#copy-link")!;
  await vi.waitFor(() => expect(copy.disabled).toBe(false));
  const dialog = document.querySelector<HTMLDialogElement>("#open-link-dialog")!;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  return { window, document, copy, clipboard, state, actions, panelRequests, sockets, dialog, frame: document.querySelector("iframe")! };
}

test("refreshes window state after an update and after reconnecting", async () => {
  vi.useFakeTimers();
  const { document, sockets, state } = await workspace();
  expect(sockets[0]?.url.pathname).toBe("/_doca/events");

  state.tabs[0]!.title = "Updated page";
  sockets[0]!.onmessage!({ data: "refresh" });
  await vi.waitFor(() => expect(document.querySelector(".tab-title")?.textContent).toBe("Updated page"));

  sockets[0]!.onclose!();
  state.tabs[0]!.title = "Updated while disconnected";
  await vi.advanceTimersByTimeAsync(3000);
  expect(sockets).toHaveLength(2);
  sockets[1]!.onopen!();
  await vi.waitFor(() => expect(document.querySelector(".tab-title")?.textContent).toBe("Updated while disconnected"));
});

test("retries a stalled tab at the same route and preserves other open pages", async () => {
  vi.useFakeTimers();
  const { document, frame: home, state, window, sockets } = await workspace();
  const status = document.querySelector<HTMLElement>("#page-status")!;
  const retry = document.querySelector<HTMLButtonElement>("#retry-page")!;
  const mountRoot = (frame: HTMLIFrameElement) => {
    const child = frame.contentDocument!;
    child.open();
    child.write('<!doctype html><title>Doca</title><div id="root"></div>');
    child.close();
    frame.dispatchEvent(new window.Event("load"));
    return child.getElementById("root")!;
  };
  const homeRoot = mountRoot(home);
  homeRoot.append(homeRoot.ownerDocument.createElement("main"));
  await vi.waitFor(() => expect(status.hidden).toBe(true));

  state.tabs.push({ id: "doc", title: "Doca", hash: documentHash });
  state.activeTab = "doc";
  sockets[0]!.onmessage!({ data: "refresh" });
  await vi.waitFor(() => expect(status.hidden).toBe(false));
  expect(status.textContent).toContain("Loading page");
  const failed = document.querySelector<HTMLIFrameElement>("#page-doc")!;
  mountRoot(failed);
  await vi.advanceTimersByTimeAsync(15000);
  expect(status.textContent).toContain("The page is taking too long to load.");
  expect(retry.hidden).toBe(false);
  expect(state.tabs[1]?.hash).toBe(documentHash);

  state.activeTab = "home";
  document.querySelector<HTMLButtonElement>(".tab-select[data-tab-id='home']")!.click();
  await vi.waitFor(() => expect(status.hidden).toBe(true));
  state.activeTab = "doc";
  document.querySelector<HTMLButtonElement>(".tab-select[data-tab-id='doc']")!.click();
  await vi.waitFor(() => expect(status.hidden).toBe(false));

  retry.click();
  const retried = document.querySelector<HTMLIFrameElement>("#page-doc")!;
  expect(retried).not.toBe(failed);
  expect(retried.src).toBe(window.location.origin + "/" + documentHash);
  expect(home.isConnected).toBe(true);
  expect(home.contentDocument!.getElementById("root")).toBe(homeRoot);
  expect(retry.hidden).toBe(true);
  const recovered = mountRoot(retried);
  await vi.advanceTimersByTimeAsync(15000);
  expect(retry.hidden).toBe(false);
  recovered.append(recovered.ownerDocument.createElement("main"));
  await vi.waitFor(() => expect(status.hidden).toBe(true));
});

test("copies the active frame's public URL while the saved tab still has the previous route", async () => {
  const { copy, clipboard, frame, state, document } = await workspace();
  frame.contentWindow!.location.hash = documentHash;
  copy.click();
  expect(state.tabs[0]?.hash).toBe("#/home");
  expect(clipboard.writeText).toHaveBeenCalledWith(`${origin}/${documentHash}`);
  await vi.waitFor(() => expect(document.querySelector("#link-feedback")?.textContent).toBe("Link copied."));
});

test("shows the full tab title in the desktop tooltip", async () => {
  const { window, document } = await workspace();
  const tab = document.querySelector<HTMLButtonElement>(".tab-select")!;
  const tooltip = document.querySelector<HTMLElement>("#toolbar-tooltip")!;
  expect(tab.getAttribute("aria-label")).toBe(tabTitle);
  tab.dispatchEvent(new window.MouseEvent("pointerover", { bubbles: true }));
  await vi.waitFor(() => expect(tooltip.hidden).toBe(false));
  expect(tooltip.textContent).toBe(tabTitle);
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(tooltip.hidden).toBe(true);
});

test("opens the localized settings menu and dispatches the three native panels", async () => {
  const { document, window, panelRequests } = await workspace();
  const settings = document.querySelector<HTMLButtonElement>("#settings")!;
  const key = (value: string) => document.activeElement!.dispatchEvent(
    new window.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }),
  );
  const items = () => Array.from(document.querySelectorAll<HTMLButtonElement>("#desktop-settings-menu button"));
  expect(settings.previousElementSibling?.id).toBe("new-window");
  expect(settings.getAttribute("aria-label")).toBe("Settings");
  expect(settings.textContent?.trim()).toBe("");
  settings.focus();
  key("ArrowDown");
  expect(items().map((button) => button.textContent)).toEqual(["Switch backend", "Cache settings", "Check for updates"]);
  expect(settings.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(items()[0]);
  key("ArrowUp");
  expect(document.activeElement).toBe(items()[2]);
  key("Home");
  expect(document.activeElement).toBe(items()[0]);
  key("Escape");
  expect(document.activeElement).toBe(settings);
  expect(settings.getAttribute("aria-expanded")).toBe("false");

  for (const index of [0, 1, 2]) {
    settings.click();
    items()[index]!.click();
    expect(items()).toHaveLength(0);
  }
  expect(panelRequests).toEqual(
    ["/_doca/manager", "/_doca/maintenance/cache", "/_doca/maintenance/updates"]
      .map(path => ({ path, method: "POST", locale: "en" })),
  );
  settings.click();
  document.body.click();
  expect(settings.getAttribute("aria-expanded")).toBe("false");
});

test("tab-strip paste leaves link opening to the dialog", async () => {
  const { window, document, actions } = await workspace();
  const tab = document.querySelector<HTMLButtonElement>(".tab-select")!;
  tab.focus();
  const paste = new window.Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(paste, "clipboardData", { value: { getData: () => `${origin}/${inviteHash}` } });
  tab.dispatchEvent(paste);
  expect(paste.defaultPrevented).toBe(false);
  expect(actions).toEqual([]);
  tab.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  const menuLabels = Array.from(document.querySelectorAll(".tab-menu button"), button => button.firstElementChild?.textContent);
  expect(menuLabels).toEqual(["Duplicate tab", "Open in new window", "Close tab", "Close tabs to the left", "Close tabs to the right", "Close all tabs"]);
});

test("opens the address dialog link after an active action and keeps failed submissions editable", async () => {
  let resolveSelection!: (response: Response) => void;
  const selection = new Promise<Response>(resolve => { resolveSelection = resolve; });
  let rejectFirstOpen = true;
  const { document, actions, dialog, state } = await workspace(action => {
    if (action.type === "selectTab") return selection;
    if (action.type === "openTab" && rejectFirstOpen) {
      rejectFirstOpen = false;
      return new Response("desktop.error.tabLimit", { status: 409 });
    }
  });
  document.querySelector<HTMLButtonElement>(".tab-select")!.click();
  const openLink = document.querySelector<HTMLButtonElement>("#open-link")!;
  expect(openLink.getAttribute("aria-label")).toBe("Open link");
  expect(openLink.textContent?.trim()).toBe("");
  openLink.click();
  const form = dialog.querySelector("form")!;
  const address = form.querySelector("input")!;
  const message = form.querySelector("[role='alert']")!;
  expect(dialog.open).toBe(true);

  for (const invalidAddress of [
    `https://team.example.com.other.example/${documentHash}`,
    `https://member@team.example.com/${documentHash}`,
    `${origin}/api/v1/${documentHash}`,
    `${origin}/#/desktop-connect?state=example`,
    `${origin}/#//example.com`,
  ]) {
    address.value = invalidAddress;
    form.requestSubmit();
    expect(address.getAttribute("aria-invalid")).toBe("true");
    expect(message.textContent).toBe("Paste a Doca page link for the current service.");
  }

  address.value = `${origin}/${inviteHash}`;
  form.requestSubmit();
  form.requestSubmit();
  expect(actions).toEqual([{ type: "selectTab", windowId: "fixture", tabId: "home" }]);
  resolveSelection(Response.json({ window: state }));
  await vi.waitFor(() => expect(message.textContent).toBe("The workspace has reached its tab limit."));
  expect(dialog.open).toBe(true);
  expect(address.value).toBe(`${origin}/${inviteHash}`);
  expect(address.readOnly).toBe(false);
  expect(actions).toHaveLength(2);

  form.requestSubmit();
  await vi.waitFor(() => expect(dialog.open).toBe(false));
  expect(actions).toHaveLength(3);
  expect(actions.at(-1)).toEqual({ type: "openTab", windowId: "fixture", hash: inviteHash });
});
