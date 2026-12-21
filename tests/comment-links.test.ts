import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { commentLinks } from "../apps/web/src/features/comments/comment-links.js";
import { updateDesktopContext } from "../apps/web/src/shared/desktop-context.js";

const origin = "https://docs.example";
const id = "ec4d0baf-4a4e-4d44-b51d-19019e8ccf23";
const href = `#/r/${id}`;
const url = `${origin}/${href}`;

beforeEach(() => {
  vi.stubGlobal("location", new URL(origin));
});

afterEach(() => {
  vi.unstubAllGlobals();
  updateDesktopContext(new Headers());
});

it("keeps surrounding text, punctuation, newlines, repeated links and navigation parameters", () => {
  expect(
    commentLinks(
      `请看（${url}）。\n${href}?comment=42&view=read, and /${href}!`,
    ),
  ).toEqual([
    "请看（",
    { id, href },
    "）。\n",
    { id, href: href + "?comment=42&view=read" },
    ", and ",
    { id, href },
    "!",
  ]);
});

it("leaves other workspaces, malformed routes and ordinary URLs untouched", () => {
  for (const text of [
    `https://elsewhere.example/${href}`,
    `https://docs.example.evil/${href}`,
    `https://docs.example@elsewhere.example/${href}`,
    `//other.example/${href}`,
    `javascript:${href}`,
    `${url}/unrecognized`,
    `${origin}/#/r/invalid`,
    "https://www.google.com.hk/",
    "纯文字",
  ])
    expect(commentLinks(text)).toEqual([text]);
});

it("recognizes the connected desktop service and opens the local workspace route", () => {
  updateDesktopContext(
    new Headers({
      "X-Doca-Desktop-Mode": "remote",
      "X-Doca-Desktop-Origin": "https://team.example",
    }),
  );
  expect(commentLinks(`https://team.example/${href}`)).toEqual([{ id, href }]);
});
