import { createThemedStyles, useWebViewAppearance } from "../../src/theme";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useId, useLayoutEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { Button, IconButton, Text } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { api } from "../../src/api";
import { useAuth } from "../../src/auth";

import { DocumentPanel } from "../../src/document-panel";
import { useI18n } from "../../src/locale";
import { mobileEditorScript } from "../../src/mobile-editor-css";
import { accessRoute } from "../../src/permissions/api";

export default function Document() {
  const styles = useStyles();
  const webViewAppearance = useWebViewAppearance();
  const { id, title, find } = useLocalSearchParams<{ id: string; title?: string; find?: string }>();
  const navigation = useNavigation();
  const router = useRouter();
  const { session } = useAuth();
  const { t } = useI18n();
  const [heading, setHeading] = useState(title);
  const [panel, setPanel] = useState(false);
  const [pageFailed, setPageFailed] = useState(false);
  const viewId = useId();
  useLayoutEffect(() => {
    navigation.setOptions({
      title: heading || t("mobile.screen.document"),
      headerShadowVisible: true,
      headerRight: () => (
        <View style={styles.actions}>
          <IconButton icon="creation" size={21} style={styles.action} accessibilityLabel={t("chat.writing")} onPress={() => router.push({ pathname: "/ai/document", params: { resourceId: id } })} />
          <IconButton icon="shield-outline" size={21} style={styles.action} accessibilityLabel={t("shell.access")} onPress={() => router.push(accessRoute({ kind: "document", id }))} />
          <IconButton icon="dots-horizontal" size={21} style={styles.action} accessibilityLabel={t("doc.more")} onPress={() => setPanel(true)} />
        </View>
      ),
    });
  }, [heading, id, navigation, router, styles, t]);
  const ticket = useQuery({
    queryKey: ["webview-ticket", session?.origin, session?.token, id, viewId],
    enabled: !!session && !!id,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: ({ signal }) => api<{ ticket: string }>("/auth/webview-ticket", { session, method: "POST", signal }),
  });
  const origin = session?.origin;
  const code = ticket.data?.ticket;
  const search = find?.trim();
  const source = useMemo(() => origin && code ? {
    uri: `${origin}/#/m/auth?${new URLSearchParams({
      ticket: code,
      to: `/m/r/${id}`,
      ...(search ? { find: search } : {}),
    })}`,
  } : null, [origin, code, id, search]);

  function retry() {
    setPageFailed(false);
    void ticket.refetch();
  }

  if (!session) return null;
  return (
    <SafeAreaView edges={["left", "right", "bottom"]} style={styles.page}>
      {ticket.isFetching ? <Text style={styles.status}>正在打开文档…</Text> :
        ticket.isError || pageFailed || !source ? <View style={styles.status}>
          <Text accessibilityRole="alert">{ticket.error instanceof Error ? ticket.error.message : t("navigation.openFailed")}</Text>
          <Button onPress={retry}>{t("shell.retry")}</Button>
        </View> : <WebView
        key={code}
        style={styles.webview}
        source={source}
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
        setSupportMultipleWindows={false}
        injectedJavaScriptBeforeContentLoaded={webViewAppearance ? webViewAppearance + mobileEditorScript : mobileEditorScript}
        injectedJavaScript={mobileEditorScript}
        onError={() => setPageFailed(true)}
        onContentProcessDidTerminate={() => setPageFailed(true)}
        onRenderProcessGone={() => setPageFailed(true)}
        onMessage={(event) => {
          try {
            const message = JSON.parse(event.nativeEvent.data) as { type?: string; title?: string };
            if (message.type === "document" && message.title) setHeading(message.title);
          } catch {
            // Editor pages can post unrelated messages.
          }
        }}
      />}
      {panel && <DocumentPanel
        id={id}
        close={() => setPanel(false)}
        onRename={setHeading}
        openWorkspace={() => {
          setPanel(false);
          router.push({ pathname: "/web-workspace", params: { path: `/r/${id}` } });
        }}
      />}
    </SafeAreaView>
  );
}

const useStyles = createThemedStyles((colors, viewColor) => ({
  page: { flex: 1, backgroundColor: colors.card },
  webview: { flex: 1, backgroundColor: viewColor("#ffffff", "bg") },
  status: { margin: 24 },
  actions: { flexDirection: "row", alignItems: "center" },
  action: { width: 44, height: 44, margin: 0 },
}));
