import { afterEach, expect, it, vi } from "vitest";
import {
  searchMatchLabel,
  semanticSearchHint,
} from "@core/modules/discovery/search-presentation.js";
import { searchMobile } from "../apps/mobile/src/search-data.js";

vi.mock("../apps/mobile/src/session", () => ({}));

const session = {
  origin: "https://mobile.invalid",
  token: "test",
  name: "Reader",
};
afterEach(() => vi.unstubAllGlobals());

it("uses the same literal query on mobile and keeps a downgraded file response when documents fail", async () => {
  const calls: URL[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path);
    calls.push(url);
    if (url.pathname === "/api/v1/search/documents")
      return Response.json({ message: "unavailable" }, { status: 503 });
    if (url.pathname === "/api/v1/files/search")
      return Response.json({
        items: [{ id: "file", name: "profile.pdf" }],
        mode: "keyword",
        notice: "semantic_fallback",
      });
    throw new Error("Unknown search endpoint");
  });
  const data = await searchMobile(
    session,
    "profile",
    "ai",
    new AbortController().signal,
  );
  expect(
    calls.map((url) => [
      url.searchParams.get("q"),
      url.searchParams.get("mode"),
    ]),
  ).toEqual([
    ["profile", "ai"],
    ["profile", "ai"],
  ]);
  expect(data.documents.error).toMatchObject({ status: 503 });
  expect(data.files.items).toMatchObject([{ name: "profile.pdf" }]);
  expect(searchMatchLabel(data.files, true, "files")).toBe(
    "search.fileFallback",
  );
});

it("keeps document hits and distinguishes failed file reads from no matches", async () => {
  vi.stubGlobal("fetch", async (path: string) =>
    path.includes("/search/documents?")
      ? Response.json({
          items: [{ id: "doc", title: "Excellent feedback" }],
          mode: "ai",
        })
      : Response.json({ message: "forbidden" }, { status: 403 }),
  );
  const data = await searchMobile(
    session,
    "excellent",
    "ai",
    new AbortController().signal,
  );
  expect(data.files.error).toMatchObject({ status: 403 });
  expect(data.documents.items).toMatchObject([{ id: "doc" }]);
  expect(searchMatchLabel(data.documents, true, "documents")).toBe(
    "search.sortSemantic",
  );
  expect(searchMatchLabel(data.files, true, "files")).toBeNull();
});

it("does not claim a semantic rank for older file pages, failed readiness or empty results", async () => {
  expect(
    await semanticSearchHint(async () => {
      throw { status: 404 };
    }),
  ).toBeNull();
  expect(
    await semanticSearchHint(async () => {
      throw { status: 403 };
    }),
  ).toBe("search.aiDown");
  expect(searchMatchLabel({ items: [{}] }, true, "files")).toBeNull();
  expect(
    searchMatchLabel({ items: [], mode: "ai" }, true, "documents"),
  ).toBeNull();
  expect(searchMatchLabel({ items: [], mode: "keyword" }, true, "files")).toBe(
    "search.fileFallback",
  );
});
