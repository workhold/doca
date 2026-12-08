import { createThemedStyles } from "./theme";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { KeyboardAvoidingView, Linking, Modal, Platform, ScrollView, StyleSheet, View } from "react-native";
import { Button, Dialog, IconButton, List, Portal, Text, TextInput } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import type { AIProgress } from "../../../packages/core/src/modules/ai/progress";
import { api } from "./api";
import type { ApprovalOptions, OutgoingTurn } from "./ai-drafts";
import { LoadingState } from "./chrome";
import { useI18n } from "./locale";
import { FormToggle } from "./resource-forms";
import type { Session } from "./session";
import { systemErrorMessage } from "./system-errors";

const approvalActions = [
  ["create", "chat.createActions"],
  ["modify", "chat.updateActions"],
  ["delete", "chat.deleteActions"],
] as const;

export function AiTurnOptions({ session, skills, setSkills, approvals, setApprovals, close }: {
  session: Session | null;
  skills: string[];
  setSkills: (skills: string[]) => void;
  approvals: ApprovalOptions;
  setApprovals: (options: ApprovalOptions) => void;
  close: () => void;
}) {
  const styles = useStyles();
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ["ai-skills", session?.origin],
    enabled: !!session,
    staleTime: 0,
    queryFn: ({ signal }) => api<{ personal: { id: string; name: string; enabled: number }[] }>("/ai/skills", { session, signal }),
  });
  const available = query.data?.personal.filter(({ enabled }) => enabled) ?? [];
  return (
    <Portal>
      <Dialog visible onDismiss={close} style={styles.dialog}>
        <Dialog.Title>{t("chat.personalSkills")}</Dialog.Title>
        <Dialog.ScrollArea>
          <ScrollView style={{ maxHeight: 328 }} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.options}>
            {query.isPending ? <LoadingState label={t("common.loading")} /> : null}
            {query.isError ? <Button onPress={() => void query.refetch()}>{t("shell.retry")}</Button> : null}
            {query.isSuccess && !available.length ? <Text style={styles.hint}>{t("fileManager.noMatches")}</Text> : null}
            {available.map((skill) => (
              <FormToggle key={skill.id} label={skill.name} value={skills.includes(skill.id)} onChange={(on) =>
                setSkills(on ? [...skills, skill.id] : skills.filter((id) => id !== skill.id))
              } disabled={!skills.includes(skill.id) && skills.length >= 20} />
            ))}
            <Text variant="titleSmall" style={styles.heading}>{t("chat.skipApproval")}</Text>
            {approvalActions.map(([key, label]) => (
              <FormToggle key={key} label={t(label)} value={!!approvals[key]} onChange={(on) =>
                setApprovals({ ...approvals, [key]: on })
              } />
            ))}
          </ScrollView>
        </Dialog.ScrollArea>
        <Dialog.Actions><Button onPress={close}>{t("dialog.close")}</Button></Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

export function AiChoice({ question, disabled, answer }: {
  question: NonNullable<AIProgress["questions"]>[number];
  disabled: boolean;
  answer: (answer: string) => void;
}) {
  const styles = useStyles();
  const { t } = useI18n();
  const [choice, setChoice] = useState("");
  const [custom, setCustom] = useState("");
  return (
    <View style={styles.choice}>
      <Text variant="titleSmall">{question.title}</Text>
      <View style={styles.choices}>
        {question.options.map((option, index) => (
          <Button key={index} mode={choice === option ? "contained-tonal" : "outlined"} accessibilityState={{ selected: choice === option, disabled }} disabled={disabled}
            onPress={() => { setChoice(option); setCustom(""); }}>{option}</Button>
        ))}
      </View>
      <TextInput label={t("chat.choiceCustom")} mode="outlined" value={custom} disabled={disabled} maxLength={12000} onChangeText={(value) => { setCustom(value); setChoice(""); }} />
      <Button mode="contained" disabled={disabled || !(custom.trim() || choice)} onPress={() => {
        answer(t("chat.choiceReply", { title: question.title, answer: custom.trim() || choice }));
      }}>{t("login.continue")}</Button>
    </View>
  );
}

export function AiWebSources({ sources }: { sources: AIProgress["sources"] }) {
  const styles = useStyles();
  const { t } = useI18n();
  const links = [...new Map(sources.filter(({ url }) => /^https?:\/\//i.test(url)).map((item) => [item.url, item])).values()];
  if (!links.length) return null;
  return (
    <List.Accordion title={t("chat.webSources", { count: links.length })} titleStyle={styles.linkTitle} style={styles.sources}>
      {links.map(({ title, url }) => <List.Item key={url} title={title || url} accessibilityRole="link" onPress={() => void Linking.openURL(url).catch(() => undefined)} />)}
    </List.Accordion>
  );
}

export function AiPendingTurns({ turns, retry, dismiss, edit, promote, busy }: {
  turns: OutgoingTurn[];
  retry: (id: string) => void;
  dismiss: (id: string) => void;
  edit: (turn: OutgoingTurn) => void;
  promote: (id: string) => void;
  busy: boolean;
}) {
  const styles = useStyles();
  const { t } = useI18n();
  if (!turns.length) return null;
  return (
    <ScrollView style={styles.pending} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
      {turns.map((turn) => (
        <View key={turn.id} style={styles.pendingRow}>
          <View style={styles.pendingCopy}>
            <Text numberOfLines={1} variant="labelLarge">{turn.text}</Text>
            <Text variant="bodySmall" accessibilityLiveRegion="polite" style={turn.error ? styles.error : styles.hint}>
              {turn.error ? systemErrorMessage(turn.error, t) : t(turn.status === "sending" ? "chat.sending" : "chat.sendQueued")}
            </Text>
          </View>
          {turn.status === "failed" ? <IconButton style={styles.queueAction} icon="refresh" accessibilityLabel={t("chat.retrySend")} disabled={busy} onPress={() => retry(turn.id)} /> : null}
          {turn.status !== "sending" ? <>
            <IconButton style={styles.queueAction} icon="arrow-up" accessibilityLabel={t("chat.queueSendNow")} disabled={busy} onPress={() => promote(turn.id)} />
            <IconButton style={styles.queueAction} icon="pencil-outline" accessibilityLabel={t("chat.queueEdit")} disabled={busy || !!turn.retryOf} onPress={() => edit(turn)} />
            <IconButton style={styles.queueAction} icon="close" accessibilityLabel={t("chat.queueWithdraw")} disabled={busy} onPress={() => dismiss(turn.id)} />
          </> : null}
        </View>
      ))}
    </ScrollView>
  );
}

export type QueuedTurnEdit = Pick<OutgoingTurn, "id" | "text" | "attachments" | "references" | "folders">;

export function AiQueueEdit({ turn, change, busy, error, close, save }: {
  turn: QueuedTurnEdit;
  change: (value: QueuedTurnEdit) => void;
  busy: boolean;
  error: string;
  close: () => void;
  save: () => void;
}) {
  const styles = useStyles();
  const { t } = useI18n();
  const inputs = [
    ...turn.attachments.map((file) => ({ key: `file:${file.localId}`, name: file.name, remove: () =>
      change({ ...turn, attachments: turn.attachments.filter((entry) => entry.localId !== file.localId) }),
    })),
    ...turn.references.map((ref) => ({ key: `ref:${ref.resourceId}`, name: ref.label, remove: () =>
      change({ ...turn, references: turn.references.filter((entry) => entry.resourceId !== ref.resourceId) }),
    })),
    ...turn.folders.map((folder) => ({ key: `folder:${folder.id}`, name: folder.name, remove: () =>
      change({ ...turn, folders: turn.folders.filter((entry) => entry.id !== folder.id) }),
    })),
  ];
  return (
    <Modal visible animationType="slide" onRequestClose={() => { if (!busy) close(); }}>
      <SafeAreaView style={styles.editPage}>
        <KeyboardAvoidingView style={styles.editLayout} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <View style={styles.editHeader}>
            <Text variant="titleLarge" accessibilityRole="header">{t("chat.queueEdit")}</Text>
          </View>
          <ScrollView contentContainerStyle={styles.editContent} keyboardShouldPersistTaps="handled">
            <TextInput mode="outlined" multiline style={styles.editField} value={turn.text}
              accessibilityLabel={t("chat.queueEdit")} maxLength={20000} editable={!busy}
              onChangeText={(text) => change({ ...turn, text })} />
            {inputs.map(({ key, name, remove }) => (
              <View key={key} style={styles.editSource}>
                <Text style={styles.pendingCopy} numberOfLines={2}>{name}</Text>
                <IconButton icon="close" accessibilityLabel={`${t("common.delete")} ${name}`} disabled={busy} onPress={remove} />
              </View>
            ))}
            {error ? <Text accessibilityRole="alert" style={styles.error}>{systemErrorMessage(error, t)}</Text> : null}
          </ScrollView>
          <View style={styles.editActions}>
            <Button disabled={busy} onPress={close}>{t("common.cancel")}</Button>
            <Button mode="contained" loading={busy} disabled={busy || !turn.text.trim()} onPress={save}>{t("aiAdmin.save")}</Button>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  dialog: { backgroundColor: colors.card },
  options: { gap: 6 },
  heading: { marginTop: 8 },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  choice: { marginHorizontal: 13, marginBottom: 8, padding: 12, gap: 8, borderRadius: 12, backgroundColor: colors.bg },
  sources: { backgroundColor: colors.bg, paddingVertical: 0 },
  linkTitle: { color: colors.accent, fontSize: 14 },
  hint: { color: colors.secondary },
  error: { color: colors.danger },
  pending: { maxHeight: 110, marginHorizontal: 13, marginBottom: 5 },
  pendingRow: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 8, backgroundColor: colors.bg },
  pendingCopy: { flex: 1 },
  queueAction: { width: 44, height: 44, margin: 0 },
  editPage: { flex: 1, backgroundColor: colors.card },
  editLayout: { flex: 1 },
  editHeader: { padding: 16 },
  editContent: { paddingHorizontal: 16, paddingBottom: 16, gap: 8 },
  editField: { height: 160 },
  editSource: { flexDirection: "row", alignItems: "center", paddingLeft: 8, backgroundColor: colors.bg, borderRadius: 8 },
  editActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "flex-end", padding: 16 },
}));
