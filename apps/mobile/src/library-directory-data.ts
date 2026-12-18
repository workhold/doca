import { useQueries, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import {
  libraryDirectoryCapability,
  libraryTreePagePath,
  type LibraryTreePage,
} from "../../../packages/core/src/shared/library-directory";
import { api, ApiError, isAccessDenied } from "./api";
import type { Session } from "./session";

type Parent = string | null;
const combineBranches = (results: UseQueryResult<LibraryTreePage>[]) => results;

export function useLibraryDirectory(libraryId: string, session: Session | null, expanded: ReadonlySet<string>) {
  const client = useQueryClient();
  const capability = useQuery({
    queryKey: ["library-tree-capability", session?.origin],
    enabled: !!session,
    staleTime: 0,
    queryFn: ({ signal }) => api<{ capabilities?: Record<string, boolean> }>("/bootstrap", { session, signal }),
  });
  const paged = capability.data?.capabilities?.[libraryDirectoryCapability] === true;
  const prefix = ["library-tree", session?.origin, libraryId];
  const continuation = ["library-tree-continuation", session?.origin, libraryId];
  const branchKey = (parent: Parent) => [...prefix, paged, parent] as const;
  const parents = useMemo<Parent[]>(() => paged ? [null, ...expanded] : [null], [paged, expanded]);
  const branches = useQueries({
    combine: combineBranches,
    queries: parents.map((parent) => ({
      queryKey: branchKey(parent),
      enabled: !!session && !!libraryId && capability.isFetchedAfterMount && capability.isSuccess,
      queryFn: ({ signal }: { signal: AbortSignal }) => api<LibraryTreePage>(
        paged ? libraryTreePagePath(libraryId, parent)
          : `/resources?${new URLSearchParams({ scope: "all", libraryId, tree: "true" })}`,
        { session, signal },
      ),
    })),
  });
  const pending = useRef(new Set<Parent>());
  const [loadingMore, setLoadingMore] = useState<ReadonlySet<Parent>>(new Set());
  const [errors, setErrors] = useState(new Map<Parent, { cursor: string; error: Error }>());
  async function loadMore(parent: Parent) {
    const key = branchKey(parent);
    const before = client.getQueryState<LibraryTreePage>(key);
    const cursor = before?.data?.nextCursor;
    if (!session || !paged || !cursor || before.fetchStatus !== "idle" || pending.current.has(parent)) return;
    pending.current.add(parent);
    setLoadingMore(new Set(pending.current));
    setErrors((old) => {
      const next = new Map(old);
      next.delete(parent);
      return next;
    });
    const samePage = () => {
      const state = client.getQueryState<LibraryTreePage>(key);
      return !!state && state.data === before.data && state.dataUpdatedAt === before.dataUpdatedAt &&
        state.fetchStatus === "idle" && !state.isInvalidated;
    };
    try {
      const page = await client.fetchQuery({
        queryKey: [...continuation, parent, cursor],
        queryFn: ({ signal }) => api<LibraryTreePage>(
          libraryTreePagePath(libraryId, parent, cursor), { session, signal },
        ),
        gcTime: 0,
      });
      if (samePage()) {
        const items = new Map(before.data!.items.map((item) => [item.id, item]));
        for (const item of page.items) items.set(item.id, item);
        client.setQueryData<LibraryTreePage>(key, { items: [...items.values()], nextCursor: page.nextCursor });
      }
    } catch (error) {
      if (samePage()) {
        const failure = error as Error;
        if (isAccessDenied(failure)) {
          await client.invalidateQueries({ queryKey: prefix });
        } else if (failure instanceof ApiError && failure.status === 400) {
          await client.invalidateQueries({ queryKey: key, exact: true });
        } else {
          setErrors((old) => new Map(old).set(parent, { cursor, error: failure }));
        }
      }
    } finally {
      pending.current.delete(parent);
      setLoadingMore(new Set(pending.current));
    }
  }

  const branchStates = useMemo(() => new Map(parents.map((parent, index) => {
    const query = branches[index]!;
    const failure = errors.get(parent);
    return [parent, {
      query,
      items: isAccessDenied(query.error) ? [] : query.data?.items ?? [],
      continuationError: failure?.cursor === query.data?.nextCursor ? failure?.error : undefined,
      loadingMore: loadingMore.has(parent),
    }] as const;
  })), [parents, branches, errors, loadingMore]);
  return {
    paged,
    branchStates,
    capability,
    loadMore,
    async refresh() {
      await client.cancelQueries({ queryKey: continuation });
      await capability.refetch();
      await client.invalidateQueries({ queryKey: prefix });
    },
  };
}
