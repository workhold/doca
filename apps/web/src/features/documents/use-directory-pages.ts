import { useCallback, useEffect, useRef, useState } from "react";
import { libraryTreePagePath, type LibraryTreeNode, type LibraryTreePage } from "@core/shared/library-directory.js";
import { api } from "@web/shared/api.js";

type Parent = string | null;
type Branch = LibraryTreePage & {
  pages: number;
  pathItems?: LibraryTreeNode[];
  loading: boolean;
  stale?: boolean;
  error?: Error;
  accessDenied?: boolean;
  retryMore?: boolean;
};
const emptyBranch: Branch = { items: [], nextCursor: null, pages: 0, loading: false };
const maxConcurrentBranches = 4;

export function useDirectoryPages(libraryId: string | undefined, enabled: boolean, revision: number) {
  const [branches, setBranches] = useState<ReadonlyMap<Parent, Branch>>(new Map());
  const current = useRef(branches);
  const active = useRef(false);
  const requests = useRef(new Map<Parent, AbortController>());
  const invalidate = useRef(false);
  const visible = useRef(new Set<Parent>());

  const publish = useCallback((next: Map<Parent, Branch>) => {
    current.current = next;
    setBranches(next);
  }, []);

  // A path is part of the directory, even while switching documents before its pages arrive.
  const seedPath = useCallback((items: LibraryTreeNode[]) => {
    if (!active.current || current.current.get(null)?.accessDenied) return;
    const next = new Map(current.current);
    for (const item of items) {
      const branch = next.get(item.parent_id) ?? emptyBranch;
      if (branch.accessDenied && branch.error) throw branch.error;
      next.set(item.parent_id, {
        ...branch,
        pathItems: [...(branch.pathItems ?? []).filter((row) => row.id !== item.id), item],
      });
    }
    publish(next);
  }, [publish]);

  const load = useCallback(async (parent: Parent, more = false) => {
    if (!active.current || !enabled || !libraryId || requests.current.has(parent)) return;
    const previous = current.current.get(parent) ?? emptyBranch;
    let cursor = more ? previous.nextCursor : null;
    if (more && !cursor) return;
    const controller = new AbortController();
    requests.current.set(parent, controller);
    const save = (branch: Branch) => publish(new Map(current.current).set(parent, branch));
    save({ ...previous, loading: true, stale: !more && previous.pages > 0, error: undefined });
    try {
      const items = new Map<string, LibraryTreeNode>();
      if (more) {
        for (const item of previous.items) items.set(item.id, item);
      }
      // Revalidate the previously displayed range together using fresh cursors.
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
      // Only unmatched path rows can outlive a refreshed page range.
      const pathItems = current.current.get(parent)?.pathItems;
      save({
        items: [...items.values()],
        pathItems: cursor ? pathItems?.filter((item) => !items.has(item.id)) : undefined,
        nextCursor: cursor,
        pages: (more ? previous.pages : 0) + pagesRead,
        loading: false,
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      const failure = error as Error & { status?: number };
      const accessDenied = failure.status === 401 || failure.status === 403 || failure.status === 404;
      if (accessDenied && parent === null) {
        for (const request of requests.current.values()) request.abort();
        requests.current.clear();
        current.current = new Map();
      }
      save({
        ...(accessDenied ? emptyBranch : current.current.get(parent) ?? previous),
        loading: false,
        error: failure,
        accessDenied: accessDenied || previous.accessDenied,
        retryMore: more && !accessDenied && failure.status !== 400,
      });
    } finally {
      if (requests.current.get(parent) === controller) requests.current.delete(parent);
    }
  }, [libraryId, enabled, publish]);

  useEffect(() => {
    if (!enabled) return;
    active.current = true;
    invalidate.current = true;
    return () => {
      active.current = false;
      for (const controller of requests.current.values()) controller.abort();
      requests.current.clear();
    };
  }, [enabled, revision, load]);

  const syncVisible = useCallback((parents: Set<Parent>, waitingForPath: boolean) => {
    if (!active.current) return;
    visible.current = parents;
    const refresh = invalidate.current;
    invalidate.current = false;
    let next: Map<Parent, Branch> | undefined;
    for (const [parent, branch] of current.current) {
      if (refresh) {
        next ??= new Map(current.current);
        if (parents.has(parent)) next.set(parent, { ...branch, stale: true, loading: false, error: undefined });
        else next.delete(parent);
      } else if (!parents.has(parent) && (branch.loading || branch.stale)) {
        requests.current.get(parent)?.abort();
        requests.current.delete(parent);
        next ??= new Map(current.current);
        // A refreshed parent can become a leaf before its old children finish
        // revalidating. Those stale rows must not shadow a move to another branch.
        if (branch.stale) next.delete(parent);
        else next.set(parent, { ...branch, loading: false });
      }
    }
    if (next) publish(next);
    if (waitingForPath) return;
    for (const parent of parents) {
      if (requests.current.size >= maxConcurrentBranches) break;
      const branch = current.current.get(parent);
      if (branch?.loading || branch?.error) continue;
      if (branch?.stale || !branch?.pages) void load(parent);
      else if (branch.nextCursor) void load(parent, true);
    }
  }, [load, publish, revision]);

  async function refreshBranches(parents: Parent[]) {
    const unique = [...new Set(parents)];
    for (const parent of unique) {
      requests.current.get(parent)?.abort();
      requests.current.delete(parent);
    }
    await Promise.all(unique.filter((parent) => visible.current.has(parent)).map((parent) => load(parent)));
  }

  return { branches, load, seedPath, syncVisible, refreshBranches, rootAccessDenied: !!branches.get(null)?.accessDenied };
}
