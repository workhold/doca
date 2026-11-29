// @vitest-environment jsdom
import { act, createElement, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { useDismissibleDetails } from "@web/shared/dismissible-details.js";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function Menu() {
  const ref = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(ref);
  return createElement(
    "details",
    { ref, className: "menu" },
    createElement("summary", null, "More"),
    createElement("div", null, createElement("button", { type: "button" }, "Item")),
  );
}

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const menu = () => host.querySelector("details")!;
const item = () => menu().querySelector("button")!;

beforeEach(async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(() => root.render(createElement(Menu)));
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
});

async function openWithFocusOnItem() {
  await act(() => {
    menu().open = true;
    item().focus();
  });
}

function key(target: Element, value: string) {
  return act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true }));
  });
}

it("closes on a pointer press outside and stays open for one inside", async () => {
  await openWithFocusOnItem();
  await act(() =>
    item().dispatchEvent(new Event("pointerdown", { bubbles: true })),
  );
  expect(menu().open).toBe(true);
  await act(() =>
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })),
  );
  expect(menu().open).toBe(false);
});

it("closes on Escape and returns focus to the summary", async () => {
  await openWithFocusOnItem();
  expect(document.activeElement).toBe(item());
  await key(item(), "Escape");
  expect(menu().open).toBe(false);
  expect(document.activeElement).toBe(menu().querySelector("summary"));
});

it("returns focus even when a document handler registered earlier closes every open menu on Escape", async () => {
  const closeAll = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    for (const open of Array.from(document.querySelectorAll<HTMLDetailsElement>("details.menu[open]")))
      open.open = false;
  };
  // The workspace registers its close-every-menu handler before the menus mount.
  await act(() => root.unmount());
  document.addEventListener("keydown", closeAll);
  root = createRoot(host);
  await act(() => root.render(createElement(Menu)));
  try {
    await openWithFocusOnItem();
    await key(item(), "Escape");
    expect(menu().open).toBe(false);
    expect(document.activeElement).toBe(menu().querySelector("summary"));
  } finally {
    document.removeEventListener("keydown", closeAll);
  }
});

it("leaves focus where it is on Escape while the menu is closed", async () => {
  const elsewhere = document.createElement("button");
  document.body.append(elsewhere);
  try {
    await act(() => elsewhere.focus());
    await key(elsewhere, "Escape");
    expect(document.activeElement).toBe(elsewhere);
    expect(menu().open).toBe(false);
  } finally {
    elsewhere.remove();
  }
});

it("closes on hash navigation", async () => {
  await openWithFocusOnItem();
  await act(() => window.dispatchEvent(new HashChangeEvent("hashchange")));
  expect(menu().open).toBe(false);
});
