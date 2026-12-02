import "react-native-gesture-handler";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, usePathname, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo, useRef, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Platform, StatusBar as NativeStatusBar, View, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { Button, MD3LightTheme, PaperProvider } from "react-native-paper";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { Drawer } from "react-native-drawer-layout";
import { ArrowLeft, ChevronRight, MessageSquare } from "lucide-react-native";
import { AccountAvatar, useAccountProfile } from "../src/account-avatar";
import { AuthProvider, useAuth } from "../src/auth";
import { MobileNavigationArea } from "../src/plugins/navigation";
import {
  mobilePluginMessage,
  mobilePluginRegistry,
} from "../src/plugins/registry";
import { AppDrawerContext } from "../src/app-drawer";
import { api } from "../src/api";
import { setAiSession } from "../src/ai-session";
import { colors, EmptyState, LoadingState } from "../src/chrome";
import { LocaleProvider, useI18n } from "../src/locale";
import { discardLegacyQueryCache, queryClient } from "../src/query-cache";

const theme = {
  ...MD3LightTheme,
  colors: {
    ...MD3LightTheme.colors,
    primary: colors.accent,
    onPrimary: "#ffffff",
    background: colors.bg,
    surface: colors.card,
    onSurface: colors.ink,
    outline: colors.line,
  },
};

function MobileBrowseRail() {
  const { session } = useAuth();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const hidden = !session
    || pathname === "/login"
    || pathname === "/scan"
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

type AiSession = { id: string; title: string };

function AccountMenu({ close }: { close: () => void }) {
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
  const router = useRouter();
  const client = useQueryClient();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [menuError, setMenuError] = useState("");
  const creating = useRef(false);
  const sessions = useQuery({
    queryKey: ["ai-sessions", session?.origin],
    enabled: !!session,
    queryFn: () => api<AiSession[]>("/ai/sessions?archived=false", { session }),
  });

  function openSession(id: string) {
    setAiSession(id);
    close();
    router.navigate("/ai");
  }

  async function createSession() {
    if (!session || creating.current) return;
    creating.current = true;
    setBusy(true);
    setMenuError("");
    try {
      const options = await api<{
        defaultModel: string;
        models: { id: string }[];
        preferences?: { default_model?: string | null };
      }>("/ai/options", { session });
      const modelId = options.preferences?.default_model || options.defaultModel || options.models[0]?.id;
      if (!modelId || !options.models.length) throw new Error(t("chat.noModel"));
      const created = await api<{ id: string }>("/ai/sessions", {
        session,
        body: { title: t("chat.newChat"), modelId },
      });
      await client.invalidateQueries({ queryKey: ["ai-sessions", session.origin] });
      openSession(created.id);
    } catch (reason) {
      setMenuError(reason instanceof Error ? reason.message : t("common.failed"));
    } finally {
      creating.current = false;
      setBusy(false);
    }
  }

  return (
    <ScrollView
      style={menuStyles.drawerPage}
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: insets.top + 14, paddingBottom: insets.bottom + 12 }}
    >
      <View style={menuStyles.sessionHeading}>
        <Text accessibilityRole="header" style={menuStyles.sessionTitle}>{t("chat.history")}</Text>
        <Button mode="contained-tonal" loading={busy} disabled={busy} onPress={() => void createSession()}>{t("chat.newChat")}</Button>
      </View>
      {menuError ? <Text accessibilityLiveRegion="polite" style={menuStyles.error}>{menuError}</Text> : null}
      {sessions.isPending ? <LoadingState label={t("common.loading")} /> : null}
      {sessions.isError ? (
        <>
          <Text style={menuStyles.error}>{sessions.error.message}</Text>
          <Button onPress={() => void sessions.refetch()}>{t("shell.retry")}</Button>
        </>
      ) : null}
      {!sessions.isPending && !sessions.isError && !sessions.data?.length ? <EmptyState title={t("mobile.ai.no.sessions")} /> : null}
      {sessions.data?.map((item) => (
        <Pressable key={item.id} accessibilityRole="button" style={menuStyles.session} onPress={() => openSession(item.id)}>
          <MessageSquare color={colors.assistantInk} size={17} />
          <Text style={menuStyles.sessionLabel} numberOfLines={2}>{item.title || t("chat.newChat")}</Text>
          <ChevronRight color={colors.secondary} size={15} />
        </Pressable>
      ))}
      <MobileNavigationArea slot="mobile.drawer" close={close} />
    </ScrollView>
  );
}

/**
 * The drawer is mounted at the root so its scrim covers the browse rail too; tab headers
 * open it through AppDrawerContext. Swipe stays limited to the tabs routes it belonged to.
 */
function RootShell() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const segments = useSegments();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const hasBrowseRail = useWindowDimensions().width >= 600;
  const inTabs = segments[0] === "(tabs)";
  const ai = segments.includes("ai");
  const canOpenDrawer = !!session && inTabs && (ai || hasBrowseRail);
  const controls = useMemo(() => ({ open: () => setDrawerOpen(true), hasBrowseRail }), [hasBrowseRail]);
  useEffect(() => {
    setDrawerOpen(false);
  }, [session?.origin, inTabs, ai, hasBrowseRail]);
  const closeDrawer = () => setDrawerOpen(false);
  const { t } = useI18n();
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
        <StatusBar style="dark" />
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
                headerStyle: { backgroundColor: "#fff" },
                headerShadowVisible: false,
                contentStyle: { backgroundColor: colors.bg },
              }}
            >
              <Stack.Screen name="index" options={{ headerShown: false }} />
              <Stack.Screen name="login" options={{ headerShown: false }} />
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="document/[id]" options={{ title: t("mobile.screen.document") }} />
              <Stack.Screen name="library/[id]" options={{ title: t("mobile.screen.library") }} />
              <Stack.Screen name="folder/[id]" options={{ title: t("mobile.screen.folder") }} />
              <Stack.Screen name="ai/[id]" options={{ title: t("mobile.screen.conversation") }} />
              <Stack.Screen name="account" options={{ title: t("mobile.screen.account") }} />
              <Stack.Screen name="me" options={{ title: t("mobile.me.title") }} />
              <Stack.Screen name="notifications" options={{ title: t("shell.notifications") }} />
            </Stack>
          </View>
        </View>
      </Drawer>
    </AppDrawerContext.Provider>
  );
}

const styles = StyleSheet.create({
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
    backgroundColor: "#fff",
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: colors.line,
    justifyContent: "space-between",
    alignItems: "stretch",
  },
  railNavigation: { gap: 4, alignItems: "stretch" },
});

const menuStyles = StyleSheet.create({
  drawer: { width: 288, backgroundColor: "#fff" },
  menu: { flex: 1, backgroundColor: "#fff", paddingHorizontal: 16 },
  user: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 28 },
  userCopy: { flex: 1 },
  name: { color: colors.ink, fontSize: 16, fontWeight: "600" },
  origin: { color: colors.muted, fontSize: 12, marginTop: 2 },
  drawerPage: { flex: 1, backgroundColor: colors.card },
  sessionHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 12 },
  sessionTitle: { color: colors.ink, fontSize: 17, fontWeight: "700" },
  session: { minHeight: 49, paddingVertical: 6, paddingHorizontal: 8, flexDirection: "row", alignItems: "center", gap: 9 },
  sessionLabel: { color: colors.ink, fontSize: 14, flex: 1 },
  error: { color: colors.danger, padding: 10 },
});

export default function RootLayout() {
  useEffect(() => {
    void discardLegacyQueryCache();
  }, []);
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
      <BottomSheetModalProvider>
      <SafeAreaProvider>
          <PaperProvider
              theme={theme}
              settings={{
                icon: (props) => <MaterialCommunityIcons {...props} />,
              }}
            >
            <QueryClientProvider client={queryClient}>
              <AuthProvider>
                <LocaleProvider>
                  <RootShell />
                </LocaleProvider>
              </AuthProvider>
            </QueryClientProvider>
          </PaperProvider>
      </SafeAreaProvider>
      </BottomSheetModalProvider>
    </GestureHandlerRootView>
  );
}
