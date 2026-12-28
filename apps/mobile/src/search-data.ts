import { api, type Resource } from "./api";
import type { Session } from "./session";

export type Mode = "keyword" | "ai";
type SearchDocument = Resource & { summary?: string };
type FileLocation = {
  id: string;
  name: string;
  parentType: string;
  parentId: string;
  navigation?: { type?: string; id?: string; name?: string }[];
  sharedRoot?: { id: string; name: string } | null;
};
export type FileHit = {
  id: string;
  name: string;
  mime: string;
  description?: string | null;
  locations: FileLocation[];
};
type SearchPage<T> = {
  items: T[];
  mode?: Mode;
  notice?: string;
  engine?: string;
  error?: Error;
};

export async function searchMobile(
  session: Session | null,
  active: string,
  mode: Mode,
  signal: AbortSignal,
) {
  async function read<T>(path: string): Promise<SearchPage<T>> {
    try {
      return await api<SearchPage<T>>(path, { session, signal });
    } catch (error) {
      if (signal.aborted) throw error;
      return { items: [], error: error instanceof Error ? error : new Error() };
    }
  }

  // Keep either source usable if its sibling fails or downgrades independently.
  const [documents, files] = await Promise.all([
    read<SearchDocument>(
      `/search/documents?${new URLSearchParams({
        q: active,
        mode,
        scope: active ? "all" : "recent",
      })}`,
    ),
    active
      ? read<FileHit>(
          `/files/search?${new URLSearchParams({ q: active, limit: "30", mode })}`,
        )
      : Promise.resolve<SearchPage<FileHit>>({ items: [] }),
  ]);
  return { documents, files };
}
