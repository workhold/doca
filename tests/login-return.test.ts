import { afterEach, expect, it, vi } from "vitest";
import {
  isDocumentLocation,
  loginReturnLocation,
  rememberLoginDocument,
  takeLoginDocument,
} from "../apps/web/src/features/auth/login-return.js";
import { compactWorkspaceQuery } from "../apps/web/src/app/compact-workspace-route.js";

const documentId = "d470fbbe-6064-489f-a798-d8df8bfce20c";

afterEach(() => vi.unstubAllGlobals());

it("keeps the exact desktop or mobile document link, including its comment target", () => {
  const values = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  for (const prefix of ["#/r/", "#/m/r/"]) {
    const target =
      prefix + documentId + "?comment=thread-1";
    rememberLoginDocument(target);
    expect(takeLoginDocument()).toBe(target);
    expect(takeLoginDocument()).toBeNull();
  }
});

it("rejects external destinations and login callbacks", () => {
  for (const target of [
    "https://example.com",
    "//example.com",
    "javascript:alert(1)",
    "#/auth/complete",
    "#/home",
    "#/r/invalid",
    "#/documents",
    `#/r/${documentId}/history`,
  ])
    expect(isDocumentLocation(target)).toBe(false);
});

it("remembers a compact list route and a marked document link like a document", () => {
  const values = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  for (const target of [
    `#/documents?${compactWorkspaceQuery}`,
    `#/libraries?${compactWorkspaceQuery}`,
    `#/r/${documentId}?${compactWorkspaceQuery}`,
    // The layout alone names the display.
    "#/documents?layout=compact",
    "#/libraries?layout=compact",
  ]) {
    expect(isDocumentLocation(target)).toBe(true);
    rememberLoginDocument(target);
    expect(takeLoginDocument()).toBe(target);
  }
});

it("returns a compact tab that lost its session on a marker-less list route to the marker-bearing list", () => {
  expect(loginReturnLocation("#/documents", true)).toBe(`#/documents?${compactWorkspaceQuery}`);
  expect(loginReturnLocation("#/libraries", true)).toBe(`#/libraries?${compactWorkspaceQuery}`);
  expect(loginReturnLocation("#/documents?tab=recent", true)).toBe(
    `#/documents?tab=recent&${compactWorkspaceQuery}`,
  );
  expect(loginReturnLocation("#/home", true)).toBeNull();
  expect(loginReturnLocation("#/documents?layout=full", true)).toBeNull();
  // A compact-marked list route is already a document location and returns to itself.
  expect(loginReturnLocation("#/documents?layout=compact", true)).toBe("#/documents?layout=compact");
});

it("keeps the ordinary return for tabs that are not compact", () => {
  expect(loginReturnLocation("#/documents", false)).toBeNull();
  expect(loginReturnLocation("#/libraries", false)).toBeNull();
  expect(loginReturnLocation("#/home", false)).toBeNull();
});

it("prefers the current hash when it already is a document location", () => {
  for (const target of [
    `#/r/${documentId}?comment=thread-1`,
    `#/documents?${compactWorkspaceQuery}`,
  ])
    expect(loginReturnLocation(target, true)).toBe(target);
});

it("round-trips the compact list return through remember and take", () => {
  const values = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  rememberLoginDocument(loginReturnLocation("#/libraries", true)!);
  expect(takeLoginDocument()).toBe(`#/libraries?${compactWorkspaceQuery}`);
  expect(takeLoginDocument()).toBeNull();
});

it("does not prevent local sign-in when session storage is unavailable", () => {
  vi.stubGlobal("sessionStorage", {
    getItem() {
      throw new Error("disabled");
    },
    setItem() {
      throw new Error("disabled");
    },
  });
  expect(() =>
    rememberLoginDocument(`#/r/${documentId}`),
  ).not.toThrow();
  expect(takeLoginDocument()).toBeNull();
});
