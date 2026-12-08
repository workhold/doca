import { createThemedStyles } from "../src/theme";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { Button, Text, TextInput } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../src/api";
import { useAuth } from "../src/auth";

import { parseDocumentLink } from "../src/document-link";
import { useI18n } from "../src/locale";
import { refreshAccess, roleText } from "../src/permissions/api";

type SharedResource = { id: string; kind: "document" | "library" };
type SharePreview = (SharedResource & { title?: string } | { id: string; name: string }) & ({ pending?: false } | { pending: true; role: string });
type Share = { kind: "resource" | "folder"; token: string };

export default function OpenLink() {
  const styles = useStyles();
  const router = useRouter();
  const { share, folderShare } = useLocalSearchParams<{ share?: string; folderShare?: string }>();
  const { session } = useAuth();
  const client = useQueryClient();
  const { t } = useI18n();
  const { bottom } = useSafeAreaInsets();
  const [value, setValue] = useState("");
  const [selection, setSelection] = useState<Share | null>(() => {
    const token = folderShare ?? share;
    return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? { kind: folderShare ? "folder" : "resource", token } : null;
  });
  const [error, setError] = useState("");
  const [accepting, setAccepting] = useState(false);
  const result = useQuery({
    queryKey: ["share-preview", session?.origin, selection?.kind, selection?.token],
    enabled: !!session && !!selection,
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) => api<SharePreview>(selection?.kind === "folder" ? "/files/share/redeem" : "/share/redeem", { session, signal, body: { token: selection?.token, accept: false } }),
  });
  const resource = result.data;
  const openShared = useCallback((item: SharePreview) => {
    if ("name" in item) {
      if (session) void refreshAccess(client, session.origin, "folder");
      router.replace({ pathname: "/folder/[id]", params: { id: item.id, rootFolderId: item.id, title: item.name } });
    } else {
      if (session) void refreshAccess(client, session.origin, item.kind);
      router.replace({ pathname: item.kind === "library" ? "/library/[id]" : "/document/[id]", params: { id: item.id } });
    }
  }, [client, router, session]);
  useEffect(() => {
    if (selection && resource && !resource.pending) openShared(resource);
  }, [openShared, resource, selection]);

  function open() {
    if (!session || !value.trim()) return;
    const link = parseDocumentLink(value, session.origin);
    setError("");
    if (link.type === "document") {
      router.replace({ pathname: "/document/[id]", params: { id: link.id, ...(link.find ? { find: link.find } : {}) } });
    } else if (link.type === "share" || link.type === "folder-share") {
      setSelection({ kind: link.type === "folder-share" ? "folder" : "resource", token: link.token });
    } else if (link.type === "ticket") {
      router.replace({ pathname: "/tickets", params: { ticketId: link.id } });
    } else {
      setError(t(link.type === "otherServer" ? "mobile.link.otherServer" : "mobile.link.invalid"));
    }
  }

  async function accept() {
    if (!session || !selection || accepting) return;
    setAccepting(true);
    setError("");
    try {
      const shared = await api<SharePreview>(selection.kind === "folder" ? "/files/share/redeem" : "/share/redeem", { session, body: { token: selection.token, accept: true } });
      openShared(shared);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("common.failed"));
    } finally {
      setAccepting(false);
    }
  }

  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.page} contentContainerStyle={[styles.content, { paddingBottom: bottom + 20 }]}>
      <Stack.Screen options={{ title: t("mobile.link.title") }} />
      {!selection ? (
        <>
          <TextInput
            mode="outlined"
            label={t("mobile.link.paste")}
            accessibilityLabel={t("mobile.link.paste")}
            value={value}
            onChangeText={setValue}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            onSubmitEditing={open}
          />
          <Button mode="contained" contentStyle={styles.button} disabled={!value.trim()} onPress={open}>{t("common.open")}</Button>
        </>
      ) : resource?.pending ? (
        <>
          <Text variant="titleLarge">{t("shell.inviteTitle")}</Text>
          <Text>{t("shell.inviteBody", { title: "name" in resource ? resource.name : resource.title ?? "", role: roleText(t, resource.role), kind: t("name" in resource ? "nav.sharedFiles" : resource.kind === "library" ? "shell.inviteKind.library" : "shell.inviteKind.document") })}</Text>
          <Text style={styles.hint}>{t("shell.inviteHint")}</Text>
          <Button mode="contained" contentStyle={styles.button} onPress={() => void accept()} disabled={accepting} loading={accepting}>{t("shell.inviteAccept")}</Button>
          <Button contentStyle={styles.button} onPress={() => router.back()} disabled={accepting}>{t("shell.inviteLater")}</Button>
        </>
      ) : result.isError ? (
        <>
          <Text accessibilityLiveRegion="polite" style={styles.error}>{result.error.message}</Text>
          <Button contentStyle={styles.button} onPress={() => setSelection(null)}>{t("common.cancel")}</Button>
        </>
      ) : <Text accessibilityLiveRegion="polite">{t("common.loading")}</Text>}
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
    </ScrollView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: 20, paddingTop: 18, gap: 12 },
  button: { minHeight: 48 },
  hint: { color: colors.secondary },
  error: { color: colors.danger },
}));
