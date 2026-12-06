import { useQuery } from "@tanstack/react-query";
import * as FS from "expo-file-system";
import { Image } from "expo-image";
import { Modal, ScrollView, StyleSheet, View } from "react-native";
import { Button, Text } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "./api";
import { colors, LoadingState } from "./chrome";
import { useI18n } from "./locale";
import type { Session } from "./session";

export type AiPreviewTarget =
  | { kind: "reference"; id: string; name: string }
  | { kind: "assets" | "files/items"; id: string; name: string; mime?: string };

const textLimit = 256 * 1024;
type PreviewContent = { name: string; text?: string; image?: string };

function paragraphText(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  if (Array.isArray(value)) return value.map(paragraphText).join("\n");
  if ("text" in value && typeof value.text === "string") return value.text;
  if ("children" in value && Array.isArray(value.children)) return value.children.map(paragraphText).join("");
  return "";
}

async function loadPreview(session: Session, target: AiPreviewTarget, signal: AbortSignal): Promise<PreviewContent> {
  const id = encodeURIComponent(target.id);
  if (target.kind === "reference") {
    const data = await api<{ resource: { title: string }; value?: unknown; markdown?: string }>(`/ai/resources/${id}/preview`, { session, signal });
    return { name: data.resource.title, text: (data.markdown ?? paragraphText(data.value)).slice(0, textLimit) };
  }
  const base = `${session.origin}/api/v1/${target.kind}/${id}/content`;
  const mime = target.mime || (target.kind === "files/items" ? (await api<{ mime: string }>(`/files/items/${id}/info`, { session, signal })).mime : "");
  if (mime.startsWith("image/")) return { name: target.name, image: base };
  if (!mime.startsWith("text/") && !["application/json", "application/xml"].includes(mime)) return { name: target.name };
  if (!FS.cacheDirectory) throw new Error("file_read_failed");
  const temporary = `${FS.cacheDirectory}ai-preview-${id}-${Date.now()}.txt`;
  try {
    const result = await FS.downloadAsync(base, temporary, { headers: { Authorization: `Bearer ${session.token}` } });
    if (result.status !== 200) throw new Error("file_read_failed");
    signal.throwIfAborted();
    const info = await FS.getInfoAsync(temporary);
    const text = info.exists && !info.isDirectory && info.size <= textLimit ? await FS.readAsStringAsync(temporary) : undefined;
    return { name: target.name, text };
  } finally {
    await FS.deleteAsync(temporary, { idempotent: true }).catch(() => undefined);
  }
}

export function AiPreview({ session, target, close, open, workspace }: {
  session: Session;
  target: AiPreviewTarget;
  close: () => void;
  open: () => void;
  workspace: () => void;
}) {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ["ai-preview", session.origin, session.token, target.kind, target.id],
    queryFn: ({ signal }) => loadPreview(session, target, signal),
    gcTime: 0,
  });
  return (
    <Modal visible animationType="slide" onRequestClose={close}>
      <SafeAreaView style={styles.page}>
        <View style={styles.header}>
          <Text variant="titleLarge" numberOfLines={2} style={styles.title}>{query.data?.name || target.name}</Text>
          <Button onPress={close}>{t("dialog.close")}</Button>
        </View>
        {query.isPending ? <LoadingState label={t("common.loading")} /> : query.isError ? (
          <View style={styles.empty}>
            <Text accessibilityRole="alert">{t("fileManager.readFailed")}</Text>
            <Button onPress={() => void query.refetch()}>{t("shell.retry")}</Button>
          </View>
        ) : query.data.image ? (
          <Image style={styles.image} contentFit="contain" cachePolicy="none"
            source={{ uri: query.data.image, headers: { Authorization: `Bearer ${session.token}` } }} />
        ) : (
          <ScrollView contentContainerStyle={styles.empty}>
            <Text selectable>{query.data.text || t(target.kind === "reference" ? "chat.viewSaved" : "mobile.files.externalPreview")}</Text>
          </ScrollView>
        )}
        <View style={styles.actions}>
          <Button mode="outlined" onPress={workspace}>{t("mobile.webWorkspace")}</Button>
          <Button mode="contained" onPress={open}>{t(target.kind === "reference" ? "chat.viewSaved" : "mobile.files.openWith")}</Button>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.card },
  header: { flexDirection: "row", alignItems: "center", gap: 8, padding: 16 },
  title: { flex: 1, color: colors.ink },
  empty: { padding: 16, gap: 8 },
  image: { flex: 1 },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8, padding: 16, marginTop: "auto" },
});
