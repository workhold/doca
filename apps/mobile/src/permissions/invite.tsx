import { useMobileColors } from "../theme";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Keyboard } from "react-native";
import { Text, TextInput } from "react-native-paper";
import { api } from "../api";
import { useAuth } from "../auth";

import { useI18n } from "../locale";
import { FormButton, FormChoices, FormFeedback, FormRow, FormSection } from "../resource-forms";
import { accessPath, memberRoles, useAccessQuery, useAccessWrite, type AccessOverview, type AccessWrite, type GroupGrants, type PermissionTarget, type Person } from "./api";
import { GrantFields } from "./members";

type Recipient = { id: string; label: string; detail?: string };
type GroupDirectory = { items: { id: string; name: string; ownerName: string }[]; mode: "member" | "related" | "all"; nextCursor: string | null };

export function AccessInvite({ target, overview }: { target: PermissionTarget; overview: AccessOverview }) {
  const colors = useMobileColors();
  const { session } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const [recipientKind, setRecipientKind] = useState<"person" | "group">("person");
  const [input, setInput] = useState("");
  const [term, setTerm] = useState("");
  const [recipient, setRecipient] = useState<Recipient>();
  const [role, setRole] = useState("reader");
  const [scope, setScope] = useState(true);
  const [message, setMessage] = useState("");
  const group = recipientKind === "group";
  const roles = memberRoles(target.kind, overview.data.isOwner);
  const supportsDescendants = overview.type === "resource" && overview.data.supportsDescendants;
  const grants = useAccessQuery<GroupGrants>(target, "group-grants", group && !!recipient);
  const write = useAccessWrite<{ pending?: boolean }>(target.kind);
  const directory = useInfiniteQuery({
    queryKey: ["access-directory", session?.origin, recipientKind, term],
    enabled: !!session && !!term && !recipient,
    initialPageParam: "",
    queryFn: async ({ signal, pageParam }) => {
      const params = new URLSearchParams({ q: term });
      if (pageParam) params.set("cursor", pageParam);
      if (group) {
        const page = await api<GroupDirectory>(`/groups/lookup?${params}`, { session, signal });
        return { ...page, items: page.items.map((item) => ({ id: item.id, label: item.name, detail: item.ownerName })) };
      }
      const page = await api<{ items: Person[] }>(`/users/lookup?${params}`, { session, signal });
      return { items: page.items.map((item) => ({ id: item.id, label: item.display_name, detail: item.public_id ?? undefined })), mode: undefined, nextCursor: null };
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const people = directory.data?.pages.flatMap((page) => page.items) ?? [];
  const mode = directory.data?.pages[0]?.mode;

  function search() {
    if (!input.trim()) return;
    Keyboard.dismiss();
    if (term === input.trim()) void directory.refetch();
    else setTerm(input.trim());
  }

  function invite() {
    if (!recipient || (group && !grants.data) || !roles.includes(role) || write.isPending) return;
    const path = accessPath(target);
    let command: AccessWrite;
    if (group) {
      command = { path: `${path}/group-grants/${recipient.id}`, method: "PUT", body: { revision: grants.data!.revision, role, includeDescendants: target.kind === "folder" || (supportsDescendants && scope) } };
    } else if (overview.type === "resource") {
      command = { path: `${path}/members/${recipient.id}`, method: "PUT", body: { revision: overview.data.authzRevision, role, includeDescendants: supportsDescendants && scope, message: message.trim() } };
    } else {
      command = { path: `${path}/shares`, method: "PUT", body: { userId: recipient.id, role, message: message.trim() } };
    }
    Keyboard.dismiss();
    write.mutate(command);
  }

  return (
    <FormSection title={t("groups.inviteCollaborator")}>
      {write.isSuccess ? (
        <>
          <FormFeedback notice={t(group && write.data?.pending === false ? "sharingUi.added" : "permissionsUi.invited")} />
          <FormButton mode="contained" onPress={() => router.back()}>{t("dialog.close")}</FormButton>
        </>
      ) : (
        <>
          <FormChoices value={recipientKind} choices={[{ value: "person", label: t("groups.person") }, { value: "group", label: t("groups.title") }]} disabled={write.isPending} onChange={(kind) => {
            setRecipientKind(kind);
            setRecipient(undefined);
            setInput("");
            setTerm("");
            write.reset();
          }} />
          {recipient ? (
            <>
              <FormRow label={recipient.label} detail={recipient.detail} />
              <FormButton disabled={write.isPending} onPress={() => { setRecipient(undefined); write.reset(); }}>{t("personPicker.reselect")}</FormButton>
              <Text variant="titleSmall">{t("permissionsUi.inviteAccess")}</Text>
              <GrantFields roles={roles} role={role} onRole={setRole} descendants={supportsDescendants ? scope : undefined} onDescendants={setScope} busy={write.isPending} />
              {!group ? <TextInput mode="outlined" label={t("permissionsUi.note")} accessibilityLabel={t("permissionsUi.note")} placeholder={t("permissionsUi.noteHint")} value={message} onChangeText={setMessage} maxLength={1000} multiline disabled={write.isPending} /> : null}
              <FormFeedback error={write.error ?? grants.error} />
              {group && grants.isError ? <FormButton onPress={() => void grants.refetch()}>{t("shell.retry")}</FormButton> : null}
              <FormButton mode="contained" loading={write.isPending} disabled={write.isPending || !roles.includes(role) || (group && !grants.data)} onPress={invite}>{t("permissionsUi.sendInvite")}</FormButton>
            </>
          ) : (
            <>
              <TextInput mode="outlined" label={t(group ? "groups.search" : "users.search")} accessibilityLabel={t(group ? "groups.search" : "users.search")} value={input} onChangeText={(value) => { setInput(value); setTerm(""); }} maxLength={160} returnKeyType="search" autoCorrect={false} onSubmitEditing={search} />
              <FormButton mode="outlined" loading={directory.isLoading} disabled={!input.trim() || directory.isLoading} onPress={search}>{t("common.search")}</FormButton>
              <FormFeedback error={directory.error} />
              {mode ? <Text style={{ color: colors.secondary }}>{t("groups.searchScope", { scope: t(`groups.scope.${mode}`) })}</Text> : null}
              {directory.isSuccess && term && !people.length ? <Text style={{ color: colors.secondary }}>{t(group ? "groups.noSearchResults" : "users.noMatches")}</Text> : null}
              {people.map((person) => <FormRow key={person.id} label={person.label} detail={person.detail} onPress={() => setRecipient(person)} />)}
              {directory.hasNextPage ? <FormButton disabled={directory.isFetchingNextPage} loading={directory.isFetchingNextPage} onPress={() => void directory.fetchNextPage()}>{t("navigation.more")}</FormButton> : null}
            </>
          )}
        </>
      )}
    </FormSection>
  );
}
