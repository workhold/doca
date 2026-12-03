import type { MessageKey } from "@doca/i18n";
import { queryOptions } from "@tanstack/react-query";
import { api } from "./api";
import type { Session } from "./session";

export type ParentType = "system" | "folder" | "document";
export type Location = { type: ParentType; id: string; name: string };
export type Folder = {
  id: string;
  parent_id: string | null;
  name: string;
  type: ParentType;
  virtual: boolean;
  locked: boolean;
  version: number;
  updated_at?: string;
};
export type SharedFolder = Folder & {
  role: "owner" | "admin" | "reader";
  owner: { display_name: string } | null;
  public: boolean;
};
export const sharedFolderRole = { owner: "role.owner", admin: "admin.badge", reader: "fileManager.reader" } as const;

export function sharedFolderScope(folder: Pick<SharedFolder, "parent_id" | "public">): MessageKey | undefined {
  if (folder.public) return "policy.authenticated";
  if (folder.public === false && folder.parent_id === "shared") return "permissionsUi.privateHelp";
}

export type FileItem = {
  id: string;
  name: string;
  size: number;
  mime: string;
  locked: boolean;
  version: number;
  updated_at: string;
};
export type FileRow = ({ kind: "folder" } & Folder) | ({ kind: "file" } & FileItem);
type FolderPage = { folders: Folder[]; files: FileItem[] };

const folderTitles: Partial<Record<string, MessageKey>> = {
  root: "nav.files",
  shared: "nav.sharedFiles",
  system: "mobile.files.systemFolders",
  ai: "nav.assistant",
  documents: "nav.documents",
  "documents-personal": "home.mine",
  "documents-shared": "home.tab.shared",
  "documents-libraries": "nav.libraries",
};

export function folderTitle(location: Location, t: (key: MessageKey) => string) {
  const key = location.type === "system" ? folderTitles[location.id] : undefined;
  return key ? t(key) : location.name || t("mobile.screen.folder");
}

export function writableRoot(type: ParentType, id: string) {
  return type === "system" && (id === "root" || id === "shared");
}

export function folderPageOptions(session: Session | null, type?: ParentType, id?: string) {
  return queryOptions({
    queryKey: ["files", session?.origin, type, id],
    enabled: !!session && !!id,
    queryFn: ({ signal }) => api<FolderPage>(
      `/files?${new URLSearchParams({ parentType: type!, parentId: id! })}`,
      { session, signal },
    ),
  });
}

export function sharedFoldersOptions(session: Session | null) {
  return queryOptions({
    queryKey: ["files", session?.origin, "shared-folders"],
    queryFn: ({ signal }) => api<{ items: SharedFolder[] }>("/files/shared-folders", { session, signal }),
  });
}

export function fileRowPath(item: FileRow) {
  return `/files/${item.kind === "folder" ? "folders" : "items"}/${encodeURIComponent(item.id)}`;
}
