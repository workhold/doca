import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useNavigation } from "expo-router";
import { useLayoutEffect, useState } from "react";
import { StyleSheet } from "react-native";
import { IconButton, Text } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { api } from "../../src/api";
import { useAuth } from "../../src/auth";
import { colors } from "../../src/chrome";
import { DocumentPanel } from "../../src/document-panel";
import { useI18n } from "../../src/locale";
import { mobileEditorScript } from "../../src/mobile-editor-css";

export default function Document() {
  const { id, title, find } = useLocalSearchParams<{ id: string; title?: string; find?: string }>();
  const navigation = useNavigation();
  const { session } = useAuth();
  const { t } = useI18n();
  const [heading, setHeading] = useState(title);
  const [panel, setPanel] = useState(false);
  useLayoutEffect(() => {
    navigation.setOptions({
      title: heading || t("mobile.screen.document"),
      headerShadowVisible: true,
      headerRight: () => <IconButton icon="dots-horizontal" accessibilityLabel={t("doc.more")} onPress={() => setPanel(true)} />,
    });
  }, [heading, navigation, t]);
  const ticket = useQuery({
    queryKey: ["webview-ticket", session?.origin, id],
    enabled: !!session && !!id,
    staleTime: 0,
    gcTime: 0,
    queryFn: () => api<{ ticket: string }>("/auth/webview-ticket", { method: "POST" }),
  });
  if (!session) return null;
  if (ticket.isLoading) return <Text style={styles.status}>正在打开文档…</Text>;
  if (ticket.isError || !ticket.data) {
    return (
      <Text style={styles.status}>
        {ticket.error instanceof Error ? ticket.error.message : "无法打开文档"}
      </Text>
    );
  }
  const url = `${session.origin}/#/m/auth?${new URLSearchParams({
    ticket: ticket.data.ticket,
    to: `/m/r/${id}`,
    ...(find?.trim() ? { find: find.trim() } : {}),
  })}`;
  return (
    <SafeAreaView edges={["left", "right", "bottom"]} style={styles.page}>
      <WebView
        style={styles.webview}
        source={{ uri: url }}
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
        setSupportMultipleWindows={false}
        injectedJavaScriptBeforeContentLoaded={mobileEditorScript}
        injectedJavaScript={mobileEditorScript}
        onMessage={(event) => {
          try {
            const message = JSON.parse(event.nativeEvent.data) as { type?: string; title?: string };
            if (message.type === "document" && message.title) setHeading(message.title);
          } catch {
            // Editor pages can post unrelated messages.
          }
        }}
      />
      <DocumentPanel id={id} visible={panel} close={() => setPanel(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.card },
  webview: { flex: 1 },
  status: { margin: 24 },
});
