import { useQuery, type QueryClient } from "@tanstack/react-query";
import { ranks, type Role } from "../../../packages/core/src/modules/access/roles";
import { api, type Resource } from "./api";
import { useAuth } from "./auth";

export type LibraryResource = Resource & { knowledgeBook: boolean };

export function useLibrary(id = "") {
  const { session } = useAuth();
  return useQuery({
    queryKey: ["library-detail", session?.origin, id],
    enabled: !!session && !!id,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      const detail = await api<{ resource: LibraryResource }>(`/resources/${encodeURIComponent(id)}`, { session, signal });
      return detail.resource;
    },
  });
}

export function canCreateLibraryDocument(resource?: LibraryResource) {
  return resource?.kind === "library" && !resource.knowledgeBook && ranks[resource.role as Role] >= ranks.editor;
}

export function canManageLibrary(resource?: LibraryResource) {
  return resource?.kind === "library" && ranks[resource.role as Role] >= ranks.manager;
}

export async function refreshResources(client: QueryClient, origin: string, libraryId?: string) {
  if (libraryId)
    await client.cancelQueries({ queryKey: ["library-tree-continuation", origin, libraryId] });
  await Promise.all([
    client.invalidateQueries({ queryKey: ["resources", origin] }),
    ...(libraryId ? [
      client.invalidateQueries({ queryKey: ["library-detail", origin, libraryId] }),
      client.invalidateQueries({ queryKey: ["library-tree", origin, libraryId] }),
    ] : []),
  ]);
}
