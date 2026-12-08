import { createThemedStyles } from "../theme";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert, StyleSheet, View } from "react-native";
import { Text } from "react-native-paper";
import { api } from "../api";
import { useAuth } from "../auth";
import { EmptyState, LoadingState } from "../chrome";
import { useI18n } from "../locale";
import { FormButton, FormChoices, FormFeedback, FormRow, FormSection, FormToggle } from "../resource-forms";
import { accessPath, accessRoute, idPattern, memberRoles, roleText, useAccessQuery, useAccessWrite, type AccessOverview, type AccessWrite, type FolderMember, type GroupGrant, type GroupGrants, type PermissionTarget, type Person, type ResourceMember, type ResourceOverview, type ResourceSource } from "./api";

type MemberData = ResourceMember | FolderMember;
const memberId = (member: MemberData) => "id" in member ? member.id : member.user_id;
const grantKey = (group: GroupGrant) => `${group.groupId}:${group.status}`;

export function GrantFields({ roles, role, onRole, descendants, onDescendants, busy }: {
  roles: readonly string[];
  role: string;
  onRole: (value: string) => void;
  descendants?: boolean;
  onDescendants?: (value: boolean) => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      <FormChoices choices={roles.map((value) => ({ value, label: roleText(t, value) }))} value={role} onChange={onRole} disabled={busy} />
      {descendants !== undefined && onDescendants ? <FormToggle label={t("permissionsUi.includeChildren")} value={descendants} onChange={onDescendants} disabled={busy} /> : null}
    </>
  );
}

export function AccessMembers({ target, overview }: { target: PermissionTarget; overview: AccessOverview }) {
  const styles = useStyles();
  const { t } = useI18n();
  const router = useRouter();
  const groups = useAccessQuery<GroupGrants>(target, "group-grants");
  const owner = overview.type === "folder" ? overview.data.owner : null;
  return (
    <>
      <FormSection title={t("permissionsUi.collaborators")}>
        <FormButton mode="outlined" onPress={() => router.push(accessRoute(target, "invite"))}>{t("groups.inviteCollaborator")}</FormButton>
        {owner ? (
          <FormRow label={owner.display_name} detail={t("role.owner")} onPress={() => router.push(accessRoute(target, "member", owner.id))} />
        ) : null}
        {overview.data.members.map((member) => <FormRow
          key={memberId(member)}
          label={member.display_name}
          detail={[roleText(t, member.role), member.public_id && `@${member.public_id}`].filter(Boolean).join(" · ")}
          onPress={() => router.push(accessRoute(target, "member", memberId(member)))}
        />)}
        {!overview.data.members.length ? <Text style={styles.muted}>{t("permissionsUi.noCollaborators")}</Text> : null}
      </FormSection>
      <FormSection title={t("groups.authorize")}>
        {groups.isPending ? <LoadingState label={t("common.loading")} /> : null}
        <FormFeedback error={groups.error} />
        {groups.isError ? <FormButton onPress={() => void groups.refetch()}>{t("shell.retry")}</FormButton> : null}
        {groups.data?.items.map((group) => (
          <FormRow
            key={grantKey(group)}
            label={group.name}
            detail={[roleText(t, group.role), group.status === "pending" ? t("groups.pending") : group.inherited ? t("groups.inheritedGrant") : null].filter(Boolean).join(" · ")}
            onPress={() => router.push(accessRoute(target, "group", grantKey(group)))}
          />
        ))}
        {groups.data?.items.length === 0 ? <Text style={styles.muted}>{t("groups.noGrants")}</Text> : null}
      </FormSection>
    </>
  );
}

export function AccessMember({ target, overview, subject }: { target: PermissionTarget; overview: AccessOverview; subject?: string }) {
  const styles = useStyles();
  const { t } = useI18n();
  const member = overview.data.members.find((item) => memberId(item) === subject);
  const [roleDraft, setRole] = useState<string>();
  const [scopeDraft, setScope] = useState<boolean>();
  const write = useAccessWrite(target.kind);
  const owner = overview.type === "folder" ? overview.data.owner : null;
  if (owner && owner.id === subject) {
    return <FormSection title={owner.display_name}><FormRow label={t("permissionsUi.ownerSource")} detail={t("role.owner")} /></FormSection>;
  }
  if (!member) return write.isSuccess
    ? <FormFeedback notice={t("permissionsUi.collaboratorRemoved")} />
    : <EmptyState title={t("permissionsUi.noCollaborators")} />;
  const path = accessPath(target);
  const id = memberId(member);
  const baseRole = member.personalRole ?? member.role;
  const baseScope = "personalIncludeDescendants" in member && member.personalIncludeDescendants;
  const role = roleDraft ?? baseRole;
  const scope = scopeDraft ?? baseScope;
  const roles = memberRoles(target.kind, overview.data.isOwner);
  const supportsDescendants = overview.type === "resource" && overview.data.supportsDescendants;

  function save(value: string | null) {
    let command: AccessWrite;
    if (overview.type === "resource") {
      command = { method: "PUT", path: `${path}/members/${id}`, body: { revision: overview.data.authzRevision, role: value, includeDescendants: supportsDescendants && scope } };
    } else if (value) {
      command = { method: "PUT", path: `${path}/shares`, body: { userId: id, role: value } };
    } else {
      command = { method: "DELETE", path: `${path}/shares/${id}` };
    }
    write.mutate(command, { onSuccess: () => { setRole(undefined); setScope(undefined); } });
  }

  return (
    <>
      <FormSection title={member.display_name}>
        <FormRow label={roleText(t, member.role)} detail={member.public_id ? `@${member.public_id}` : undefined} />
        {!member.personalRole && member.role !== "owner" ? <Text style={styles.muted}>{t("permissionsUi.groupOnlyAccess")}</Text> : null}
        {member.personalRole && member.personalRole !== member.role ? <Text style={styles.muted}>{t("permissionsUi.effectiveAccess", { role: roleText(t, member.role) })}</Text> : null}
        {member.canAdjust ? (
          <>
            <GrantFields roles={roles} role={role} onRole={setRole} descendants={supportsDescendants ? scope : undefined} onDescendants={setScope} busy={write.isPending} />
            <FormButton mode="contained" disabled={write.isPending || !roles.includes(role) || (role === baseRole && scope === baseScope && !!member.personalRole)} loading={write.isPending} onPress={() => save(role)}>{t("common.confirm")}</FormButton>
            {member.personalRole ? <FormButton disabled={write.isPending} onPress={() => Alert.alert(t("permissionsUi.removeAuthorization"), t("permissionsUi.removeAuthorizationConfirm", { name: member.display_name }), [
              { text: t("common.cancel"), style: "cancel" },
              { text: t("permissionsUi.confirmRevoke"), style: "destructive", onPress: () => save(null) },
            ])}>{t("permissionsUi.removeAuthorization")}</FormButton> : null}
          </>
        ) : null}
        <FormFeedback error={write.error} notice={write.isSuccess ? t("permissionsUi.updated") : undefined} />
      </FormSection>
      <FormSection title={t("share.sources")}>
        {overview.type === "resource" && "sourceDetails" in member ? member.sourceDetails.map((source, index) => (
          <ResourceGrantSource key={`${source.type}:${source.id ?? index}`} source={source} data={overview.data} target={target} member={member} />
        )) : member.sources.map((source, index) => typeof source === "string" ? null : (
          <FormRow key={`${source.type}:${index}`} label={source.type === "group" ? t("groups.groupSource", { name: source.groupName ?? "" }) : source.type === "link" ? t("permissionsUi.folderLinkSource") : t("permissionsUi.directGrant")} detail={roleText(t, source.role)} />
        ))}
      </FormSection>
    </>
  );
}

function ResourceGrantSource({ source, target, data, member }: { source: ResourceSource; target: PermissionTarget; data: ResourceOverview; member: ResourceMember }) {
  const styles = useStyles();
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [roleDraft, setRole] = useState<string>();
  const [scopeDraft, setScope] = useState<boolean>();
  const role = roleDraft ?? source.role;
  const scope = scopeDraft ?? source.includeDescendants;
  const write = useAccessWrite(target.kind);
  const mutable = member.canAdjust && (source.type === "direct" || source.type === "link" || source.type === "parent_override");
  const active = source.status !== "disabled";
  const override = source.type === "parent_override";
  const label = source.type === "owner" ? t("permissionsUi.ownerSource")
    : source.type === "group" ? t("groups.groupSource", { name: source.groupName ?? "" })
    : source.type === "parent_inherited" ? t("permissionsUi.parentSource")
    : override ? t(active ? "permissionsUi.overrideParent" : "permissionsUi.blockParent")
    : source.type === "link" ? t("permissionsUi.shareSource", { id: source.id ?? "" }) : t("permissionsUi.directGrant");
  const removeLabel = t(override ? "permissionsUi.clearOverride" : "permissionsUi.deleteSource");
  const roles = memberRoles(target.kind, data.isOwner);

  function save(action: "update" | "delete") {
    write.mutate({
      path: `${accessPath(target)}/permission-sources/${member.id}`,
      method: "PUT",
      body: { revision: data.authzRevision, sourceType: source.type, sourceId: source.id, action, ...(action === "update" ? { role, includeDescendants: data.supportsDescendants && scope } : {}) },
    }, { onSuccess: () => { setEditing(false); setRole(undefined); setScope(undefined); } });
  }

  return (
    <View style={styles.source}>
      <FormRow label={label} detail={active ? [roleText(t, source.role), data.supportsDescendants ? t(source.includeDescendants ? "role.scope.descendants" : "role.scope.node") : null].filter(Boolean).join(" · ") : t("permissionsUi.disabled")} onPress={mutable ? () => setEditing(!editing) : undefined} />
      {editing && mutable ? (
        <>
          {active ? (
            <>
              <GrantFields role={role} roles={roles} onRole={setRole} descendants={data.supportsDescendants ? scope : undefined} onDescendants={setScope} busy={write.isPending} />
              <FormButton mode="contained" disabled={write.isPending || !roles.includes(role) || (role === source.role && scope === source.includeDescendants)} loading={write.isPending} onPress={() => save("update")}>{t("common.confirm")}</FormButton>
            </>
          ) : null}
          <FormFeedback error={write.error} />
          <FormButton disabled={write.isPending} onPress={() => Alert.alert(removeLabel, override ? t("permissionsUi.clearOverrideConfirm") : t("permissionsUi.deleteSourceConfirm", { name: label }), [
            { text: t("common.cancel"), style: "cancel" },
            { text: removeLabel, style: "destructive", onPress: () => save("delete") },
          ])}>{removeLabel}</FormButton>
        </>
      ) : null}
    </View>
  );
}

export function AccessGroup({ target, overview, subject }: { target: PermissionTarget; overview: AccessOverview; subject?: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const grants = useAccessQuery<GroupGrants>(target, "group-grants");
  const group = grants.data?.items.find((grant) => grantKey(grant) === subject);
  if (grants.isPending) return <LoadingState label={t("common.loading")} />;
  if (grants.isError) return <FormFeedback error={grants.error} />;
  if (!group || !grants.data) return <EmptyState title={t("groups.noGrants")} />;
  return <GroupDetails key={grantKey(group)} target={target} overview={overview} group={group} revision={grants.data.revision} removed={() => router.back()} />;
}

function GroupDetails({ target, overview, group, revision, removed }: { target: PermissionTarget; overview: AccessOverview; group: GroupGrant; revision: number; removed: () => void }) {
  const styles = useStyles();
  const { t } = useI18n();
  const { session } = useAuth();
  const [roleDraft, setRole] = useState<string>();
  const [scopeDraft, setScope] = useState<boolean>();
  const role = roleDraft ?? group.role;
  const scope = scopeDraft ?? group.includeDescendants;
  const supportsDescendants = overview.type === "resource" && overview.data.supportsDescendants;
  const roles = memberRoles(target.kind, overview.data.isOwner);
  const write = useAccessWrite<{ pending: boolean }>(target.kind);
  const path = `${accessPath(target)}/group-grants/${group.groupId}`;
  const members = useInfiniteQuery({
    queryKey: ["access", session?.origin, target.kind, target.id, "group-members", group.groupId],
    enabled: !!session && idPattern.test(group.groupId) && group.status === "active",
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) => api<{ items: Person[]; total: number; nextCursor: string | null }>(`${path}/members${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`, { session, signal }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });

  function save(value: string | null) {
    write.mutate({ path, method: "PUT", body: { revision, role: value, includeDescendants: target.kind === "folder" || (supportsDescendants && scope) } }, {
      onSuccess: () => { if (value === null) removed(); else { setRole(undefined); setScope(undefined); } },
    });
  }

  return (
    <>
      <FormSection title={group.name}>
        <FormRow label={roleText(t, group.role)} detail={group.status === "pending" ? t("groups.pending") : group.inherited ? t("groups.inheritedGrant") : undefined} />
        {group.canAdjust ? (
          <>
            <GrantFields role={role} roles={roles} onRole={setRole} descendants={supportsDescendants ? scope : undefined} onDescendants={setScope} busy={write.isPending} />
            <FormButton mode="contained" disabled={write.isPending || !roles.includes(role) || (role === group.role && scope === group.includeDescendants)} loading={write.isPending} onPress={() => save(role)}>{t("common.confirm")}</FormButton>
            <FormButton disabled={write.isPending} onPress={() => Alert.alert(t("groups.removeGrant"), t("groups.removeGrantConfirm", { name: group.name }), [
              { text: t("common.cancel"), style: "cancel" },
              { text: t("groups.confirmRemoveGrant"), style: "destructive", onPress: () => save(null) },
            ])}>{t("groups.removeGrant")}</FormButton>
          </>
        ) : null}
        <FormFeedback error={write.error} notice={write.isSuccess ? t(write.data?.pending ? "permissionsUi.invited" : "permissionsUi.updated") : undefined} />
      </FormSection>
      {group.status === "active" ? (
        <FormSection title={t("groups.members")}>
          {members.isLoading ? <LoadingState label={t("groups.membersLoading")} /> : null}
          <FormFeedback error={members.error} />
          {members.isError ? <FormButton onPress={() => void members.refetch()}>{t("shell.retry")}</FormButton> : null}
          {!members.isError ? members.data?.pages.flatMap((page) => page.items).map((member) => <FormRow key={member.id} label={member.display_name} detail={member.public_id ?? undefined} />) : null}
          {members.data?.pages[0]?.total === 0 ? <Text style={styles.muted}>{t("groups.noMembers")}</Text> : null}
          {members.hasNextPage ? <FormButton disabled={members.isFetchingNextPage} loading={members.isFetchingNextPage} onPress={() => void members.fetchNextPage()}>{t("navigation.more")}</FormButton> : null}
        </FormSection>
      ) : null}
    </>
  );
}

const useStyles = createThemedStyles((colors) => ({
  source: { gap: 8 },
  muted: { color: colors.secondary },
}));
