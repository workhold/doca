import { createThemedStyles, useMobileColors } from "./theme";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet } from "react-native";
import { Button, Dialog, Portal, Text, TextInput } from "react-native-paper";
import { forgetAiDraft } from "./ai-drafts";
import { getAiSession, setAiSession } from "./ai-session";
import { api, ApiError } from "./api";

import { useI18n } from "./locale";
import type { Session } from "./session";

export type AiSessionRow = {
  id: string;
  title: string;
  archived?: number;
  source?: "doca" | "browser_assistant";
  running?: boolean;
  awaitingApproval?: boolean;
  executionFailed?: boolean;
  restricted?: boolean;
};

export function AiSessionActions({ item, session, close, onChange, preferences }: {
  item: AiSessionRow;
  session: Session;
  close: () => void;
  onChange?: (action: "rename" | "archive" | "restore" | "delete") => void;
  preferences?: boolean;
}) {
  const styles = useStyles();
  const colors = useMobileColors();
  const { t } = useI18n();
  const client = useQueryClient();
  const router = useRouter();
  const [view, setView] = useState<"actions" | "rename" | "delete">("actions");
  const [title, setTitle] = useState(item.title);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(!!(item.running || item.awaitingApproval));
  const [error, setError] = useState("");
  const operation = useRef(false);
  const path = `/ai/sessions/${item.id}`;

  async function run(action: "rename" | "archive" | "restore" | "delete" | "stop") {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError("");
    try {
      if (action === "stop") {
        const detail = await api<{ jobs: { id: string; status: string }[] }>(path, { session });
        await Promise.all(detail.jobs.filter((job) => ["queued", "running", "awaiting_approval", "awaiting_dependency"].includes(job.status))
          .map((job) => api(`/ai/jobs/${job.id}/cancel`, { method: "POST", session })));
        setActive(false);
        setError(t("chat.deleteStopRequested"));
        return;
      }
      if (action === "delete") {
        await api(path, { method: "DELETE", session });
        void forgetAiDraft(session, item.id).catch(() => undefined);
      } else {
        await api(path, {
          method: "PATCH", session,
          body: action === "rename" ? { title: title.trim() } : { archived: action === "archive" },
        });
      }
      await Promise.all([
        client.invalidateQueries({ queryKey: ["ai-sessions", session.origin] }),
        client.invalidateQueries({ queryKey: ["ai-archived", session.origin] }),
        client.invalidateQueries({ queryKey: ["ai-session", session.origin, item.id] }),
        ...(action === "delete" ? [client.invalidateQueries({ queryKey: ["files", session.origin] })] : []),
      ]);
      if ((action === "archive" || action === "delete") && getAiSession() === item.id) setAiSession(null);
      onChange?.(action);
      close();
    } catch (reason) {
      if (action === "delete" && reason instanceof ApiError && reason.status === 409) setActive(true);
      setError(reason instanceof Error ? reason.message : t("common.failed"));
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  return (
    <Portal>
      <Dialog visible dismissable={!busy} onDismiss={close} style={styles.dialog}>
        <Dialog.Title>{view === "rename" ? t("chat.rename") : view === "delete" ? t("chat.deleteConfirm") : item.title || t("chat.session")}</Dialog.Title>
        <Dialog.Content>
          {view === "actions" ? (
            <>
              {!item.restricted ? (
                <>
                  <Button disabled={busy} onPress={() => setView("rename")}>{t("chat.rename")}</Button>
                  <Button disabled={busy} onPress={() => {
                    close();
                    router.push({ pathname: "/folder/[id]", params: { id: `ai-session:${item.id}`, parentType: "system", title: item.title } });
                  }}>{t("chat.sessionFiles")}</Button>
                  <Button disabled={busy} onPress={() => {
                    close();
                    router.push({ pathname: "/web-workspace", params: { path: `/ai?${new URLSearchParams({ session: item.id })}` } });
                  }}>{t("mobile.webWorkspace")}</Button>
                </>
              ) : null}
              <Button disabled={busy} onPress={() => void run(item.archived ? "restore" : "archive")}>{t(item.archived ? "chat.restore" : "chat.archive")}</Button>
              {preferences ? <Button disabled={busy} onPress={() => { close(); router.push("/ai/settings"); }}>{t("chat.preferences")}</Button> : null}
              <Button disabled={busy} textColor={colors.danger} onPress={() => setView("delete")}>{t("chat.delete")}</Button>
            </>
          ) : view === "rename" ? (
            <TextInput
              label={t("chat.sessionName")}
              accessibilityLabel={t("chat.sessionName")}
              mode="outlined"
              value={title}
              onChangeText={setTitle}
              maxLength={100}
              editable={!busy}
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={() => { if (title.trim()) void run("rename"); }}
            />
          ) : (
            <>
              <Text>{t("chat.deleteHelp")}</Text>
              {active ? (
                <>
                  <Text>{t("chat.deleteStopHelp")}</Text>
                  <Button disabled={busy} onPress={() => void run("stop")}>{t("chat.stop")}</Button>
                </>
              ) : null}
            </>
          )}
          {error ? <Text accessibilityLiveRegion="polite" style={styles.feedback}>{error}</Text> : null}
        </Dialog.Content>
        <Dialog.Actions>
          <Button disabled={busy} onPress={close}>{t(view === "actions" ? "dialog.close" : "common.cancel")}</Button>
          {view === "rename" ? <Button mode="contained" loading={busy} disabled={busy || !title.trim()} onPress={() => void run("rename")}>{t("aiAdmin.save")}</Button> : null}
          {view === "delete" ? <Button textColor={colors.danger} loading={busy} disabled={busy || active} onPress={() => void run("delete")}>{t("common.delete")}</Button> : null}
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  dialog: { backgroundColor: colors.card },
  feedback: { marginTop: 8, color: colors.danger },
}));
