import type { MessageKey } from "@doca/i18n";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { AccessSummary } from "../src/access-summary";
import { isAccessDenied } from "../src/api";
import { useAuth } from "../src/auth";
import { EmptyState, LoadingState } from "../src/chrome";
import { sharedFolderScope, sharedFoldersOptions } from "../src/file-browser-data";
import { useI18n } from "../src/locale";
import { accessPath, accessRoute, idPattern, roleText, useAccessOverview, useAccessWrite, visibilityLabel, type AccessOverview, type PermissionTarget, type PermissionView } from "../src/permissions/api";
import { AccessInvite } from "../src/permissions/invite";
import { FolderLinks, ResourceLinks } from "../src/permissions/links";
import { AccessGroup, AccessMember, AccessMembers } from "../src/permissions/members";
import { AccessRequestForm, FolderPublication, ResourcePolicy } from "../src/permissions/policies";
import { usePull } from "../src/query-cache";
import { FormButton, FormFeedback, FormRow, FormSection, FormToggle, ResourceForm } from "../src/resource-forms";

const sections: Record<PermissionView, MessageKey> = {
  main: "share.title", settings: "share.settings", members: "share.members", invite: "share.invite",
  member: "share.sources", group: "groups.authorize", links: "sharingUi.linkSharing", request: "share.request",
};

export default function Permissions() {
  const { id, kind, view, subject } = useLocalSearchParams<{ id?: string; kind?: string; view?: string; subject?: string }>();
  const { t } = useI18n();
  if (!(kind === "document" || kind === "library" || kind === "folder") || !id || !idPattern.test(id)) {
    return <EmptyState title={t("role.none")} />;
  }
  const section = view && Object.hasOwn(sections, view) ? view as PermissionView : "main";
  return (
    <>
      <Stack.Screen options={{ title: t(sections[section]) }} />
      <AccessScreen key={`${kind}:${id}:${section}:${subject ?? ""}`} target={{ kind, id }} section={section} subject={subject} />
    </>
  );
}

function AccessScreen({ target, section, subject }: { target: PermissionTarget; section: PermissionView; subject?: string }) {
  const { session } = useAuth();
  const { t } = useI18n();
  const query = useAccessOverview(target);
  const client = useQueryClient();
  const refresh = usePull(() => client.invalidateQueries({ queryKey: ["access", session?.origin, target.kind, target.id] }));
  if (!session) return <EmptyState title={t("role.none")} />;
  if (query.isPending) return <LoadingState label={t("common.loading")} />;
  const overview = query.data;
  if (!overview || isAccessDenied(query.error)) {
    return <ResourceForm><FormFeedback error={query.error} /><FormButton onPress={() => void query.refetch()}>{t("shell.retry")}</FormButton></ResourceForm>;
  }
  return (
    <ResourceForm refresh={refresh}>
      <FormFeedback error={query.error} />
      <AccessSection target={target} overview={overview} section={section} subject={subject} />
    </ResourceForm>
  );
}

function AccessSection({ target, overview, section, subject }: { target: PermissionTarget; overview: AccessOverview; section: PermissionView; subject?: string }) {
  const { t } = useI18n();
  if (section === "main") return <AccessMain target={target} overview={overview} />;
  if (section === "request" && overview.type === "resource" && overview.data.rank < 4) return <AccessRequestForm target={target} data={overview.data} />;
  if (!overview.data.canManage) return <EmptyState title={t("role.none")} />;
  switch (section) {
    case "settings": return overview.type === "folder" ? <FolderPublication target={target} /> : <ResourcePolicy target={target} data={overview.data} />;
    case "members": return <AccessMembers target={target} overview={overview} />;
    case "invite": return <AccessInvite target={target} overview={overview} />;
    case "member": return <AccessMember target={target} overview={overview} subject={subject} />;
    case "group": return <AccessGroup target={target} overview={overview} subject={subject} />;
    case "links": return overview.type === "folder" ? <FolderLinks target={target} /> : <ResourceLinks target={target} data={overview.data} />;
    default: return <EmptyState title={t("role.none")} />;
  }
}

function AccessMain({ target, overview }: { target: PermissionTarget; overview: AccessOverview }) {
  const { t } = useI18n();
  const { session } = useAuth();
  const router = useRouter();
  const write = useAccessWrite(target.kind);
  const folders = useQuery({ ...sharedFoldersOptions(session), enabled: !!session && overview.type === "folder" });
  const folder = folders.data?.items.find((item) => item.id === target.id);
  const data = overview.type === "resource" ? overview.data : null;
  const scope = data ? visibilityLabel[data.effectiveVisibility] : folder ? sharedFolderScope(folder) : undefined;
  const open = (section: PermissionView) => router.push(accessRoute(target, section));
  return (
    <>
      <FormSection title={t("permissionsUi.currentUser")}>
        {overview.data.currentUser ? <FormRow label={overview.data.currentUser.display_name} /> : null}
        <AccessSummary role={roleText(t, overview.data.role)} scope={scope ? t(scope) : undefined} note={data?.inheritedFields.includes("visibility") ? t("permissionsUi.inherited") : undefined} />
        {data?.hasParent ? <FormToggle
          label={t("shell.access.inherit")}
          value={data.accessMode === "inherit"}
          disabled={!data.isOwner || write.isPending}
          onChange={(inherit) => write.mutate({ path: `${accessPath(target)}/permissions`, method: "PUT", body: { version: data.version, accessMode: inherit ? "inherit" : "custom" } })}
        /> : null}
        <FormFeedback error={write.error} notice={write.isPending ? t("common.savingChanges") : write.isSuccess ? t("common.settingsSaved") : undefined} />
        {data && data.rank < 4 && data.effectiveRequestsEnabled && data.requestRoles.length > 0 ? <FormRow label={t("share.request")} onPress={() => open("request")} /> : null}
      </FormSection>
      {overview.data.canManage ? (
        <FormSection title={t("share.title")}>
          <FormRow label={t("permissionsUi.collaboratorCount", { count: overview.data.members.length })} onPress={() => open("members")} />
          <FormRow label={t("groups.inviteCollaborator")} onPress={() => open("invite")} />
          <FormRow label={t("resourceAccess.scope")} onPress={() => open("settings")} />
          <FormRow label={t("sharingUi.linkSharing")} onPress={() => open("links")} />
        </FormSection>
      ) : overview.type === "folder" || (data && data.rank >= 3) ? (
        <FormRow
          label={t("permissionsUi.collaboratorCount", { count: overview.data.members.length })}
          detail={overview.data.members.slice(0, 5).map((member) => member.display_name).join(" · ")}
        />
      ) : null}
      <FormRow label={t("permissionsUi.tickets")} onPress={() => router.push({ pathname: "/tickets", params: { resourceKind: target.kind, resourceId: target.id } })} />
    </>
  );
}
