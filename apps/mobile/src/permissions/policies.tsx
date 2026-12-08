import { useMobileColors } from "../theme";
import type { MessageKey } from "@doca/i18n";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Text, TextInput } from "react-native-paper";
import { LoadingState } from "../chrome";
import { useI18n } from "../locale";
import { FormButton, FormChoices, FormFeedback, FormRow, FormSection, FormToggle } from "../resource-forms";
import { accessPath, accessRoute, publicRoles, roleText, useAccessQuery, useAccessWrite, type PermissionTarget, type ResourceOverview } from "./api";

export function PolicyInheritance({ data, field, reset, disabled }: {
  data: ResourceOverview;
  field: string;
  reset: () => void;
  disabled: boolean;
}) {
  const colors = useMobileColors();
  const { t } = useI18n();
  if (data.accessMode !== "inherit") return null;
  return data.inheritedFields.includes(field)
    ? <Text variant="bodySmall" style={{ color: colors.secondary }}>{t("permissionsUi.inherited")}</Text>
    : <FormButton disabled={disabled} onPress={reset}>{t("permissionsUi.restoreParent")}</FormButton>;
}

export function ResourcePolicy({ target, data }: { target: PermissionTarget; data: ResourceOverview }) {
  const colors = useMobileColors();
  const { t } = useI18n();
  const router = useRouter();
  const write = useAccessWrite(target.kind);
  const visibility = data.effectiveVisibility === "requestable" ? "invited" : data.effectiveVisibility;
  const visible = visibility !== "invited";
  const choices: { value: string; label: string }[] = [
    { value: "invited", label: t("resourceAccess.private") },
    { value: "authenticated", label: t("policy.authenticated") },
  ];
  if (data.internetPublication || visibility === "public") choices.push({ value: "public", label: t("policy.public") });
  const [failedChange, setFailedChange] = useState<Record<string, unknown>>();

  function save(change: Record<string, unknown>) {
    setFailedChange(change);
    write.mutate({ path: `${accessPath(target)}/permissions`, method: "PUT", body: { ...change, version: data.version } });
  }

  function inheritance(field: string) {
    return <PolicyInheritance data={data} field={field} reset={() => save({ resetFields: [field] })} disabled={write.isPending} />;
  }

  return (
    <FormSection title={t("resourceAccess.scope")}>
      {data.publicContainerId ? (
        <FormRow label={t("discovery.containerSettings")} detail={t("discovery.inherited")} onPress={() => router.push(accessRoute({ kind: "library", id: data.publicContainerId! }))} />
      ) : null}
      <FormChoices value={visibility} choices={choices} disabled={write.isPending || !!data.publicContainerId} onChange={(value) => {
        if (value !== visibility) save({ visibility: value });
      }} />
      {inheritance("visibility")}
      {visible ? (
        <>
          <Text variant="titleSmall">{t("permissionsUi.publicPermission")}</Text>
          <FormChoices value={data.publicRole} choices={publicRoles.map((value) => ({ value, label: roleText(t, value) }))} disabled={write.isPending} onChange={(value) => {
            if (value !== data.publicRole) save({ publicRole: value });
          }} />
          {inheritance("public_role")}
        </>
      ) : <Text variant="bodySmall" style={{ color: colors.secondary }}>{t(data.effectiveRequestsEnabled ? "permissionsUi.requestHelp" : "permissionsUi.privateHelp")}</Text>}
      {target.kind === "library" ? <Text style={{ color: colors.secondary }}>{t("discovery.libraryPublishHelp")}</Text> : null}
      <FormToggle label={t("permissionsUi.allowRequests")} value={data.effectiveRequestsEnabled} disabled={write.isPending} onChange={(value) => save({ requestsEnabled: value })} />
      {inheritance("requests_enabled")}
      {target.kind === "document" ? (
        <>
          <FormToggle label={t("permissionsUi.readerHistory")} value={data.historyReaders} disabled={write.isPending} onChange={(value) => save({ historyReaders: value })} />
          {inheritance("history_readers")}
        </>
      ) : null}
      <Text variant="bodySmall" style={{ color: colors.secondary }}>{t("discovery.policyManaged")}</Text>
      <FormFeedback error={write.error} notice={write.isPending ? t("common.savingChanges") : write.isSuccess ? t("common.settingsSaved") : undefined} />
      {write.isError && failedChange ? <FormButton onPress={() => save(failedChange)}>{t("shell.retry")}</FormButton> : null}
    </FormSection>
  );
}

export function FolderPublication({ target }: { target: PermissionTarget }) {
  const colors = useMobileColors();
  const { t } = useI18n();
  const publication = useAccessQuery<{ enabled: boolean; revision: number }>(target, "publication");
  const write = useAccessWrite("folder");
  return (
    <FormSection title={t("resourceAccess.scope")}>
      {publication.isPending ? <LoadingState label={t("common.loading")} /> : null}
      {publication.data ? (
        <FormToggle label={t("discovery.publishFolder")} value={publication.data.enabled} disabled={write.isPending} onChange={(enabled) => {
          write.mutate({ path: `${accessPath(target)}/publication`, method: "PUT", body: { enabled, revision: publication.data!.revision } });
        }} />
      ) : null}
      <Text variant="bodySmall" style={{ color: colors.secondary }}>{t("discovery.publishHelp")}</Text>
      <FormFeedback error={publication.error ?? write.error} notice={write.isPending ? t("common.savingChanges") : write.isSuccess ? t("common.settingsSaved") : undefined} />
      {publication.isError ? <FormButton onPress={() => void publication.refetch()}>{t("shell.retry")}</FormButton> : null}
    </FormSection>
  );
}

export function AccessRequestForm({ target, data }: { target: PermissionTarget; data: ResourceOverview }) {
  const colors = useMobileColors();
  const { t } = useI18n();
  const router = useRouter();
  const [role, setRole] = useState(data.rank < 1 ? "reader" : data.rank < 3 ? "editor" : "manager");
  const [message, setMessage] = useState("");
  const value = data.requestRoles.includes(role) ? role : data.requestRoles[0] ?? "";
  const write = useAccessWrite<{ id: string }>(target.kind);
  if (!data.effectiveRequestsEnabled || !value) {
    return <FormFeedback notice={t("permissionsUi.privateHelp")} />;
  }
  const administrators = data.administrators.filter((person) => value !== "manager" || person.role === "owner");
  return (
    <FormSection title={t("share.request")}>
      {administrators.length ? <Text style={{ color: colors.secondary }}>{administrators.map((person) => person.display_name).join(" · ")}</Text> : null}
      <Text variant="titleSmall">{t("ticket.requestedRole")}</Text>
      <FormChoices value={value} choices={data.requestRoles.map((item) => ({ value: item, label: roleText(t, item) }))} disabled={write.isPending} onChange={setRole} />
      <TextInput mode="outlined" label={t("ticket.requestNote")} accessibilityLabel={t("ticket.requestNote")} value={message} maxLength={1000} multiline disabled={write.isPending} onChangeText={setMessage} />
      <FormFeedback error={write.error} />
      <FormButton mode="contained" loading={write.isPending} disabled={write.isPending} onPress={() => write.mutate({
        path: `${accessPath(target)}/access-requests`, method: "POST", body: { role: value, message: message.trim() },
      }, { onSuccess: ({ id }) => router.replace({ pathname: "/tickets", params: { ticketId: id } }) })}>
        {t("share.request")}
      </FormButton>
    </FormSection>
  );
}
