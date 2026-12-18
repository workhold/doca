import { useCallback, useEffect, useRef, useState } from "react";
import { libraryTreePagePath, type LibraryTreePage } from "@core/shared/library-directory.js";
import { api } from "@web/shared/api.js";

type Parent = string | null;
type Branch = LibraryTreePage & { ready: boolean; loading: boolean; error?: Error; retryMore?: boolean };
const emptyBranch = { items: [], nextCursor: null, ready: false, loading: false };

export function useDirectoryPages(libraryId: string | undefined, enabled: boolean, revision: number) {
  const [branches, setBranches] = useState<ReadonlyMap<Parent, Branch>>(new Map());
  const current = useRef(branches);
  const requests = useRef(new Map<Parent, AbortController>());

  const load = useCallback(async (parent: Parent, more = false) => {
    if (!enabled || !libraryId || requests.current.has(parent)) return;
    const previous = current.current.get(parent) ?? emptyBranch;
    const cursor = more ? previous.nextCursor : null;
    if (more && !cursor) return;
    const controller = new AbortController();
    requests.current.set(parent, controller);
    const save = (branch: Branch) => {
      current.current = new Map(current.current).set(parent, branch);
      setBranches(current.current);
    };
    save({ ...previous, loading: true, error: undefined });
    try {
      const page = await api<LibraryTreePage>(
        libraryTreePagePath(libraryId, parent, cursor ?? undefined), "GET", undefined, controller.signal,
      );
      if (controller.signal.aborted) return;
      const items = cursor
        ? [...new Map([...previous.items, ...page.items].map((item) => [item.id, item])).values()]
        : page.items;
      save({ ...page, items, ready: true, loading: false });
    } catch (error) {
      if (!controller.signal.aborted) {
        const failure = error as Error & { status?: number };
        const state = [401, 403, 404].includes(failure.status ?? 0) ? emptyBranch : previous;
        save({ ...state, loading: false, error: failure, retryMore: !!cursor && state === previous && failure.status !== 400 });
      }
    } finally {
      if (requests.current.get(parent) === controller) requests.current.delete(parent);
    }
  }, [libraryId, enabled]);

  useEffect(() => {
    if (!enabled) return;
    current.current = new Map();
    setBranches(current.current);
    void load(null);
    return () => {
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

  return { branches, load, refreshBranches };
}
