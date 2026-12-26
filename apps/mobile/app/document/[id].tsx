import { createThemedStyles, useWebViewAppearance } from "../../src/theme";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Platform, View } from "react-native";
import { Button, IconButton, Text } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { api } from "../../src/api";
import { useAuth } from "../../src/auth";

import { DocumentPanel } from "../../src/document-panel";
import { useI18n } from "../../src/locale";
import { mobileEditorScript, phoneAIButtonScript, phoneBetasScript, phoneKeyboardInset } from "../../src/mobile-editor-css";
import { usePhoneBetas } from "../../src/use-phone-betas";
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
  const [documentFormat, setDocumentFormat] = useState<{ id: string; format?: string }>();
  const [webViewBottom, setWebViewBottom] = useState(0);
  const [keyboardTop, setKeyboardTop] = useState<number>();
  const webView = useRef<WebView>(null);
  const phone = usePhoneBetas();
  const flagsScript = phoneBetasScript(phone.flags);
  const layoutScript = mobileEditorScript + flagsScript;
  const format = documentFormat?.id === id ? documentFormat.format : undefined;
  const openAI = phoneAIButtonScript(format, phone.flags.ai);
  const waitingForFormat = phone.loading || (phone.flags.ai && !format);
  const avoidKeyboard = Platform.OS === "android" && format === "rich_text";
  useEffect(() => {
    if (!avoidKeyboard) return;
    // Edge-to-edge Android can overlay the IME without shrinking visualViewport.
    setKeyboardTop(Keyboard.metrics()?.screenY);
    const show = Keyboard.addListener("keyboardDidShow", e => setKeyboardTop(e.endCoordinates.screenY));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardTop(undefined));
    return () => { show.remove(); hide.remove(); };
  }, [avoidKeyboard]);
  useEffect(() => {
    // The settings screen can be pushed over a mounted document.
    webView.current?.injectJavaScript(flagsScript);
  }, [flagsScript]);
  const viewId = useId();
  useLayoutEffect(() => {
    navigation.setOptions({
      title: heading || t("mobile.screen.document"),
      headerShadowVisible: true,
      headerRight: () => (
        <View style={styles.actions}>
          <IconButton icon="creation" size={21} style={styles.action} accessibilityLabel={t("chat.writing")}
            disabled={waitingForFormat}
            onPress={() => {
              if (openAI && webView.current) webView.current.injectJavaScript(openAI);
              else router.push({ pathname: "/ai/document", params: { resourceId: id } });
            }}
          />
          <IconButton icon="shield-outline" size={21} style={styles.action} accessibilityLabel={t("shell.access")} onPress={() => router.push(accessRoute({ kind: "document", id }))} />
          <IconButton icon="dots-horizontal" size={21} style={styles.action} accessibilityLabel={t("doc.more")} onPress={() => setPanel(true)} />
        </View>
      ),
    });
  }, [heading, id, navigation, openAI, router, styles, t, waitingForFormat]);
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
      {ticket.isFetching || phone.loading ? <Text style={styles.status}>{t("common.loading")}</Text> :
        ticket.isError || pageFailed || !source ? <View style={styles.status}>
          <Text accessibilityRole="alert">{ticket.error instanceof Error ? ticket.error.message : t("navigation.openFailed")}</Text>
          <Button onPress={retry}>{t("shell.retry")}</Button>
        </View> : (
        // Measure the outer frame so that shrinking the WebView cannot change the measurement.
        <View
          style={[styles.webview, avoidKeyboard && { paddingBottom: phoneKeyboardInset(webViewBottom, keyboardTop) }]}
          onLayout={event => event.target.measure((_x, _y, _width, height, _left, top) => setWebViewBottom(top + height))}
        >
          <WebView
            key={code}
            ref={webView}
            style={styles.webview}
            source={source}
            automaticallyAdjustContentInsets={false}
            contentInsetAdjustmentBehavior="never"
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            setSupportMultipleWindows={false}
            injectedJavaScriptBeforeContentLoaded={(webViewAppearance ?? "") + layoutScript}
            injectedJavaScript={layoutScript}
            onError={() => setPageFailed(true)}
            onContentProcessDidTerminate={() => setPageFailed(true)}
            onRenderProcessGone={() => setPageFailed(true)}
            onMessage={(event) => {
              try {
                const message = JSON.parse(event.nativeEvent.data) as { type?: string; title?: string; format?: string };
                if (message.type === "document") {
                  if (message.title) setHeading(message.title);
                  setDocumentFormat({ id, format: message.format });
                }
              } catch {
                // Editor pages can post unrelated messages.
              }
            }}
          />
        </View>
      )}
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
