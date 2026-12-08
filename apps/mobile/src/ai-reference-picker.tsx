import { createThemedStyles, useMobileColors } from "./theme";
import { QueryClient, useQuery } from "@tanstack/react-query";
import { Check, FileText } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button, Dialog, Portal, Text, TextInput } from "react-native-paper";
import { api, type Resource } from "./api";
import { EmptyState, LoadingState } from "./chrome";
import { useI18n } from "./locale";
import type { Session } from "./session";

export function ReferencePicker({
  session,
  visible,
  selected,
  onSelect,
  onDismiss,
}: {
  session: Session | null;
  visible: boolean;
  selected: ReadonlySet<string>;
  onSelect: (item: Resource) => void;
  onDismiss: () => void;
}) {
  const styles = useStyles();
  const colors = useMobileColors();
  const { t } = useI18n();
  const [input, setInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1 } } }));
  useEffect(() => {
    const timer = setTimeout(() => setKeyword(input.trim()), 250);
    return () => clearTimeout(timer);
  }, [input]);
  const text = new URLSearchParams({ q: keyword, mode: "keyword", scope: keyword ? "all" : "recent" }).toString();
  const query = useQuery({
    queryKey: ["reference-search", session?.origin, text],
    enabled: !!session && visible,
    queryFn: ({ signal }) => api<{ items: Resource[] }>(`/search/documents?${text}`, { session, signal }),
  }, client);
  const documents = query.data?.items.filter((item) => item.kind === "document") ?? [];

  return (
    <Portal>
      <Dialog visible={visible} onDismiss={onDismiss} style={styles.dialog}>
        <Dialog.Title>{t("mobile.ai.pick.document")}</Dialog.Title>
        <Dialog.Content>
          <TextInput
            mode="outlined"
            dense
            value={input}
            onChangeText={setInput}
            label={t("common.search")}
            autoCorrect={false}
            activeOutlineColor={colors.assistant}
          />
        </Dialog.Content>
        <Dialog.ScrollArea style={styles.results}>
          <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 300 }}>
            {query.isPending ? <LoadingState label={t("common.loading")} /> : null}
            {query.isError ? (
              <>
                <Text accessibilityLiveRegion="polite" style={styles.error}>{query.error.message}</Text>
                <Button onPress={() => void query.refetch()}>{t("shell.retry")}</Button>
              </>
            ) : null}
            {!query.isPending && !query.isError && !documents.length ? (
              <EmptyState title={t(keyword ? "search.empty" : "home.emptyRecent")} />
            ) : null}
            {documents.map((document) => {
              const included = selected.has(document.id);
              return (
                <Pressable
                  key={document.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: included }}
                  style={styles.row}
                  onPress={() => onSelect(document)}
                >
                  <FileText size={19} color={colors.assistantInk} />
                  <Text style={styles.title} numberOfLines={2}>{document.title || t("shell.untitled")}</Text>
                  {included ? <Check size={18} color={colors.assistantInk} /> : <View style={{ width: 18 }} />}
                </Pressable>
              );
            })}
          </ScrollView>
        </Dialog.ScrollArea>
        <Dialog.Actions><Button onPress={onDismiss}>{t("dialog.close")}</Button></Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  dialog: { backgroundColor: colors.card },
  results: { paddingHorizontal: 18 },
  row: { minHeight: 50, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 10 },
  title: { color: colors.ink, flex: 1, minWidth: 0 },
  error: { color: colors.danger, paddingTop: 10 },
}));
