import type { MessageKey } from "@doca/i18n";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { ApiError, api } from "../api";
import { useAuth } from "../auth";

export type PermissionKind = "document" | "library" | "folder";
export type PermissionTarget = { kind: PermissionKind; id: string };
export type PermissionView = "main" | "settings" | "members" | "invite" | "member" | "group" | "links" | "request";
export type Visibility = "invited" | "requestable" | "authenticated" | "public";
export type Person = { id: string; display_name: string; public_id?: string | null };
export type ResourceSource = {
  type: "owner" | "direct" | "link" | "parent_override" | "parent_inherited" | "group";
  id: string | null;
  role: string;
  status: string;
  includeDescendants: boolean;
  groupName?: string;
};
export type ResourceMember = Person & {
  role: string;
  personalRole: string | null;
  personalIncludeDescendants: boolean;
  canAdjust: boolean;
  sources: string[];
  sourceDetails: ResourceSource[];
};
export type FolderMember = Omit<Person, "id"> & {
  user_id: string;
  role: string;
  personalRole: string | null;
  canAdjust: boolean;
  sources: { type: string; role: string; groupName?: string }[];
};

type AccessIdentity = {
  role: string;
  currentUser: Person | null;
  canManage: boolean;
  isOwner: boolean;
};
export type ResourceOverview = AccessIdentity & {
  rank: number;
  version: number;
  authzRevision: number;
  accessMode: "inherit" | "custom";
  hasParent: boolean;
  supportsDescendants: boolean;
  inheritedFields: string[];
  effectiveVisibility: Visibility;
  effectiveRequestsEnabled: boolean;
  internetPublication: boolean;
  publicRole: string;
  historyReaders: boolean;
  publicContainerId: string | null;
  requestRoles: string[];
  administrators: (Person & { role?: string })[];
  members: ResourceMember[];
};
export type FolderOverview = AccessIdentity & { owner: Person | null; members: FolderMember[] };
export type AccessOverview = { type: "resource"; data: ResourceOverview } | { type: "folder"; data: FolderOverview };
export type GroupGrant = {
  groupId: string;
  name: string;
  role: string;
  status: string;
  includeDescendants: boolean;
  inherited: boolean;
  canAdjust: boolean;
};
export type GroupGrants = { items: GroupGrant[]; revision: number };

export const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const publicRoles = ["reader", "commenter", "editor"] as const;
export const visibilityLabel: Record<Visibility, MessageKey> = {
  invited: "permissionsUi.privateHelp",
  requestable: "permissionsUi.requestHelp",
  authenticated: "policy.authenticated",
  public: "policy.public",
};
const roleLabels: Readonly<Partial<Record<string, MessageKey>>> = {
  none: "role.none", reader: "role.reader", commenter: "role.commenter", editor: "role.editor",
  manager: "role.manager", admin: "role.manager", owner: "role.owner",
};

export function roleText(t: (key: MessageKey) => string, role: string) {
  const label = roleLabels[role];
  return label ? t(label) : role;
}

export function memberRoles(kind: PermissionKind, isOwner: boolean): string[] {
  if (kind === "folder") return isOwner ? ["reader", "admin"] : ["reader"];
  return isOwner ? [...publicRoles, "manager"] : [...publicRoles];
}

export function accessPath(target: PermissionTarget) {
  return `${target.kind === "folder" ? "/files/folders" : "/resources"}/${encodeURIComponent(target.id)}`;
}

export function accessRoute(target: PermissionTarget, view: PermissionView = "main", subject?: string) {
  return { pathname: "/permissions" as const, params: { ...target, view, ...(subject ? { subject } : {}) } };
}

export function useAccessOverview(target: PermissionTarget, enabled = true) {
  const { session } = useAuth();
  const path = accessPath(target);
  return useQuery({
    queryKey: ["access", session?.origin, target.kind, target.id, "overview"],
    enabled: !!session && enabled && idPattern.test(target.id),
    staleTime: 0,
    queryFn: async ({ signal }): Promise<AccessOverview> => target.kind === "folder"
      ? { type: "folder", data: await api<FolderOverview>(`${path}/shares`, { session, signal }) }
      : { type: "resource", data: await api<ResourceOverview>(`${path}/permission-overview`, { session, signal }) },
  });
}

export function useAccessQuery<T>(target: PermissionTarget, suffix: string, enabled = true) {
  const { session } = useAuth();
  return useQuery({
    queryKey: ["access", session?.origin, target.kind, target.id, suffix],
    enabled: !!session && enabled,
    staleTime: 0,
    queryFn: ({ signal }) => api<T>(`${accessPath(target)}/${suffix}`, { session, signal }),
  });
}

export async function refreshAccess(client: QueryClient, origin: string, kind?: PermissionKind) {
  const keys = ["access", "tickets", "notifications", "group-access"];
  if (!kind || kind === "folder") keys.push("files");
  if (kind !== "folder") keys.push("resources", "library-detail", "library-tree");
  await Promise.all(keys.map((key) => client.invalidateQueries({ queryKey: [key, origin] })));
}

export type AccessWrite = { path: string; method: "PUT" | "POST" | "DELETE"; body?: unknown };

export function useAccessWrite<T = unknown>(kind?: PermissionKind) {
  const { session } = useAuth();
  const client = useQueryClient();
  const refresh = () => session ? refreshAccess(client, session.origin, kind) : undefined;
  return useMutation({
    mutationFn: ({ path, method, body }: AccessWrite) => api<T>(path, { session, method, body }),
    onSuccess: refresh,
    onError: (error) => error instanceof ApiError && [403, 404, 409].includes(error.status) ? refresh() : undefined,
  });
}
