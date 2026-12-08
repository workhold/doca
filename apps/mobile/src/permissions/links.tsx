import { createThemedStyles } from "../theme";
import { useState } from "react";
import { Alert, Clipboard, StyleSheet, View } from "react-native";
import { Text, TextInput } from "react-native-paper";
import { useAuth } from "../auth";
import { LoadingState } from "../chrome";
import { useI18n } from "../locale";
import { FormButton, FormChoices, FormFeedback, FormRow, FormSection, FormToggle } from "../resource-forms";
import { accessPath, memberRoles, roleText, useAccessQuery, useAccessWrite, type PermissionTarget, type Person, type ResourceOverview } from "./api";
import { GrantFields } from "./members";
import { PolicyInheritance } from "./policies";

type ResourceLink = {
  id: string; version: string; enabled: boolean; revoked: boolean; expired: boolean;
  token: string | null; role: string; includeDescendants: boolean; maxMembers: number | null;
  memberCount: number; members: Person[]; expiresAt: string | null; revokedAt: string | null;
};
type ResourceLinksResponse = { items: ResourceLink[]; revokedItems: ResourceLink[]; sharingEnabled: boolean; supportsDescendants: boolean };
type FolderLink = {
  enabled: boolean; role: string; url: string | null; isOwner: boolean; maxMembers: number | null;
  memberCount: number; expiresAt: string | null; revision: number | null;
};

function localDate(value: string) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 23);
}

function expiry(input: string) {
  const text = input.trim().replace(" ", "T");
  if (!text) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(text)) return undefined;
  const time = new Date(text);
  return Number.isFinite(+time) && localDate(time.toISOString()).startsWith(text) ? time.toISOString() : undefined;
}

function limit(input: string) {
  const text = input.trim();
  if (!text) return null;
  const value = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(value) && value >= 1 ? value : undefined;
}

function LinkFields({ maximum, expires, onMaximum, onExpires, busy }: {
  maximum: string; expires: string; onMaximum: (value: string) => void; onExpires: (value: string) => void; busy: boolean;
}) {
  const styles = useStyles();
  const { t } = useI18n();
  return (
    <>
      <TextInput mode="outlined" label={t("sharingUi.memberLimit")} accessibilityLabel={t("sharingUi.memberLimit")} placeholder={t("sharingUi.unlimited")} keyboardType="number-pad" value={maximum} onChangeText={onMaximum} error={limit(maximum) === undefined} disabled={busy} />
      <View style={styles.actions}>
        {[1, 5, 10, 20].map((value) => <FormButton key={value} mode={maximum === String(value) ? "contained-tonal" : "text"} disabled={busy} onPress={() => onMaximum(String(value))}>{value}</FormButton>)}
        <FormButton disabled={busy} onPress={() => onMaximum("")}>{t("sharingUi.unlimited")}</FormButton>
      </View>
      <TextInput mode="outlined" label={t("sharingUi.newExpiry")} accessibilityLabel={t("sharingUi.expiry")} placeholder="YYYY-MM-DD HH:mm" autoCorrect={false} autoCapitalize="none" value={expires} maxLength={23} onChangeText={onExpires} error={expiry(expires) === undefined} disabled={busy} />
      <Text variant="bodySmall" style={styles.muted}>{t("sharingUi.expiryHelp")}</Text>
    </>
  );
}

function useCopyShareLink() {
  const { session } = useAuth();
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState("");
  function copy(hash: string) {
    if (!session) return;
    const url = `${session.origin}/${hash}`;
    setCopied(false);
    setManual("");
    try {
      Clipboard.setString(url);
      setCopied(true);
    } catch {
      setManual(url);
    }
  }
  return { copy, copied, manual };
}

function ShareFeedback({ copy }: { copy: ReturnType<typeof useCopyShareLink> }) {
  const { t } = useI18n();
  return copy.manual ? <Text selectable>{copy.manual}</Text> : <FormFeedback notice={copy.copied ? t("sharingUi.linkCopied") : undefined} />;
}

export function ResourceLinks({ target, data }: { target: PermissionTarget; data: ResourceOverview }) {
  const { t } = useI18n();
  const links = useAccessQuery<ResourceLinksResponse>(target, "share-link");
  if (links.isPending) return <LoadingState label={t("common.loading")} />;
  if (!links.data) return <><FormFeedback error={links.error} /><FormButton onPress={() => void links.refetch()}>{t("shell.retry")}</FormButton></>;
  return <ResourceLinkForm target={target} data={data} links={links.data} />;
}

function ResourceLinkForm({ target, data, links }: { target: PermissionTarget; data: ResourceOverview; links: ResourceLinksResponse }) {
  const styles = useStyles();
  const { t } = useI18n();
  const roles = memberRoles(target.kind, data.isOwner);
  const [initial] = useState(() => links.items.find((item) => item.enabled && !item.expired && roles.includes(item.role)));
  const [role, setRole] = useState(initial?.role ?? "reader");
  const [descendants, setDescendants] = useState(initial?.includeDescendants ?? true);
  const [maximum, setMaximum] = useState(initial ? initial.maxMembers?.toString() ?? "" : "1");
  const [expires, setExpires] = useState(initial?.expiresAt ? localDate(initial.expiresAt) : "");
  const [history, setHistory] = useState<"active" | "revoked">("active");
  const [expanded, setExpanded] = useState<string>();
  const write = useAccessWrite<ResourceLink>(target.kind);
  const copy = useCopyShareLink();
  const path = accessPath(target);
  const maxMembers = limit(maximum);
  const expiresAt = expiry(expires);
  const records = history === "active" ? links.items : links.revokedItems;

  function create() {
    if (!roles.includes(role) || maxMembers === undefined || expiresAt === undefined) return;
    write.mutate({ path: `${path}/share-link`, method: "PUT", body: { version: null, enabled: true, role, includeDescendants: links.supportsDescendants && descendants, maxMembers, expiresAt } }, {
      onSuccess: (link) => { if (link.token) copy.copy(`#/s/${link.token}`); },
    });
  }

  return (
    <>
      <FormSection title={t("sharingUi.linkSharing")}>
        <FormToggle label={t("sharingUi.linkSharing")} value={links.sharingEnabled} disabled={write.isPending} onChange={(enabled) => write.mutate({ path: `${path}/share-links/enabled`, method: "PUT", body: { enabled } })} />
        <PolicyInheritance data={data} field="share_links_enabled" disabled={write.isPending} reset={() => write.mutate({ path: `${path}/permissions`, method: "PUT", body: { version: data.version, resetFields: ["share_links_enabled"] } })} />
        {links.sharingEnabled ? (
          <>
            <Text variant="titleSmall">{t("sharingUi.linkAccess")}</Text>
            <GrantFields role={role} roles={roles} onRole={setRole} descendants={links.supportsDescendants ? descendants : undefined} onDescendants={setDescendants} busy={write.isPending} />
            <LinkFields maximum={maximum} expires={expires} onMaximum={setMaximum} onExpires={setExpires} busy={write.isPending} />
            <FormButton mode="contained" loading={write.isPending} disabled={write.isPending || maxMembers === undefined || expiresAt === undefined || !roles.includes(role)} onPress={create}>{t("sharingUi.copyLink")}</FormButton>
          </>
        ) : null}
        <FormFeedback error={write.error} />
        <ShareFeedback copy={copy} />
      </FormSection>
      {links.sharingEnabled ? (
        <FormSection title={t("sharingUi.history")}>
          <FormChoices value={history} choices={[{ value: "active", label: t("sharingUi.history") }, { value: "revoked", label: t("sharingUi.revokedHistory") }]} onChange={setHistory} />
          {!records.length ? <Text style={styles.muted}>{t(history === "active" ? "sharingUi.historyEmpty" : "sharingUi.noRevocations")}</Text> : null}
          {records.map((record) => {
            const canChange = roles.includes(record.role) && !record.revoked && !write.isPending;
            return (
              <View key={record.id} style={styles.record}>
                <Text variant="titleSmall">{t("sharingUi.linkId")} {record.id}</Text>
                <Text style={styles.muted}>{roleText(t, record.role)} · {t(record.revoked ? "sharingUi.revoked" : record.expired ? "ticket.expired" : record.enabled ? "sharingUi.valid" : "users.disabled")}</Text>
                {links.supportsDescendants ? <Text style={styles.muted}>{t(record.includeDescendants ? "role.scope.descendants" : "role.scope.node")}</Text> : null}
                <Text style={styles.muted}>{record.maxMembers === null ? t("sharingUi.unlimited") : t("sharingUi.limit", { count: record.maxMembers })} {t("sharingUi.acceptedCount", { count: record.memberCount }).trim()}</Text>
                <Text style={styles.muted}>{record.expiresAt ? t("sharingUi.expiresAt", { date: new Date(record.expiresAt).toLocaleString() }) : t("sharingUi.noExpiry")}</Text>
                {record.revokedAt ? <Text style={styles.muted}>{t("sharingUi.revokedAt", { date: new Date(record.revokedAt).toLocaleString() })}</Text> : null}
                {record.members.length ? <FormRow label={t("sharingUi.acceptedUsers")} onPress={() => setExpanded(expanded === record.id ? undefined : record.id)} /> : <Text style={styles.muted}>{t("sharingUi.noAccepted")}</Text>}
                {expanded === record.id ? record.members.map((person) => <FormRow key={person.id} label={person.display_name} detail={person.public_id ?? undefined} />) : null}
                <View style={styles.actions}>
                  {record.token ? <FormButton disabled={write.isPending || record.expired} onPress={() => copy.copy(`#/s/${record.token}`)}>{t("sharingUi.copyThis")}</FormButton> : null}
                  {!record.revoked ? (
                    <>
                      <FormButton disabled={!canChange || record.expired} onPress={() => write.mutate({ path: `${path}/share-link`, method: "PUT", body: { version: record.version, enabled: !record.enabled, role: record.role, includeDescendants: record.includeDescendants, maxMembers: record.maxMembers } })}>
                        {t(record.enabled ? "sharingUi.disable" : "sharingUi.enable")}
                      </FormButton>
                      <FormButton disabled={!canChange} onPress={() => Alert.alert(t("sharingUi.revoke"), t("sharingUi.revokeHelp"), [
                        { text: t("common.cancel"), style: "cancel" },
                        { text: t("sharingUi.confirmRevoke"), style: "destructive", onPress: () => write.mutate({ path: `${path}/share-links/${record.id}/revoke`, method: "POST", body: { version: record.version } }) },
                      ])}>{t("sharingUi.revoke")}</FormButton>
                    </>
                  ) : null}
                </View>
              </View>
            );
          })}
          <FormFeedback error={write.error} />
          <ShareFeedback copy={copy} />
        </FormSection>
      ) : null}
    </>
  );
}

export function FolderLinks({ target }: { target: PermissionTarget }) {
  const { t } = useI18n();
  const link = useAccessQuery<FolderLink>(target, "share-link");
  if (link.isPending) return <LoadingState label={t("common.loading")} />;
  if (!link.data) return <><FormFeedback error={link.error} /><FormButton onPress={() => void link.refetch()}>{t("shell.retry")}</FormButton></>;
  return <FolderLinkForm target={target} link={link.data} />;
}

function FolderLinkForm({ target, link }: { target: PermissionTarget; link: FolderLink }) {
  const styles = useStyles();
  const { t } = useI18n();
  const copy = useCopyShareLink();
  const write = useAccessWrite<FolderLink>("folder");
  const [roleDraft, setRole] = useState<string>();
  const [limitDraft, setLimit] = useState<string>();
  const [expiryDraft, setExpiry] = useState<string>();
  const baseMaximum = link.maxMembers?.toString() ?? "";
  const baseExpiry = link.expiresAt ? localDate(link.expiresAt) : "";
  const role = roleDraft ?? link.role;
  const maximum = limitDraft ?? baseMaximum;
  const expires = expiryDraft ?? baseExpiry;
  const maxMembers = limit(maximum);
  const expiresAt = expiry(expires);
  const roles = memberRoles("folder", link.isOwner);
  const busy = write.isPending || !roles.includes(link.role);
  const changed = role !== link.role || maximum !== baseMaximum || expires !== baseExpiry;

  function update(change: Partial<Pick<FolderLink, "enabled" | "role" | "maxMembers" | "expiresAt">> & { rotate?: boolean }, reset = false) {
    write.mutate({ path: `${accessPath(target)}/share-link`, method: "PUT", body: { enabled: link.enabled, role: link.role, revision: link.revision, ...change } }, {
      onSuccess: () => { if (reset) { setRole(undefined); setLimit(undefined); setExpiry(undefined); } },
    });
  }

  return (
    <FormSection title={t("sharingUi.linkSharing")}>
      <FormToggle label={t("sharingUi.linkSharing")} value={link.enabled} disabled={busy} onChange={(enabled) => update({ enabled })} />
      {link.enabled ? (
        <>
          <FormRow label={t("sharingUi.linkAudience")} detail={t("sharingUi.joinAfterLogin")} />
          <Text variant="titleSmall">{t("sharingUi.permission")}</Text>
          <GrantFields role={role} roles={roles} onRole={setRole} busy={busy} />
          <LinkFields maximum={maximum} expires={expires} onMaximum={setLimit} onExpires={setExpiry} busy={busy} />
          <FormButton mode="contained" disabled={busy || !changed || !roles.includes(role) || maxMembers === undefined || expiresAt === undefined} loading={write.isPending} onPress={() => {
            if (maxMembers !== undefined && expiresAt !== undefined) update({ role, maxMembers, expiresAt }, true);
          }}>{t("common.confirm")}</FormButton>
          <Text style={styles.muted}>{link.maxMembers === null ? t("sharingUi.unlimited") : t("sharingUi.limit", { count: link.maxMembers })} {t("sharingUi.acceptedCount", { count: link.memberCount }).trim()}</Text>
          <View style={styles.actions}>
            {link.url ? <FormButton mode="outlined" onPress={() => copy.copy(link.url!)}>{t("sharingUi.copyLink")}</FormButton> : null}
            <FormButton disabled={busy} onPress={() => update({ rotate: true })}>{t("sharingUi.changeLink")}</FormButton>
          </View>
        </>
      ) : null}
      <FormFeedback error={write.error} notice={write.isSuccess ? t("common.settingsSaved") : undefined} />
      <ShareFeedback copy={copy} />
    </FormSection>
  );
}

const useStyles = createThemedStyles((colors) => ({
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  record: { gap: 8, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  muted: { color: colors.secondary },
}));
