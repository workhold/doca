import { createThemedStyles, useWebViewAppearance } from "../src/theme";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Redirect, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { BackHandler, Linking, Platform, View } from "react-native";
import { IconButton } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { mobileWorkspacePath } from "../../../packages/core/src/modules/mobile/workspace-path";
import { api } from "../src/api";
import { useAuth } from "../src/auth";
import { EmptyState, LoadingState } from "../src/chrome";
import { useI18n } from "../src/locale";
import { FormButton, FormFeedback, ResourceForm } from "../src/resource-forms";
import type { Session } from "../src/session";

function httpUrl(value: string) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export default function WebWorkspace() {
  const { session, ready } = useAuth();
  const { path } = useLocalSearchParams<{ path?: string }>();
  const { t } = useI18n();
  if (!ready) return <LoadingState label={t("common.loading")} />;
  if (!session) return <Redirect href="/login" />;
  const target = mobileWorkspacePath(path ?? "/home");
  const base = httpUrl(`${session.origin}/`);
  if (!target || !base) return <EmptyState title={t("navigation.unavailable")} />;
  return <WorkspaceView key={`${session.origin}:${session.token}:${target}`} base={base} session={session} target={target} />;
}

function WorkspaceView({ base, session, target }: { base: URL; session: Session; target: string }) {
  const styles = useStyles();
  const webViewAppearance = useWebViewAppearance();
  const { t } = useI18n();
  const client = useQueryClient();
  const webview = useRef<WebView>(null);
  const current = useRef({ path: target, canGoBack: false });
  const [problem, setProblem] = useState<Error>();
  const [browserError, setBrowserError] = useState<Error>();
  const viewId = useId();
  const query = useQuery({
    queryKey: ["workspace-webview-ticket", session.origin, session.token, target, viewId],
    queryFn: async ({ signal }) => ({
      ...(await api<{ ticket: string }>("/auth/webview-ticket", { session, signal, method: "POST" })),
      path: current.current.path,
    }),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnReconnect: false,
    retry: false,
  });

  useFocusEffect(useCallback(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!current.current.canGoBack || !webview.current) return false;
      webview.current.goBack();
      return true;
    });
    return () => back.remove();
  }, []));
  useEffect(() => () => {
    void client.invalidateQueries({ predicate: ({ queryKey }) =>
      queryKey[1] === session.origin && queryKey[0] !== "workspace-webview-ticket" && queryKey[0] !== "webview-ticket" && queryKey[0] !== "plugin-ticket",
    });
  }, [client, session.origin]);

  function retry() {
    setProblem(undefined);
    setBrowserError(undefined);
    current.current.canGoBack = false;
    void query.refetch();
  }

  function openBrowser(url: URL) {
    setBrowserError(undefined);
    void Linking.openURL(url.href).catch(() => setBrowserError(new Error(t("navigation.openFailed"))));
  }

  function browseCurrent() {
    const url = new URL(base.href);
    url.hash = current.current.path;
    openBrowser(url);
  }

  const source = useMemo(() => {
    if (!query.data) return null;
    const url = new URL(base.href);
    url.searchParams.set("layout", "compact");
    url.hash = `/m/workspace-auth?${new URLSearchParams({ ticket: query.data.ticket, to: query.data.path })}`;
    return { uri: url.href };
  }, [base.href, query.data]);

  const error = problem ?? query.error;
  return (
    <SafeAreaView style={styles.page} edges={["left", "right", "bottom"]}>
      <Stack.Screen options={{
        title: t("mobile.webWorkspace"),
        headerRight: () => <View style={styles.actions}>
          <IconButton icon="refresh" style={styles.action} accessibilityLabel={t("shell.retry")} disabled={query.isFetching} onPress={retry} />
          <IconButton icon="open-in-new" style={styles.action} accessibilityLabel={t("navigation.openInBrowser")} onPress={browseCurrent} />
        </View>,
      }} />
      {browserError ? <View style={styles.notice}><FormFeedback error={browserError} /></View> : null}
      {query.isFetching ? <LoadingState label={t("shell.connecting")} /> : error || !query.data || !source ? (
        <ResourceForm>
          <FormFeedback error={error ?? new Error(t("navigation.openFailed"))} />
          <FormButton onPress={retry}>{t("shell.retry")}</FormButton>
        </ResourceForm>
      ) : (
        <WebView
          key={query.data.ticket}
          ref={webview}
          style={styles.webview}
          source={source}
          injectedJavaScriptBeforeContentLoaded={webViewAppearance}
          incognito={Platform.OS === "ios"}
          cacheEnabled={false}
          sharedCookiesEnabled={false}
          thirdPartyCookiesEnabled={false}
          allowFileAccess={false}
          javaScriptCanOpenWindowsAutomatically={false}
          originWhitelist={["*"]}
          automaticallyAdjustContentInsets={false}
          contentInsetAdjustmentBehavior="never"
          onShouldStartLoadWithRequest={({ url, navigationType }) => {
            const next = httpUrl(url);
            if (next?.origin === base.origin) return !next.hash.startsWith("#/m/") || next.href === source.uri;
            if (next && navigationType === "click") openBrowser(next);
            return false;
          }}
          onOpenWindow={({ nativeEvent: { targetUrl } }) => {
            const next = httpUrl(targetUrl);
            if (!next || next.hash.startsWith("#/m/")) return;
            if (next.origin === base.origin) {
              webview.current?.injectJavaScript(`location.assign(${JSON.stringify(next.href)});true;`);
            } else openBrowser(next);
          }}
          onNavigationStateChange={({ url, canGoBack }) => {
            const next = httpUrl(url);
            const path = next?.origin === base.origin ? mobileWorkspacePath(next.hash.slice(1)) : null;
            if (path) current.current = { path, canGoBack };
          }}
          onError={() => setProblem(new Error(t("navigation.openFailed")))}
          onHttpError={() => setProblem(new Error(t("navigation.openFailed")))}
          onContentProcessDidTerminate={() => setProblem(new Error(t("navigation.openFailed")))}
          onRenderProcessGone={() => setProblem(new Error(t("navigation.openFailed")))}
        />
      )}
    </SafeAreaView>
  );
}

const useStyles = createThemedStyles((colors, viewColor) => ({
  page: { flex: 1, backgroundColor: colors.card },
  webview: { backgroundColor: viewColor("#ffffff", "bg") },
  actions: { flexDirection: "row", alignItems: "center" },
  action: { width: 48, height: 48, margin: 0 },
  notice: { padding: 12 },
}));
