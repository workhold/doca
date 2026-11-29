import "react-native-gesture-handler";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, usePathname, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { View, Pressable, ScrollView, StyleSheet, Text } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { MD3LightTheme, PaperProvider } from "react-native-paper";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { Drawer } from "react-native-drawer-layout";
import { ChevronRight, Sparkles } from "lucide-react-native";
import { AuthProvider, useAuth } from "../src/auth";
import { MobileNavigationArea } from "../src/plugins/navigation";
import {
  mobilePluginMessage,
  mobilePluginRegistry,
} from "../src/plugins/registry";
import { AppDrawerContext } from "../src/app-drawer";
import { api } from "../src/api";
import { setAiSession } from "../src/ai-session";
import { colors } from "../src/chrome";
import { LocaleProvider, useI18n } from "../src/locale";
import { persistQueryCache, queryClient, restoreQueryCache } from "../src/query-cache";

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
  const { locale } = useI18n();
  const initial = (session?.name || "我").slice(0, 1);

  function open(path: "/account" | "/settings") {
    close();
    router.push(path);
  }

  return (
    <View style={[menuStyles.menu, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 12 }]}>
      <Pressable style={menuStyles.user} onPress={() => open("/account")}>
        <View style={menuStyles.avatar}>
          <Text style={menuStyles.avatarText}>{initial}</Text>
        </View>
        <View style={menuStyles.userCopy}>
          <Text style={menuStyles.name}>{session?.name || "未登录"}</Text>
          <Text style={menuStyles.origin} numberOfLines={1}>
            个人信息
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
  const [menuError, setMenuError] = useState("");
  const sessions = useQuery({
    queryKey: ["ai-sessions", session?.origin],
    enabled: !!session,
    queryFn: () => api<AiSession[]>("/ai/sessions?archived=false"),
  });

  function openSession(id: string) {
    setAiSession(id);
    close();
    router.navigate("/ai");
  }

  async function createSession() {
    setMenuError("");
    try {
      const options = await api<{
        defaultModel: string;
        models: { id: string }[];
        preferences?: { default_model?: string | null };
      }>("/ai/options");
      const modelId = options.preferences?.default_model || options.defaultModel || options.models[0]?.id;
      if (!modelId) {
        setMenuError("还没有可用的模型");
        return;
      }
      const created = await api<{ id: string }>("/ai/sessions", { body: { title: "新对话", modelId } });
      await client.invalidateQueries({ queryKey: ["ai-sessions", session?.origin] });
      openSession(created.id);
    } catch (reason) {
      setMenuError(reason instanceof Error ? reason.message : "无法新建对话");
    }
  }

  return (
    <View style={[menuStyles.menu, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 12 }]}>
      <MobileNavigationArea slot="mobile.drawer" close={close} />
      <View style={menuStyles.sessionHead}>
        <Text style={menuStyles.section}>对话</Text>
        <Pressable onPress={() => void createSession()}>
          <Text style={menuStyles.link}>新对话</Text>
        </Pressable>
      </View>
      {menuError ? <Text style={menuStyles.error}>{menuError}</Text> : null}
      <ScrollView>
        {(sessions.data ?? []).map((item) => (
          <Pressable key={item.id} style={menuStyles.item} onPress={() => openSession(item.id)}>
            <Sparkles color={colors.secondary} size={16} />
            <Text style={menuStyles.itemText} numberOfLines={1}>
              {item.title || "新对话"}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

/**
 * The drawer is mounted at the root so its scrim covers the browse rail too; tab headers
 * open it through AppDrawerContext. Swipe stays limited to the tabs routes it belonged to.
 */
function RootShell() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const segments = useSegments();
  const inTabs = segments[0] === "(tabs)";
  const ai = segments.includes("ai");
  const controls = useMemo(() => ({ open: () => setDrawerOpen(true) }), []);
  const closeDrawer = () => setDrawerOpen(false);
  const { t } = useI18n();
  return (
    <AppDrawerContext.Provider value={controls}>
      <Drawer
        open={drawerOpen}
        onOpen={() => setDrawerOpen(true)}
        onClose={closeDrawer}
        swipeEdgeWidth={28}
        swipeEnabled={inTabs}
        drawerStyle={menuStyles.drawer}
        renderDrawerContent={() =>
          ai ? <SessionMenu close={closeDrawer} /> : <AccountMenu close={closeDrawer} />
        }
      >
        <View style={styles.appRow}>
          <MobileBrowseRail />
          <View style={styles.stack}>
            <Stack
              screenOptions={{
                headerTintColor: colors.ink,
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
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.selected,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: colors.accent, fontSize: 18, fontWeight: "700" },
  userCopy: { flex: 1 },
  name: { color: colors.ink, fontSize: 16, fontWeight: "600" },
  origin: { color: colors.muted, fontSize: 12, marginTop: 2 },
  section: { color: colors.muted, fontSize: 12, marginBottom: 8 },
  sessionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 18 },
  link: { color: colors.accent, fontSize: 13, marginBottom: 8 },
  error: { color: colors.danger, fontSize: 12, marginBottom: 8 },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  itemText: { color: colors.ink, fontSize: 16 },
});

export default function RootLayout() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let stop: () => void = () => undefined;
    void restoreQueryCache().finally(() => {
      stop = persistQueryCache();
      setReady(true);
    });
    return () => stop();
  }, []);
  if (!ready) return null;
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
