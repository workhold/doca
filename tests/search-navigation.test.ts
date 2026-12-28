// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GlobalSearch } from "@web/features/search/search.js";

const { api, apiResponse } = vi.hoisted(() => ({ api: vi.fn(), apiResponse: vi.fn() }));
vi.mock("@web/shared/api.js", () => ({
  api, apiResponse,
  assetUrl: (id: string) => `/assets/${id}`,
  fileUrl: (id: string) => `/files/${id}`,
}));
vi.mock("@web/shared/i18n.js", () => {
  const t = (key: string) => key;
  return { useI18n: () => ({ t, locale: "zh" }) };
});
vi.mock("antd", () => ({ Select: () => null }));
vi.mock("@web/shared/components/user-badge.js", () => ({ UserBadge: () => null }));
vi.mock("@web/features/files/files.js", () => ({ FileGlyph: () => null }));
vi.mock("@web/features/documents/dialogs.js", () => ({
  Dialog: ({ children }: { children: React.ReactNode }) =>
    createElement("div", { role: "dialog" }, children),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const documentId = "11111111-1111-1111-1111-111111111111";
const documentLocation = {
  id: "file-1", name: "image.png", parentType: "document", parentId: documentId,
  navigation: [{ type: "document", id: documentId, name: "📚 项目跟进" }],
};
let locations: Array<{
  id: string; name: string; parentType: string; parentId: string;
  navigation: Array<{ type: string; id: string; name: string }>;
  sharedRoot?: { id: string; name: string };
}>;
let contentResults: unknown[];
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.useFakeTimers();
  locations = [documentLocation];
  contentResults = [];
  window.history.replaceState(null, "", `#/r/${documentId}`);
  api.mockImplementation(async (path: string) => {
    if (path === "/rag/query/status") return { enabled: false };
    if (path === "/discovery/policy") return { publicModes: {} };
    if (path.startsWith("/resources?")) return { items: [] };
    if (path.startsWith("/content/sources?")) return { items: [{ id: "test:source", title: { zh: "测试", en: "Test" }, purposes: ["search"], capabilities: { search: true } }] };
    if (path === "/content/search") return { items: contentResults };
    if (path === "/content/resolve") return { path: "/r/content-target", fingerprint: "test" };
    if (path.startsWith("/search/documents?")) return { items: [], total: 0 };
    if (path.startsWith("/files/search?")) return {
      items: [{
        storageObjectId: "object-1", id: "file-1", name: "image.png",
        mime: "image/png", size: 100, updatedAt: "2026-10-19T00:00:00Z",
        description: "早上好", locations,
      }],
    };
    throw new Error(`Unexpected API call: ${path}`);
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function search() {
  const close = vi.fn();
  function Harness() {
    const [open, setOpen] = useState(true);
    return open ? createElement(GlobalSearch, {
      initialQuery: "早上",
      close: () => { close(); setOpen(false); },
    }) : null;
  }
  await act(() => root.render(createElement(Harness)));
  await act(() => vi.advanceTimersByTimeAsync(180));
  return close;
}

it.each([".search-file-result", ".search-file-locations button"])(
  "closes search and notifies navigation when %s opens a file in the current document",
  async (selector) => {
    const close = await search();
    const changed = vi.fn();
    window.addEventListener("hashchange", changed);
    try {
      await act(() => host.querySelector<HTMLButtonElement>(selector)!.click());
      expect(window.location.hash).toBe(`#/r/${documentId}`);
      expect(changed).toHaveBeenCalledOnce();
      expect(close).toHaveBeenCalledOnce();
      expect(host.querySelector('[role="dialog"]')).toBeNull();
    } finally {
      window.removeEventListener("hashchange", changed);
    }
  },
);

it.each([false, true])("opens a file in its %s shared folder with its exact path and focus", async (shared) => {
  const navigation = [
    { type: shared ? "folder" : "system", id: shared ? "shared-root" : "root", name: "文件 & 图片" },
    { type: "folder", id: "folder-1", name: "早上 #1" },
  ];
  locations = [{
    id: "copy-2", name: "image.png", parentType: "folder", parentId: "folder-1", navigation,
    ...(shared ? { sharedRoot: { id: "shared-root", name: "文件 & 图片" } } : {}),
  }];
  const close = await search();
  await act(() => host.querySelector<HTMLButtonElement>(".search-file-result")!.click());
  const [path, query] = window.location.hash.split("?");
  const params = new URLSearchParams(query);
  expect(path).toBe(shared ? "#/shared-files/shared-root" : "#/files");
  expect(JSON.parse(params.get("path")!)).toEqual(navigation);
  expect(params.get("focus")).toBe("copy-2");
  if (shared) expect(params.get("name")).toBe("文件 & 图片");
  expect(close).toHaveBeenCalledOnce();
});

it("closes search after successfully resolving a content result", async () => {
  contentResults = [{ title: "早上", ref: { sourceId: "test:source", id: "content-1" }, excerpt: "早上好" }];
  const close = await search();
  await act(async () => host.querySelector<HTMLButtonElement>(".search-content-result")!.click());
  expect(window.location.hash).toBe("#/r/content-target");
  expect(close).toHaveBeenCalledOnce();
});

it("keeps search open when a content result cannot be resolved", async () => {
  contentResults = [{ title: "早上", ref: { sourceId: "test:source", id: "content-1" }, excerpt: "早上好" }];
  const close = await search();
  api.mockImplementationOnce(async () => null);
  await act(async () => host.querySelector<HTMLButtonElement>(".search-content-result")!.click());
  expect(window.location.hash).toBe(`#/r/${documentId}`);
  expect(close).not.toHaveBeenCalled();
  expect(host.textContent).toContain("content.unavailable");
});

it("keeps file hits usable while document search is pending and after it fails", async () => {
  const fallback = api.getMockImplementation()!;
  let reject!: (error: Error) => void;
  const pending = new Promise((_resolve, fail) => { reject = fail; });
  api.mockImplementation((path: string) => path.startsWith("/search/documents?") ? pending : fallback(path));
  await search();
  const results = host.querySelector(".search-results")!;
  expect(results.getAttribute("aria-busy")).toBe("true");
  expect(results.querySelector(".search-file-result")).toBeTruthy();
  await act(async () => reject(new TypeError("Failed to fetch")));
  expect(results.getAttribute("aria-busy")).toBe("false");
  expect(results.querySelector(".search-file-result")).toBeTruthy();
  expect(results.querySelector('[role="alert"]')?.textContent).toContain("shell.offline");
  expect(results.textContent).not.toContain("search.empty");
});

it.each(["resolve", "reject"])("ignores a late page after a tab switch with the same query (%s)", async outcome => {
  const fallback = api.getMockImplementation()!;
  let finish!: () => void;
  let pageSignal: AbortSignal | undefined;
  api.mockImplementation((path: string, _method: string, _body: unknown, signal: AbortSignal) => {
    if (!path.startsWith("/search/documents?")) return fallback(path);
    if (!path.includes("&cursor=")) return Promise.resolve({ items: [], total: null, nextCursor: "second" });
    pageSignal = signal;
    // Simulate a transport that finishes even after cancellation.
    return new Promise((resolve, reject) => {
      finish = () => outcome === "resolve"
        ? resolve({ items: [], total: null, notice: "old page" })
        : reject(new Error("old page"));
    });
  });
  await search();
  await act(() => host.querySelector<HTMLButtonElement>(".search-results .load-more")!.click());
  expect(pageSignal?.aborted).toBe(false);
  const tabs = host.querySelectorAll<HTMLButtonElement>(".search-type-tabs button");
  await act(() => tabs[1]!.click());
  expect(pageSignal?.aborted).toBe(true);
  await act(async () => finish());
  expect(host.textContent).not.toContain("old page");
  expect(host.querySelector(".search-results")?.getAttribute("aria-busy")).toBe("true");
  await act(() => vi.advanceTimersByTimeAsync(180));
  expect(host.querySelector(".search-results")?.getAttribute("aria-busy")).toBe("false");
  expect(host.textContent).not.toContain("old page");
});

const citation = {
  sourceKind: "document",
  sourceId: "doc-2",
  index: 1,
  title: "Agenda",
  anchor: {
    heading: "行动 & 发布",
    ordinal: 3,
    content_hash: "a".repeat(64),
    fingerprint: "b".repeat(16),
  },
};
const doc = {
  id: citation.sourceId,
  kind: "document",
  title: citation.title,
  format: "markdown",
  updated_at: "2026-12-26T00:00:00Z",
  matchedHeading: citation.anchor.heading,
  matchedAnchor: JSON.stringify({
    heading: citation.anchor.heading,
    ordinal: 3,
  }),
};
const runSummary = () =>
  host.querySelector<HTMLButtonElement>(".search-summary button");
function allowSummary() {
  const base = api.getMockImplementation()!;
  api.mockImplementation(async (path: string) => {
    if (path === "/rag/query/status") return { enabled: true };
    if (path === "/rag/query/resolve")
      return { ...citation, text: "行动 & 发布" };
    if (path.startsWith("/search/documents?"))
      return { items: [doc], total: 1 };
    return base(path);
  });
}
const delta = { type: "delta", text: "<b>证据</b> [1]" };
function stream(...events: object[]) {
  const bytes = new TextEncoder().encode(
    events.map((e) => JSON.stringify(e) + "\n").join(""),
  );
  return new Response(
    new ReadableStream({
      start(controller) {
        const split = bytes.indexOf(0xe8) + 1;
        controller.enqueue(bytes.slice(0, split));
        controller.enqueue(bytes.slice(split));
        controller.close();
      },
    }),
  );
}

it("opens the matching section with public find, including a URL-sensitive heading", async () => {
  allowSummary();
  await search();
  const hit = host.querySelector<HTMLButtonElement>(
    ".search-hit .search-result",
  )!;
  expect(hit.textContent).toContain(citation.anchor.heading);
  await act(() => hit.click());
  expect(window.location.hash).toBe(
    "#/r/doc-2?find=%E8%A1%8C%E5%8A%A8+%26+%E5%8F%91%E5%B8%83",
  );
});

it("preserves a body-only file hit and opens the matched copy instead of another readable copy", async () => {
  const base = api.getMockImplementation()!;
  api.mockImplementation(async (path: string) => {
    if (!path.startsWith("/files/search?")) return base(path);
    const {
      items: [file],
    } = await base(path);
    return {
      items: [
        {
          ...file,
          name: "report.pdf",
          mime: "application/pdf",
          description: null,
          matchedAnchor: '{"heading":"Details","ordinal":2}',
          matchedHeading: "Details",
          locations: [
            { ...documentLocation, id: "other" },
            {
              id: "file-1",
              parentType: "folder",
              parentId: "folder-2",
              name: "report.pdf",
              navigation: [],
            },
          ],
        },
      ],
    };
  });
  await search();
  expect(host.textContent).toContain("Details");
  await act(() =>
    host.querySelector<HTMLButtonElement>(".search-file-result")!.click(),
  );
  expect(window.location.hash).toContain("focus=file-1");
});

it("keeps summaries hidden when the site switch or permissions disallow them", async () => {
  await search();
  expect(runSummary()).toBeNull();
  expect(apiResponse).not.toHaveBeenCalled();
});

it("sends only current Doca result IDs on demand and checks a citation before jumping", async () => {
  allowSummary();
  contentResults = [
    { title: "Plugin", ref: { sourceId: "plugin", id: "excluded" } },
  ];
  apiResponse.mockResolvedValueOnce(
    stream({ type: "progress", stage: "generating" }, delta, {
      type: "done",
      citations: [citation],
    }),
  );
  const close = await search();
  expect(apiResponse).not.toHaveBeenCalled();
  expect(runSummary()).toBeTruthy();
  await act(async () => runSummary()!.click());
  expect(apiResponse).toHaveBeenCalledWith(
    "/rag/query",
    "POST",
    {
      query: "早上",
      mode: "keyword",
      documentIds: ["doc-2"],
      fileIds: ["file-1"],
    },
    expect.any(AbortSignal),
  );
  expect(host.querySelector(".search-summary")?.textContent).toContain(
    delta.text,
  );
  expect(host.querySelector(".search-summary b")).toBeNull();
  const reference = host.querySelector<HTMLButtonElement>(
    ".search-summary-sources button",
  )!;
  const { sourceKind, sourceId, anchor } = citation;
  api.mockRejectedValueOnce(
    Object.assign(new Error("changed"), { status: 409 }),
  );
  await act(async () => reference.click());
  expect(close).not.toHaveBeenCalled();
  expect(host.textContent).toContain("rag.error.stale");
  await act(async () => reference.click());
  expect(api).toHaveBeenCalledWith(
    "/rag/query/resolve",
    "POST",
    { sourceKind, sourceId, anchor },
    expect.any(AbortSignal),
  );
  expect(close).toHaveBeenCalledOnce();
  expect(window.location.hash).toContain("#/r/doc-2?find=");
});

it.each(["stop", "switch", "edit", "close"])(
  "aborts a pending summary on %s and ignores late chunks",
  async (action) => {
    allowSummary();
    let finish!: () => void;
    apiResponse.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve(stream(delta, { type: "done", citations: [citation] }));
        }),
    );
    await search();
    expect(runSummary()).toBeTruthy();
    await act(async () => runSummary()!.click());
    const signal = apiResponse.mock.calls[0]![3] as AbortSignal;
    expect(signal.aborted).toBe(false);
    await act(async () => {
      if (action === "switch")
        host
          .querySelectorAll<HTMLButtonElement>(".search-type-tabs button")[1]!
          .click();
      if (action === "edit") {
        const input = host.querySelector<HTMLInputElement>(".search-input input")!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "新查询");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
      if (action === "stop") runSummary()!.click();
      if (action === "close") root.render(null);
    });
    expect(signal.aborted).toBe(true);
    await act(async () => finish());
    expect(host.textContent).not.toContain(delta.text);
  },
);

it.each([
  ["incomplete stream", [delta]],
  [
    "out-of-scope source",
    [
      delta,
      { type: "done", citations: [{ ...citation, sourceId: "excluded" }] },
    ],
  ],
  ["unverified answer", [delta, { type: "error" }]],
])(
  "clears partial text after an %s",
  async (_label, events) => {
    allowSummary();
    apiResponse.mockResolvedValueOnce(stream(...events));
    await search();
    expect(runSummary()).toBeTruthy();
    await act(async () => runSummary()!.click());
    expect(host.querySelector(".search-summary [role=alert]")).toBeTruthy();
    expect(host.textContent).not.toContain(delta.text);
  },
);

it("distinguishes an empty response from disabled or inaccessible source material", async () => {
  allowSummary();
  apiResponse.mockResolvedValueOnce(stream({ type: "done", citations: [] }));
  apiResponse.mockResolvedValueOnce(
    stream({ type: "error", code: "rag_unavailable" }),
  );
  await search();
  await act(async () => runSummary()!.click());
  expect(host.textContent).toContain("search.summaryEmpty");
  expect(host.querySelector(".search-summary [role=alert]")).toBeNull();
  await act(async () => runSummary()!.click());
  expect(host.textContent).not.toContain("search.summaryEmpty");
  expect(host.querySelector(".search-summary [role=alert]")?.textContent).toBe(
    "rag.error.unavailable",
  );
});

it("keeps a real section when the document title starts with the same word", async () => {
  const base = api.getMockImplementation()!;
  api.mockImplementation(async (path: string) => {
    if (!path.startsWith("/search/documents?")) return base(path);
    return {
      items: [{ ...doc, title: citation.anchor.heading + " 计划" }],
      total: 1,
    };
  });
  await search();
  expect(host.querySelector(".search-hit-section")?.textContent).toContain(
    citation.anchor.heading,
  );
});

it.each([
  [doc.title, doc.title],
  ["a".repeat(79) + "📌 meeting", "a".repeat(79)],
])("uses the search term when the projection has no separate section heading (%s)", async (title, heading) => {
  const base = api.getMockImplementation()!;
  api.mockImplementation(async (path: string) => {
    if (!path.startsWith("/search/documents?")) return base(path);
    return {
      items: [
        {
          ...doc,
          title,
          matchedHeading: heading,
          matchedAnchor: JSON.stringify({ heading, ordinal: 0 }),
        },
      ],
      total: 1,
    };
  });
  await search();
  await act(() =>
    host
      .querySelector<HTMLButtonElement>(".search-hit .search-result")!
      .click(),
  );
  expect(window.location.hash).toBe("#/r/doc-2?find=%E6%97%A9%E4%B8%8A");
});

it("limits a files-only summary to matched file IDs and resolves the authorized copy", async () => {
  allowSummary();
  const file = { ...citation, sourceKind: "file", sourceId: "file-1", title: "image.png" };
  locations = [
    { ...documentLocation, id: "other" },
    { id: "file-1", name: "image.png", parentType: "folder", parentId: "root", navigation: [] },
  ];
  apiResponse.mockResolvedValueOnce(stream(delta, { type: "done", citations: [file] }));
  const close = await search();
  await act(() => host.querySelectorAll<HTMLButtonElement>(".search-type-tabs button")[2]!.click());
  await act(() => vi.advanceTimersByTimeAsync(180));
  await act(async () => runSummary()!.click());
  expect(apiResponse.mock.calls[0]![2]).toEqual({
    query: "早上",
    mode: "keyword",
    documentIds: [],
    fileIds: ["file-1"],
  });
  api.mockResolvedValueOnce(file);
  await act(async () => host.querySelector<HTMLButtonElement>(".search-summary-sources button")!.click());
  expect(close).toHaveBeenCalledOnce();
  expect(window.location.hash).toContain("focus=file-1");
});
