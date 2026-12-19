import { useCallback, useEffect, useRef, useState } from "react";
import { libraryTreePagePath, type LibraryTreeNode, type LibraryTreePage } from "@core/shared/library-directory.js";
import { api } from "@web/shared/api.js";

type Parent = string | null;
type Branch = LibraryTreePage & {
  pages: number;
  ready: boolean;
  loading: boolean;
  error?: Error;
  accessDenied?: boolean;
  retryMore?: boolean;
};
const emptyBranch: Branch = { items: [], nextCursor: null, pages: 0, ready: false, loading: false };

export function useDirectoryPages(libraryId: string | undefined, enabled: boolean, revision: number) {
  const [branches, setBranches] = useState<ReadonlyMap<Parent, Branch>>(new Map());
  const current = useRef(branches);
  const active = useRef(false);
  const requests = useRef(new Map<Parent, AbortController>());

  const load = useCallback(async (parent: Parent, more = false) => {
    if (!active.current || !enabled || !libraryId || requests.current.has(parent)) return;
    const previous = current.current.get(parent) ?? emptyBranch;
    let cursor = more ? previous.nextCursor : null;
    if (more && !cursor) return;
    const controller = new AbortController();
    requests.current.set(parent, controller);
    const save = (branch: Branch) => {
      current.current = new Map(current.current).set(parent, branch);
      setBranches(current.current);
    };
    save({ ...previous, loading: true, error: undefined });
    try {
      const items = new Map<string, LibraryTreeNode>();
      if (more) {
        for (const item of previous.items) items.set(item.id, item);
      }
      // Start again from the first page when invalidated, since later cursors may have changed.
      const maxPages = more ? 1 : Math.max(previous.pages, 1);
      let pagesRead = 0;
      do {
        const page = await api<LibraryTreePage>(
          libraryTreePagePath(libraryId, parent, cursor ?? undefined), "GET", undefined, controller.signal,
        );
        if (controller.signal.aborted) return;
        for (const item of page.items) items.set(item.id, item);
        cursor = page.nextCursor;
        pagesRead++;
      } while (cursor && pagesRead < maxPages);
      save({
        items: [...items.values()],
        nextCursor: cursor,
        pages: (more ? previous.pages : 0) + pagesRead,
        ready: true,
        loading: false,
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      const failure = error as Error & { status?: number };
      const accessDenied = failure.status === 401 || failure.status === 403 || failure.status === 404;
      if (accessDenied && parent === null) {
        for (const [id, request] of requests.current) {
          if (id !== null) request.abort();
        }
        requests.current.clear();
        current.current = new Map();
      }
      save({
        ...(accessDenied ? emptyBranch : previous),
        loading: false,
        error: failure,
        accessDenied: accessDenied || previous.accessDenied,
        retryMore: more && !accessDenied && failure.status !== 400,
      });
    } finally {
      if (requests.current.get(parent) === controller) requests.current.delete(parent);
    }
  }, [libraryId, enabled]);

  useEffect(() => {
    if (!enabled) return;
    active.current = true;
    for (const parent of new Set([null, ...current.current.keys()])) void load(parent);
    return () => {
      active.current = false;
      for (const controller of requests.current.values()) controller.abort();
      requests.current.clear();
    };
  }, [enabled, revision, load]);

  async function refreshBranches(parents: Parent[]) {
    const unique = [...new Set(parents)];
    for (const parent of unique) {
      requests.current.get(parent)?.abort();
      requests.current.delete(parent);
    }
    await Promise.all(unique.map((parent) => load(parent)));
  }

  return { branches, load, refreshBranches, rootAccessDenied: !!branches.get(null)?.accessDenied };
}
