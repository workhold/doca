import { createThemedStyles } from "../../src/theme";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button, Dialog, List, Portal, Text } from "react-native-paper";
import { Conversation } from "./[id]";
import { availableChatModel, type ChatModelOptions } from "../../src/ai-model";
import type { AiSessionRow } from "../../src/ai-session-actions";
import { api } from "../../src/api";
import { useAuth } from "../../src/auth";
import { LoadingState } from "../../src/chrome";
import { useI18n } from "../../src/locale";
import { ResourceForm } from "../../src/resource-forms";

type DocumentSession = AiSessionRow & { resource_ids: string; updated_at: string };

export default function DocumentAssistant() {
  const styles = useStyles();
  const { resourceId } = useLocalSearchParams<{ resourceId: string }>();
  const client = useQueryClient();
  const { session } = useAuth();
  const { t } = useI18n();
  const [selected, setSelected] = useState<{ resourceId: string; id: string }>();
  const [history, setHistory] = useState(false);
  const [creating, setCreating] = useState(false);
  const createPending = useRef(false);
  const [error, setError] = useState("");
  const sessions = useQuery({
    queryKey: ["ai-sessions", session?.origin, resourceId],
    enabled: !!session && !!resourceId,
    queryFn: async ({ signal }) => {
      const [related, active] = await Promise.all([
        api<DocumentSession[]>(`/ai/sessions?archived=false&resourceId=${encodeURIComponent(resourceId)}`, { session, signal }),
        api<DocumentSession[]>("/ai/sessions?archived=false", { session, signal }),
      ]);
      // The scoped list contains resources used during a run. Include sessions
      // opened with this document as context before the model has used a tool.
      const bound = active.filter((item) => {
        if (item.restricted) return false;
        const resourceIds: unknown = JSON.parse(item.resource_ids);
        return Array.isArray(resourceIds) && resourceIds.includes(resourceId);
      });
      return [...new Map([...related, ...bound].map((item) => [item.id, item])).values()]
        .sort((left, right) => right.updated_at.localeCompare(left.updated_at));
    },
  });
  const available = sessions.data?.filter((item) => !item.restricted) ?? [];
  const defaultId = available[0]?.id;
  const picked = selected?.resourceId === resourceId ? selected?.id : defaultId;
  useEffect(() => {
    if (resourceId && defaultId && selected?.resourceId !== resourceId) setSelected({ resourceId, id: defaultId });
  }, [defaultId, resourceId, selected?.resourceId]);

  async function create() {
    if (!session || !resourceId || createPending.current) return;
    createPending.current = true;
    setCreating(true);
    setError("");
    try {
      const model = availableChatModel(await api<ChatModelOptions>("/ai/options", { session }));
      if (!model) throw new Error(t("chat.noModel"));
      const item = await api<AiSessionRow>("/ai/sessions", { session, body: { title: t("chat.newChat"), modelId: model.id, resourceIds: [resourceId] } });
      setSelected({ resourceId, id: item.id });
      setHistory(false);
      void client.invalidateQueries({ queryKey: ["ai-sessions", session.origin] });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("common.failed"));
    } finally {
      createPending.current = false;
      setCreating(false);
    }
  }

  if (sessions.isLoading) return <LoadingState label={t("common.loading")} />;
  if (!picked) return (
    <ResourceForm>
      <Stack.Screen options={{ title: t("chat.writing"), headerRight: () => null }} />
      {sessions.isError ? <Text accessibilityRole="alert">{sessions.error.message}</Text> : <Text>{t("chat.historyEmpty")}</Text>}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {sessions.isError ? <Button onPress={() => void sessions.refetch()}>{t("shell.retry")}</Button> :
        <Button mode="contained" loading={creating} disabled={creating} onPress={() => void create()}>{t("chat.newChat")}</Button>}
    </ResourceForm>
  );
  return (
    <View style={styles.page}>
      <Conversation key={picked} sessionId={picked} resourceId={resourceId} onNew={() => void create()} onHistory={() => setHistory(true)} />
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <Portal>
        <Dialog visible={history} onDismiss={() => setHistory(false)}>
          <Dialog.Title>{t("chat.history")}</Dialog.Title>
          <Dialog.ScrollArea style={styles.history}>
            <ResourceForm>
              {available.map((item) => (
                <List.Item key={item.id} title={item.title || t("chat.newChat")} accessibilityState={{ selected: picked === item.id }}
                  onPress={() => { setSelected({ resourceId, id: item.id }); setHistory(false); }} />
              ))}
            </ResourceForm>
          </Dialog.ScrollArea>
          <Dialog.Actions>
            <Button disabled={creating} loading={creating} onPress={() => void create()}>{t("chat.newChat")}</Button>
            <Button onPress={() => setHistory(false)}>{t("dialog.close")}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  page: { flex: 1, backgroundColor: colors.card },
  history: { height: 280 },
  error: { color: colors.danger, padding: 8 },
}));
