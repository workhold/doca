import { createThemedStyles } from "../src/theme";
import { htmlLang, type MessageKey } from "@doca/i18n";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Clipboard, StyleSheet, View } from "react-native";
import { Text, TextInput } from "react-native-paper";
import { api, isAccessDenied } from "../src/api";
import { useAuth } from "../src/auth";
import { EmptyState, LoadingState } from "../src/chrome";
import { useI18n } from "../src/locale";
import { idPattern, roleText, useAccessWrite, type PermissionKind, type Person } from "../src/permissions/api";
import { usePull } from "../src/query-cache";
import { FormButton, FormChoices, FormFeedback, FormRow, FormSection, FormToggle, ResourceForm } from "../src/resource-forms";

const kindLabels = { access: "ticket.access", invitation: "ticket.invitation" } as const;
const stateLabels = {
  pending: "ticket.pending", completed: "ticket.completed", approved: "ticket.approved", accepted: "ticket.accepted",
  rejected: "ticket.rejected", cancelled: "ticket.cancelled", expired: "ticket.expired",
} as const;
const actionLabels = { approve: "ticket.approve", reject: "ticket.reject", accept: "ticket.accept", cancel: "ticket.cancel", remind: "ticket.remind" } as const;
const resourceLabels = { document: "mobile.screen.document", library: "shell.kind.library", folder: "discovery.kind.folder" } as const satisfies Record<PermissionKind, MessageKey>;
const statusFilters = ["pending", "completed", "rejected", "cancelled", "expired"] as const;

type Ticket = {
  id: string;
  kind: keyof typeof kindLabels;
  status: keyof typeof stateLabels;
  role: string | null;
  message: string;
  createdAt: string;
  expiresAt: string | null;
  resourceKind: PermissionKind;
  resourceId: string;
  resource: { id: string; kind: PermissionKind; title: string } | null;
  subject: Person | null;
  initiator: Person | null;
  processors: Person[];
  processorsHidden: boolean;
  steps: string[];
  operation: { role?: string; includeDescendants?: boolean; grantMode?: string };
  events: { id: string; status: keyof typeof stateLabels; message: string; createdAt: string; actor: Person | null; operation: { role?: string; includeDescendants?: boolean } }[];
  approvalRoles: string[];
  actions: (keyof typeof actionLabels)[];
};

export default function Tickets() {
  const { resourceId, resourceKind, ticketId } = useLocalSearchParams<{ resourceId?: string; resourceKind?: string; ticketId?: string }>();
  const { t } = useI18n();
  if (ticketId) return idPattern.test(ticketId) ? <TicketDetail key={ticketId} id={ticketId} /> : <EmptyState title={t("common.failed")} />;
  const kind = resourceKind && Object.hasOwn(resourceLabels, resourceKind) ? resourceKind as PermissionKind : "";
  return <TicketList key={`${kind}:${resourceId ?? ""}`} resourceKind={kind} resourceId={resourceId && idPattern.test(resourceId) ? resourceId : undefined} />;
}

function TicketList({ resourceKind, resourceId }: { resourceKind: PermissionKind | ""; resourceId?: string }) {
  const styles = useStyles();
  const { session } = useAuth();
  const { t, locale } = useI18n();
  const router = useRouter();
  const [filters, setFilters] = useState(false);
  const [resource, setResource] = useState<string>(resourceKind);
  const [scope, setScope] = useState(resourceId);
  const [type, setType] = useState("");
  const [states, setStates] = useState<string[]>([]);
  const [mine, setMine] = useState(false);
  const params = new URLSearchParams();
  if (resource) params.set("resourceKind", resource);
  if (scope) params.set("resourceId", scope);
  if (type) params.set("kind", type);
  if (states.length && !mine) params.set("status", states.join(","));
  if (mine) params.set("onlyMine", "true");
  const query = useInfiniteQuery({
    queryKey: ["tickets", session?.origin, params.toString()],
    enabled: !!session,
    staleTime: 0,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => api<{ items: Ticket[]; nextOffset: number | null }>(`/tickets?${params}&offset=${pageParam}`, { session, signal }),
    getNextPageParam: (page) => page.nextOffset ?? undefined,
  });
  const { refetch } = query;
  useFocusEffect(useCallback(() => {
    if (session) void refetch({ cancelRefetch: false });
  }, [refetch, session]));
  const refresh = usePull(refetch);
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  if (!session) return <EmptyState title={t("role.none")} />;
  return (
    <ResourceForm refresh={refresh}>
      <View style={styles.actions}>
        <FormButton mode={mine ? "outlined" : "contained-tonal"} accessibilityState={{ selected: !mine }} onPress={() => setMine(false)}>{t("ticket.all")}</FormButton>
        <FormButton mode={mine ? "contained-tonal" : "outlined"} accessibilityState={{ selected: mine }} onPress={() => setMine(true)}>{t("ticket.mine")}</FormButton>
        <FormButton icon="filter-variant" accessibilityState={{ expanded: filters }} onPress={() => setFilters(!filters)}>{t("search.filters")}</FormButton>
      </View>
      {scope ? <FormButton onPress={() => setScope(undefined)}>{t("ticket.clearResource")}</FormButton> : null}
      {filters ? (
        <FormSection title={t("search.filterTitle")}>
          {!scope ? <FormChoices value={resource} choices={[{ value: "", label: t("ticket.allResources") }, ...Object.entries(resourceLabels).map(([value, label]) => ({ value, label: t(label) }))]} onChange={setResource} /> : null}
          <FormChoices value={type} choices={[{ value: "", label: t("ticket.allTypes") }, ...Object.entries(kindLabels).map(([value, label]) => ({ value, label: t(label) }))]} onChange={setType} />
          {!mine ? statusFilters.map((state) => <FormToggle key={state} label={t(stateLabels[state])} value={states.includes(state)} onChange={(enabled) => setStates((values) => enabled ? [...values, state] : values.filter((item) => item !== state))} />) : null}
        </FormSection>
      ) : null}
      {query.isPending ? <LoadingState label={t("ticket.loading")} /> : null}
      <FormFeedback error={query.error} />
      {query.isError ? <FormButton onPress={() => void query.refetch()}>{t("shell.retry")}</FormButton> : null}
      {!items.length && query.isSuccess ? <EmptyState title={t("ticket.empty")} /> : null}
      {items.map((ticket) => (
        <FormRow key={ticket.id} label={ticket.resource?.title ?? t("ticket.resource")} detail={[
          t(kindLabels[ticket.kind]), t(stateLabels[ticket.status]),
          ticket.role ? roleText(t, ticket.role) : null,
          new Date(ticket.createdAt).toLocaleDateString(htmlLang(locale)),
        ].filter(Boolean).join(" · ")} onPress={() => router.push({ pathname: "/tickets", params: { ticketId: ticket.id } })} />
      ))}
      {query.hasNextPage ? <FormButton disabled={query.isFetchingNextPage} loading={query.isFetchingNextPage} onPress={() => void query.fetchNextPage()}>{t("navigation.more")}</FormButton> : null}
    </ResourceForm>
  );
}

function TicketDetail({ id }: { id: string }) {
  const styles = useStyles();
  const { session } = useAuth();
  const { t, locale } = useI18n();
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [grantRole, setGrantRole] = useState("");
  const [scope, setScope] = useState(true);
  const [copyStatus, setCopyStatus] = useState<"copied" | "manual">();
  const path = `/tickets/${id}`;
  const query = useQuery({
    queryKey: ["tickets", session?.origin, id],
    enabled: !!session,
    staleTime: 0,
    refetchInterval: 15_000,
    queryFn: ({ signal }) => api<Ticket>(path, { session, signal }),
  });
  const ticket = query.data;
  const write = useAccessWrite<Ticket>(ticket?.resourceKind);
  const resource = ticket?.resource;
  const selectedRole = ticket?.approvalRoles.includes(grantRole) ? grantRole : ticket?.approvalRoles.includes(ticket.role ?? "") ? ticket.role! : ticket?.approvalRoles[0];
  const fmt = (time: string) => new Date(time).toLocaleString(htmlLang(locale));
  const link = session ? `${session.origin}/#/tickets/${id}` : "";
  if (!session) return <EmptyState title={t("role.none")} />;
  if (query.isPending) return <LoadingState label={t("ticket.loading")} />;
  if (!ticket || isAccessDenied(query.error)) {
    return <ResourceForm><FormFeedback error={query.error} /><FormButton onPress={() => void query.refetch()}>{t("shell.retry")}</FormButton></ResourceForm>;
  }
  const steps = ticket.operation.grantMode === "direct" ? [t("ticket.submitted"), t("ticket.directGrant"), t("ticket.grantedRole")] : ticket.steps;
  const name = (person: Person | null) => person ? [person.display_name, person.public_id ? `@${person.public_id}` : null].filter(Boolean).join(" · ") : t("ticket.identityHidden");
  const operation = ticket.operation;
  const scopeLabel = t(operation.includeDescendants ? "role.scope.descendants" : "role.scope.node");
  const currentStep = ticket.status === "pending" ? steps[1] : ticket.status === "completed" ? steps[2] : t("ticket.ended");

  return (
    <ResourceForm>
      <FormSection title={resource?.title ?? t("ticket.resource")}>
        <Text variant="titleSmall">{t(kindLabels[ticket.kind])} · {t(stateLabels[ticket.status])}</Text>
        <Text style={styles.muted}>{t("ticket.number", { id })}</Text>
        {resource && idPattern.test(resource.id) && Object.hasOwn(resourceLabels, resource.kind) ? (
          <FormRow label={t("ticket.openResource", { title: resource.title })} onPress={() => {
            const params = { id: resource.id, title: resource.title };
            if (resource.kind === "folder") router.push({ pathname: "/folder/[id]", params: { ...params, rootFolderId: resource.id } });
            else router.push({ pathname: resource.kind === "library" ? "/library/[id]" : "/document/[id]", params });
          }} />
        ) : null}
        <View style={styles.actions}>
          <FormButton onPress={() => { try { Clipboard.setString(link); setCopyStatus("copied"); } catch { setCopyStatus("manual"); } }}>{t("ticket.copyLink")}</FormButton>
          <FormButton onPress={() => void query.refetch()}>{t("admin.refresh")}</FormButton>
        </View>
        {copyStatus === "copied" ? <FormFeedback notice={t("ticket.copied")} /> : copyStatus === "manual" ? <Text selectable>{link}</Text> : null}
        <FormRow label={t("ticket.col.step")} detail={currentStep} />
        <FormRow label={t("ticket.initiator")} detail={name(ticket.initiator)} />
        <FormRow label={t(ticket.kind === "invitation" ? "ticket.invitee" : "ticket.applicant")} detail={name(ticket.subject)} />
        <Text style={styles.muted}>{ticket.processorsHidden ? t("ticket.handlersHidden") : ticket.processors.length ? ticket.processors.map((person) => person.display_name).join(" · ") : t("ticket.noHandler")}</Text>
        {ticket.role ? <FormRow label={t("ticket.requestedRole")} detail={roleText(t, ticket.role)} /> : null}
        {operation.role && (ticket.status === "completed" || ticket.kind === "invitation") ? (
          <FormRow label={t(ticket.status === "completed" ? "ticket.grantedRole" : "ticket.inviteScope")} detail={`${roleText(t, operation.role)} · ${scopeLabel}`} />
        ) : null}
        <FormRow label={t("ticket.resourceKind")} detail={t(resourceLabels[ticket.resourceKind])} />
        <FormRow label={t("ticket.col.created")} detail={fmt(ticket.createdAt)} />
        {ticket.expiresAt ? <FormRow label={t("ticket.expires")} detail={fmt(ticket.expiresAt)} /> : null}
        {ticket.message ? <FormRow label={t(ticket.kind === "invitation" ? "ticket.inviteNote" : "ticket.requestNote")} detail={ticket.message} /> : null}
        <FormFeedback error={query.error} />
      </FormSection>
      {ticket.actions.length ? (
        <FormSection title={t("ticket.stepNote")}>
          {ticket.actions.includes("approve") && selectedRole ? (
            <>
              <Text variant="titleSmall">{t("ticket.grantLabel")}</Text>
              <FormChoices value={selectedRole} choices={ticket.approvalRoles.map((role) => ({ value: role, label: roleText(t, role) }))} disabled={write.isPending} onChange={setGrantRole} />
              <FormToggle label={t("role.scope.descendants")} value={scope} disabled={write.isPending} onChange={setScope} />
            </>
          ) : null}
          {ticket.actions.some((action) => action !== "remind") ? <TextInput mode="outlined" label={t("ticket.stepNote")} accessibilityLabel={t("ticket.stepNote")} placeholder={t("ticket.stepPlaceholder")} value={message} onChangeText={setMessage} maxLength={1000} multiline disabled={write.isPending} /> : null}
          <FormFeedback error={write.error} notice={write.isSuccess && (write.variables?.body as { action?: string })?.action === "remind" ? t("ticket.reminded") : undefined} />
          <View style={styles.actions}>
            {ticket.actions.map((action) => <FormButton
              key={action}
              mode={action === "approve" || action === "accept" ? "contained" : "outlined"}
              disabled={write.isPending || (action === "approve" && !selectedRole)}
              onPress={() => write.mutate({ path: `${path}/actions`, method: "POST", body: { action, message: action === "remind" ? "" : message.trim(), ...(action === "approve" ? { role: selectedRole, includeDescendants: scope } : {}) } }, { onSuccess: () => { if (action !== "remind") setMessage(""); } })}
            >{t(actionLabels[action])}</FormButton>)}
          </View>
        </FormSection>
      ) : write.error ? <FormFeedback error={write.error} /> : null}
      <FormSection title={t("ticket.history")}>
        {steps.length ? <Text style={styles.muted}>{steps.join(" · ")}</Text> : null}
        {ticket.events.map((event) => <FormRow key={event.id} label={t(event.status === "pending" ? "ticket.submitted" : stateLabels[event.status])} detail={[
          fmt(event.createdAt), event.actor?.display_name ?? t("ticket.personHidden"),
          event.operation.role && (event.status === "approved" || event.status === "accepted") ? `${t("ticket.grantedLine", { role: roleText(t, event.operation.role) })} · ${t(event.operation.includeDescendants ? "role.scope.descendants" : "role.scope.node")}` : null,
          event.message,
        ].filter(Boolean).join("\n")} />)}
      </FormSection>
    </ResourceForm>
  );
}

const useStyles = createThemedStyles((colors) => ({
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  muted: { color: colors.secondary },
}));
