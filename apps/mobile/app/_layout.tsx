import "react-native-gesture-handler";
import { createThemedStyles, lightColors, MobileAppearanceContext, useMobileAppearance, useMobileColors } from "../src/theme";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { DarkTheme, DefaultTheme, ThemeProvider } from "@react-navigation/native";
import { QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, usePathname, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Appearance, Platform, StatusBar as NativeStatusBar, View, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { Button, IconButton, MD3DarkTheme, MD3LightTheme, PaperProvider, Portal, Searchbar, Snackbar } from "react-native-paper";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { Drawer } from "react-native-drawer-layout";
import { ArrowLeft, ChevronRight, MessageSquare } from "lucide-react-native";
import { AccountAvatar, useAccountProfile } from "../src/account-avatar";
import { useAccountAppearanceSync } from "../src/account-appearance";
import { AuthProvider, useAuth } from "../src/auth";
import { MobileNavigationArea } from "../src/plugins/navigation";
import {
  mobilePluginMessage,
  mobilePluginRegistry,
} from "../src/plugins/registry";
import { AppDrawerContext, useAppDrawer } from "../src/app-drawer";
import { api } from "../src/api";
import { availableChatModel, type ChatModelOptions } from "../src/ai-model";
import { AiSessionActions, type AiSessionRow } from "../src/ai-session-actions";
import { getAiSession, setAiSession } from "../src/ai-session";
import { EmptyState, LoadingState } from "../src/chrome";
import { LocaleProvider, useI18n } from "../src/locale";
import { discardLegacyQueryCache, queryClient } from "../src/query-cache";

function MobileBrowseRail() {
  const styles = useStyles();
  const { session } = useAuth();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const hidden = !session
    || pathname === "/login"
    || pathname === "/scan"
    || pathname === "/web-workspace"
    || pathname.startsWith("/document/")
    || pathname.startsWith("/plugin/")
    || pathname.startsWith("/ai/");
  if (hidden) return null;
  return (
    <View style={[styles.rail, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }]}>
      <View style={styles.railNavigation}>
        <MobileNavigationArea slot="mobile.bottom" iconOnly />
      </View>
      <View style={styles.railNavigation}>
        <MobileNavigationArea slot="mobile.account" iconOnly />
      </View>
    </View>
  );
}

function AccountMenu({ close }: { close: () => void }) {
  const menuStyles = useMenuStyles();
  const colors = useMobileColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { t } = useI18n();
  const { data: profile } = useAccountProfile();
  if (!session) return null;

  function open(path: "/account" | "/settings") {
    close();
    router.push(path);
  }

  return (
    <View style={[menuStyles.menu, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 12 }]}>
      <Pressable style={menuStyles.user} onPress={() => open("/account")}>
        <AccountAvatar profile={profile} session={session} size={44} />
        <View style={menuStyles.userCopy}>
          <Text style={menuStyles.name}>{profile?.profileName || session.name}</Text>
          <Text style={menuStyles.origin} numberOfLines={1}>
            {t("account.profile")}
          </Text>
        </View>
        <ChevronRight color={colors.muted} size={18} />
      </Pressable>
      <MobileNavigationArea slot="mobile.account" close={close} />
      <MobileNavigationArea slot="mobile.drawer" close={close} />
    </View>
  );
}

function SessionMenu({ close }: { close: () => void }) {
  const menuStyles = useMenuStyles();
  const colors = useMobileColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { t } = useI18n();
  const { newChat, creatingChat } = useAppDrawer();
  const [filter, setFilter] = useState("");
  const [manage, setManage] = useState<AiSessionRow | null>(null);
  const sessions = useQuery({
    queryKey: ["ai-sessions", session?.origin],
    enabled: !!session,
    staleTime: 0,
    queryFn: ({ signal }) => api<AiSessionRow[]>("/ai/sessions?archived=false", { session, signal }),
  });
  const selected = getAiSession();
  const keyword = filter.trim().toLocaleLowerCase();
  const visibleSessions = sessions.data?.filter((item) =>
    (item.title || t("chat.newChat")).toLocaleLowerCase().includes(keyword),
  );

  function openSession(id: string) {
    setAiSession(id);
    close();
    router.navigate("/ai");
  }

  return (
    <ScrollView
      style={menuStyles.drawerPage}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: insets.top + 14, paddingBottom: insets.bottom + 12 }}
    >
      <View style={menuStyles.sessionHeading}>
        <Text accessibilityRole="header" style={menuStyles.sessionTitle}>{t("chat.history")}</Text>
        <Button mode="contained-tonal" loading={creatingChat} disabled={creatingChat} onPress={newChat}>{t("chat.newChat")}</Button>
      </View>
      {sessions.data?.length ? (
        <Searchbar value={filter} onChangeText={setFilter} placeholder={t("common.search")} accessibilityLabel={t("chat.sessionList")} style={menuStyles.search} />
      ) : null}
      {sessions.isPending ? <LoadingState label={t("common.loading")} /> : null}
      {sessions.isError ? (
        <>
          <Text style={menuStyles.error}>{sessions.error.message}</Text>
          <Button onPress={() => void sessions.refetch()}>{t("shell.retry")}</Button>
        </>
      ) : null}
      {!sessions.isPending && !sessions.isError && !sessions.data?.length ? <EmptyState title={t("mobile.ai.no.sessions")} /> : null}
      {keyword && !visibleSessions?.length ? <EmptyState title={t("fileManager.noMatches")} /> : null}
      {visibleSessions?.map((item) => (
        <View key={item.id} style={[menuStyles.session, selected === item.id && menuStyles.selectedSession]}>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: selected === item.id, disabled: !!item.restricted }} disabled={item.restricted}
            style={menuStyles.sessionOpen} onPress={() => openSession(item.id)}>
            <MessageSquare color={colors.assistantInk} size={17} />
            <View style={menuStyles.sessionCopy}>
              <Text style={menuStyles.sessionLabel} numberOfLines={2}>{item.title || t("chat.newChat")}</Text>
              {item.running || item.awaitingApproval || item.executionFailed || item.source === "browser_assistant" ? (
                <Text style={menuStyles.sessionStatus} numberOfLines={1}>{t(item.awaitingApproval ? "chat.approvalPending" : item.running ? "chat.running" : item.executionFailed ? "chat.failed" : "chat.source.browserAssistant")}</Text>
              ) : null}
            </View>
          </Pressable>
          <IconButton style={menuStyles.sessionMore} icon="dots-horizontal" accessibilityLabel={`${t("navigation.more")} · ${item.title || t("chat.newChat")}`} onPress={() => setManage(item)} />
        </View>
      ))}
      {manage && session ? <AiSessionActions key={manage.id} item={manage} session={session} close={() => setManage(null)} /> : null}
      <MobileNavigationArea slot="mobile.drawer" close={close} />
    </ScrollView>
  );
}

/**
 * The drawer is mounted at the root so its scrim covers the browse rail too; tab headers
 * open it through AppDrawerContext. Swipe stays limited to the tabs routes it belonged to.
 */
function RootShell() {
  const dark = useMobileAppearance() === "dark";
  const menuStyles = useMenuStyles();
  const styles = useStyles();
  const colors = useMobileColors();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [creatingChat, setCreatingChat] = useState(false);
  const [chatError, setChatError] = useState("");
  const chatRequest = useRef<AbortController | null>(null);
  const router = useRouter();
  const client = useQueryClient();
  const segments = useSegments();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const hasBrowseRail = useWindowDimensions().width >= 600;
  const inTabs = segments[0] === "(tabs)";
  const ai = segments.includes("ai");
  const canOpenDrawer = !!session && inTabs && (ai || hasBrowseRail);
  const { t } = useI18n();
  const newChat = useCallback(async () => {
    if (!session || chatRequest.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    chatRequest.current = controller;
    setCreatingChat(true);
    setChatError("");
    try {
      const options = await api<ChatModelOptions>("/ai/options", { session, signal });
      const model = availableChatModel(options);
      if (!model) throw new Error(t("chat.noModel"));
      const created = await api<{ id: string }>("/ai/sessions", {
        session, signal,
        body: { title: t("chat.newChat"), modelId: model.id },
      });
      if (signal.aborted) return;
      setAiSession(created.id);
      setDrawerOpen(false);
      router.navigate("/ai");
      void client.invalidateQueries({ queryKey: ["ai-sessions", session.origin] });
    } catch (reason) {
      if (!signal.aborted) setChatError(reason instanceof Error ? reason.message : t("common.failed"));
    } finally {
      if (chatRequest.current === controller) {
        chatRequest.current = null;
        setCreatingChat(false);
      }
    }
  }, [client, router, session, t]);
  const controls = useMemo(() => ({ open: () => setDrawerOpen(true), hasBrowseRail, newChat, creatingChat }), [hasBrowseRail, newChat, creatingChat]);
  useEffect(() => {
    setChatError("");
    setCreatingChat(false);
    return () => {
      chatRequest.current?.abort();
      chatRequest.current = null;
    };
  }, [session?.origin, session?.token]);
  useEffect(() => {
    setDrawerOpen(false);
  }, [session?.origin, inTabs, ai, hasBrowseRail]);
  const closeDrawer = () => setDrawerOpen(false);
  return (
    <AppDrawerContext.Provider value={controls}>
      <Drawer
        open={canOpenDrawer && drawerOpen}
        onOpen={() => setDrawerOpen(true)}
        onClose={closeDrawer}
        swipeEdgeWidth={28}
        swipeEnabled={canOpenDrawer}
        drawerStyle={menuStyles.drawer}
        renderDrawerContent={() =>
          canOpenDrawer && drawerOpen
            ? ai ? <SessionMenu close={closeDrawer} /> : <AccountMenu close={closeDrawer} />
            : null
        }
      >
        <StatusBar style={dark ? "light" : "dark"} backgroundColor={dark ? colors.card : undefined} />
        <View style={styles.appRow}>
          {hasBrowseRail ? <MobileBrowseRail /> : null}
          <View style={styles.stack}>
            <Stack
              screenOptions={{
                // The Android native-stack toolbar can draw below the status bar's paint layer
                // without receiving its insets. Measure the app's own header against the bars.
                header: Platform.OS === "android" ? ({ navigation, options, back, route }) => (
                  <View style={[
                    styles.stackHeader,
                    options.headerShadowVisible && styles.stackHeaderBorder,
                    { paddingTop: Math.max(insets.top, NativeStatusBar.currentHeight ?? 0), paddingLeft: insets.left, paddingRight: insets.right },
                  ]}>
                    <View style={styles.stackHeaderRow}>
                      {back ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t("fileManager.back")}
                          onPress={() => navigation.goBack()}
                          style={({ pressed }) => [styles.stackBack, pressed && styles.stackBackPressed]}
                        >
                          <ArrowLeft size={23} color={colors.ink} />
                        </Pressable>
                      ) : null}
                      <Text accessibilityRole="header" numberOfLines={1} style={styles.stackTitle}>
                        {options.title ?? route.name}
                      </Text>
                      {options.headerRight?.({ tintColor: colors.ink, canGoBack: !!back })}
                    </View>
                  </View>
                ) : undefined,
                headerTintColor: colors.ink,
                headerBackButtonDisplayMode: "minimal",
                headerStyle: { backgroundColor: colors.card },
                headerShadowVisible: false,
                contentStyle: { backgroundColor: colors.bg },
                navigationBarColor: dark ? colors.card : "#000000",
              }}
            >
              <Stack.Screen name="index" options={{ headerShown: false }} />
              <Stack.Screen name="login" options={{ headerShown: false }} />
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="document/[id]" options={{ title: t("mobile.screen.document") }} />
              <Stack.Screen name="create-resource" options={{ title: t("shell.createDocument") }} />
              <Stack.Screen name="library/[id]" options={{ title: t("mobile.screen.library") }} />
              <Stack.Screen name="library/[id]/settings" options={{ title: t("nav.librarySettings") }} />
              <Stack.Screen name="permissions" options={{ title: t("share.title") }} />
              <Stack.Screen name="tickets" options={{ title: t("nav.tickets") }} />
              <Stack.Screen name="group-access" options={{ title: t("groups.resourceInvitations") }} />
              <Stack.Screen name="folder/[id]" options={{ title: t("mobile.screen.folder") }} />
              <Stack.Screen name="ai/[id]" options={{ title: t("mobile.screen.conversation") }} />
              <Stack.Screen name="ai/document" options={{ title: t("chat.writing") }} />
              <Stack.Screen name="account" options={{ title: t("mobile.screen.account") }} />
              <Stack.Screen name="avatar" options={{ title: t("profile.chooseAvatar") }} />
              <Stack.Screen name="me" options={{ title: t("mobile.me.title") }} />
              <Stack.Screen name="notifications" options={{ title: t("shell.notifications") }} />
              <Stack.Screen name="web-workspace" options={{ title: t("mobile.webWorkspace") }} />
            </Stack>
          </View>
        </View>
      </Drawer>
      <Portal>
        <Snackbar visible={!!chatError} onDismiss={() => setChatError("")}>{chatError}</Snackbar>
      </Portal>
    </AppDrawerContext.Provider>
  );
}

const useStyles = createThemedStyles((colors, viewColor) => ({
  window: { flex: 1, backgroundColor: viewColor(lightColors.bg, "card") },
  appRow: { flex: 1, flexDirection: "row", backgroundColor: colors.bg },
  stack: { flex: 1, minWidth: 0 },
  stackHeader: { backgroundColor: colors.card },
  stackHeaderBorder: { borderBottomColor: colors.line, borderBottomWidth: StyleSheet.hairlineWidth },
  stackHeaderRow: { minHeight: 56, flexDirection: "row", alignItems: "center", paddingHorizontal: 8 },
  stackBack: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" },
  stackBackPressed: { opacity: 0.65 },
  stackTitle: { color: colors.ink, flex: 1, marginHorizontal: 8, fontSize: 20, fontWeight: "600" },
  rail: {
    width: 58,
    flex: 0,
    backgroundColor: viewColor("#fff", "card"),
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: colors.line,
    justifyContent: "space-between",
    alignItems: "stretch",
  },
  railNavigation: { gap: 4, alignItems: "stretch" },
}));

const useMenuStyles = createThemedStyles((colors, viewColor) => ({
  drawer: { width: 288, backgroundColor: viewColor("#fff", "card") },
  menu: { flex: 1, backgroundColor: viewColor("#fff", "card"), paddingHorizontal: 16 },
  user: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 28 },
  userCopy: { flex: 1 },
  name: { color: colors.ink, fontSize: 16, fontWeight: "600" },
  origin: { color: colors.muted, fontSize: 12, marginTop: 2 },
  drawerPage: { flex: 1, backgroundColor: colors.card },
  sessionHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 12 },
  sessionTitle: { color: colors.ink, fontSize: 17, fontWeight: "700" },
  search: { backgroundColor: colors.bg, marginBottom: 8 },
  session: { minHeight: 49, flexDirection: "row", alignItems: "center", borderRadius: 8 },
  sessionOpen: { flex: 1, minHeight: 48, paddingVertical: 6, paddingLeft: 8, flexDirection: "row", alignItems: "center", gap: 9 },
  sessionCopy: { flex: 1 },
  sessionMore: { width: 44, height: 48, margin: 0 },
  sessionStatus: { color: colors.secondary, fontSize: 11 },
  selectedSession: { backgroundColor: colors.assistantSoft },
  sessionLabel: { color: colors.ink, fontSize: 14 },
  error: { color: colors.danger, padding: 10 },
}));

const paperSettings = { icon: (props: React.ComponentProps<typeof MaterialCommunityIcons>) => <MaterialCommunityIcons {...props} /> };

function ThemedShell() {
  const dark = useMobileAppearance() === "dark";
  const colors = useMobileColors();
  const styles = useStyles();
  useEffect(() => { Appearance.setColorScheme(dark ? "dark" : "light"); }, [dark]);
  const base = dark ? MD3DarkTheme : MD3LightTheme;
  const theme = useMemo(() => ({
    ...base,
    colors: {
      ...base.colors,
      primary: colors.action,
      onPrimary: colors.onAccent,
      background: colors.bg,
      surface: colors.card,
      onSurface: colors.ink,
      outline: colors.line,
      ...(dark ? {
        onSurfaceVariant: colors.secondary,
        surfaceVariant: colors.raised,
        outlineVariant: colors.lineSoft,
        error: colors.danger,
        errorContainer: colors.dangerSurface,
      } : {}),
    },
  }), [base, colors, dark]);
  const navigationTheme = useMemo(() => dark ? {
    ...DarkTheme,
    colors: {
      ...DarkTheme.colors,
      primary: colors.accent,
      background: colors.bg,
      card: colors.card,
      text: colors.ink,
      border: colors.line,
      notification: colors.danger,
    },
  } : DefaultTheme, [colors, dark]);
  return <ThemeProvider value={navigationTheme}>
    <PaperProvider theme={theme} settings={paperSettings}>
      <View style={styles.window}><RootShell /></View>
    </PaperProvider>
  </ThemeProvider>;
}

function AccountAppearanceShell() {
  const profile = useAccountProfile();
  useAccountAppearanceSync();
  return (
    <MobileAppearanceContext.Provider value={profile.data?.preferences.theme ?? "light"}>
      <ThemedShell />
    </MobileAppearanceContext.Provider>
  );
}

export default function RootLayout() {
  useEffect(() => {
    void discardLegacyQueryCache();
  }, []);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <BottomSheetModalProvider>
        <SafeAreaProvider>
          <QueryClientProvider client={queryClient}>
            <AuthProvider>
              <LocaleProvider>
                <AccountAppearanceShell />
              </LocaleProvider>
            </AuthProvider>
          </QueryClientProvider>
        </SafeAreaProvider>
      </BottomSheetModalProvider>
    </GestureHandlerRootView>
  );
}
