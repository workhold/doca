import { useQuery } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { api, isAccessDenied } from "../src/api";
import { useAuth } from "../src/auth";
import { EmptyState, LoadingState } from "../src/chrome";
import { useI18n } from "../src/locale";
import { idPattern, roleText, useAccessWrite } from "../src/permissions/api";
import { usePull } from "../src/query-cache";
import { FormButton, FormFeedback, FormRow, FormSection, ResourceForm } from "../src/resource-forms";

type Group = { id: string; name: string; role: "owner" | "admin" | "member" };
type GroupDetail = Group & { resourceInvitations: { id: string; title: string; role: string }[] };

export default function GroupAccess() {
  const { groupId } = useLocalSearchParams<{ groupId?: string }>();
  const { t } = useI18n();
  if (groupId && !idPattern.test(groupId)) return <EmptyState title={t("groups.error.unavailable")} />;
  return <GroupInvitations key={groupId ?? "list"} groupId={groupId} />;
}

function GroupInvitations({ groupId }: { groupId?: string }) {
  const { session } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const path = groupId ? `/groups/${groupId}` : "/groups";
  const query = useQuery({
    queryKey: ["group-access", session?.origin, groupId],
    enabled: !!session,
    staleTime: 0,
    queryFn: ({ signal }) => api<GroupDetail | { items: Group[] }>(path, { session, signal }),
  });
  const pull = usePull(query.refetch);
  const write = useAccessWrite();
  const reply = (id: string, accept: boolean) => write.mutate({ path: `${path}/resource-invitations/${id}`, method: "POST", body: { accept } });
  const last = write.variables?.body as { accept: boolean } | undefined;
  const data = query.data;
  if (!session) return <EmptyState title={t("role.none")} />;
  if (query.isPending) return <LoadingState label={t("common.loading")} />;
  if (!data || isAccessDenied(query.error)) {
    return <ResourceForm><FormFeedback error={query.error} /><FormButton onPress={() => void query.refetch()}>{t("shell.retry")}</FormButton></ResourceForm>;
  }
  if ("items" in data) {
    const groups = data.items.filter((group) => group.role !== "member");
    return (
      <ResourceForm refresh={pull}>
        <FormFeedback error={query.error} />
        {groups.length ? groups.map((group) => (
          <FormRow key={group.id} label={group.name} detail={t(group.role === "owner" ? "groups.owner" : "groups.admin")} onPress={() => router.push({ pathname: "/group-access", params: { groupId: group.id } })} />
        )) : <EmptyState title={t("accessUi.noPending")} />}
      </ResourceForm>
    );
  }
  if (data.role === "member") return <EmptyState title={t("role.none")} />;

  return (
    <ResourceForm refresh={pull}>
      <Stack.Screen options={{ title: data.name }} />
      <FormSection title={t("groups.resourceInvitations")}>
        <FormFeedback error={query.error ?? write.error} notice={write.isSuccess && last ? t(last.accept ? "ticket.accepted" : "ticket.rejected") : undefined} />
        {data.resourceInvitations.length ? data.resourceInvitations.map((invitation) => (
          <View key={invitation.id} style={styles.invitation}>
            <FormRow label={t("groups.resourceInvite", { name: invitation.title })} detail={invitation.role === "admin" ? t("groups.admin") : roleText(t, invitation.role)} />
            <View style={styles.actions}>
              <FormButton mode="contained" disabled={write.isPending} onPress={() => reply(invitation.id, true)}>{t("groups.accept")}</FormButton>
              <FormButton mode="outlined" disabled={write.isPending} onPress={() => reply(invitation.id, false)}>{t("groups.reject")}</FormButton>
            </View>
          </View>
        )) : <EmptyState title={t("accessUi.noPending")} />}
      </FormSection>
    </ResourceForm>
  );
}

const styles = StyleSheet.create({
  invitation: { gap: 8 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
