export const libraryDirectoryCapability = "libraryTreePaging";

export interface LibraryTreeNode {
  id: string;
  kind: "document" | "library";
  title: string;
  format: "rich_text" | "spreadsheet" | "presentation" | "markdown" | "canvas";
  library_id: string | null;
  parent_id: string | null;
  tree_order?: number | null;
  created_at: string;
  updated_at: string;
  role: string;
  access_mode: "inherit" | "custom";
  access_state?: "private" | "collaborative" | "public";
  can_remove?: boolean;
  version: number;
  hasChildren?: boolean;
}

export interface LibraryTreePage {
  items: LibraryTreeNode[];
  nextCursor: string | null;
  truncated?: boolean;
}

export function libraryTreePagePath(libraryId: string, parentId: string | null, cursor?: string) {
  const query = new URLSearchParams();
  if (parentId) query.set("parentId", parentId);
  if (cursor) query.set("cursor", cursor);
  const suffix = query.toString();
  return `/resources/${encodeURIComponent(libraryId)}/tree${suffix ? "?" + suffix : ""}`;
}

export function compareLibraryNodes(a: LibraryTreeNode, b: LibraryTreeNode) {
  return (a.tree_order ?? 0) - (b.tree_order ?? 0) ||
    a.created_at.localeCompare(b.created_at) ||
    a.id.localeCompare(b.id);
}
