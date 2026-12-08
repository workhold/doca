import { createThemedStyles, useMobileColors } from "../../src/theme";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { Tabs, useRouter, useSegments } from "expo-router";
import { BookOpen, Link2, PanelLeft, ScanLine, SquarePen } from "lucide-react-native";
import { useEffect, useState } from "react";
import { AppState, Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { IconButton } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AccountAvatar, useAccountProfile } from "../../src/account-avatar";
import { api } from "../../src/api";
import { useAppDrawer } from "../../src/app-drawer";
import { useAuth } from "../../src/auth";

import { useI18n } from "../../src/locale";
import { MobileNavigationArea } from "../../src/plugins/navigation";
import { mobilePluginMessage, mobilePluginRegistry } from "../../src/plugins/registry";

const homeToolbarExclusions = ["doca.search"];

function SiteBrand() {
  const styles = useStyles();
  const colors = useMobileColors();
  const { session } = useAuth();
  const { data } = useQuery({
    queryKey: ["site-brand", session?.origin],
    enabled: !!session,
    queryFn: ({ signal }) => api<{ siteName: string; siteLogoUrl: string | null }>("/bootstrap", { session, signal }),
  });
  const [failedUri, setFailedUri] = useState<string>();
  const logo = session && data?.siteLogoUrl ? session.origin + data.siteLogoUrl : undefined;
  return (
    <View style={styles.brand} accessibilityRole="header">
      {logo && logo !== failedUri ? (
        <Image style={styles.brandLogo} source={{ uri: logo }} contentFit="contain" onError={() => setFailedUri(logo)} />
      ) : (
        <View style={styles.brandMark}><BookOpen size={21} color={colors.onAccent} /></View>
      )}
      <View style={styles.brandCopy}>
        <Text numberOfLines={1} style={styles.brandName}>{data?.siteName ?? "Doca"}</Text>
        {session ? <Text numberOfLines={1} style={styles.brandOrigin}>{session.origin.replace(/^https?:\/\//, "")}</Text> : null}
      </View>
    </View>
  );
}

export default function TabsLayout() {
  const styles = useStyles();
  const colors = useMobileColors();
  const drawer = useAppDrawer();
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const isAi = useSegments().includes("ai");
  const { locale, t } = useI18n();
  const { session } = useAuth();
  const { data: profile } = useAccountProfile();
  const client = useQueryClient();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const libraryTab = mobilePluginRegistry.tabs.getByConflictKey("libraries");
  const filesTab = mobilePluginRegistry.tabs.getByConflictKey("files");
  const origin = session?.origin;
  useEffect(() => {
    if (!origin) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void client.invalidateQueries({ queryKey: ["site-brand", origin] });
        void client.invalidateQueries({ queryKey: ["me", origin] });
      }
    });
    return () => subscription.remove();
  }, [client, origin]);
  useEffect(() => {
    const showing = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () => setKeyboardVisible(true));
    const hiding = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setKeyboardVisible(false));
    return () => {
      showing.remove();
      hiding.remove();
    };
  }, []);

  function headerRight(home = false, assistant = false) {
    return (
      <View style={styles.headerActions}>
        <MobileNavigationArea slot="mobile.topRight" horizontal exclude={home ? homeToolbarExclusions : undefined} />
        {assistant ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("chat.newChat")}
            accessibilityState={{ busy: drawer.creatingChat, disabled: drawer.creatingChat }}
            disabled={drawer.creatingChat}
            style={({ pressed }) => [styles.headerButton, (pressed || drawer.creatingChat) && styles.pressed]}
            onPress={drawer.newChat}
          >
            <View style={styles.assistantMark}><SquarePen size={18} color={colors.assistantInk} /></View>
          </Pressable>
        ) : null}
        {home ? (
          <>
            <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.link.title")} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]} onPress={() => router.push("/open-link")}>
              <Link2 size={21} color={colors.secondary} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.scan.title")} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]} onPress={() => router.push("/scan")}>
              <ScanLine size={21} color={colors.secondary} />
            </Pressable>
          </>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.me.title")} onPress={() => router.push("/me")} style={styles.headerButton}>
          <AccountAvatar profile={profile} session={session} size={35} />
        </Pressable>
      </View>
    );
  }

  return (
    <Tabs
      tabBar={() => drawer.hasBrowseRail || (isAi && keyboardVisible) ? null : (
        <View style={[styles.tabBar, { paddingBottom: Math.max(insets.bottom, 6) }]}>
          <MobileNavigationArea slot="mobile.bottom" horizontal />
        </View>
      )}
      screenOptions={{
        headerTitleAlign: "left",
        headerTintColor: colors.ink,
        headerStyle: { backgroundColor: colors.card },
        headerShadowVisible: false,
        sceneStyle: { backgroundColor: colors.bg },
        headerRight: () => headerRight(),
        headerLeft: drawer.hasBrowseRail
          ? () => <IconButton icon="menu" accessibilityLabel={t("navigation.more")} onPress={drawer.open} />
          : undefined,
      }}
    >
      <Tabs.Screen name="index" options={{
        title: t("mobile.home.title"),
        headerTitle: () => <SiteBrand />,
        headerRight: () => headerRight(true),
      }} />
      <Tabs.Screen name="libraries" options={{ title: libraryTab ? mobilePluginMessage(locale, libraryTab.labelKey) : t("nav.libraries") }} />
      <Tabs.Screen name="files" options={{ title: filesTab ? mobilePluginMessage(locale, filesTab.labelKey) : t("search.files") }} />
      <Tabs.Screen name="ai" options={{
        title: t("nav.assistant"),
        headerLeft: () => (
          <Pressable accessibilityRole="button" accessibilityLabel={t("chat.history")} style={({ pressed }) => [styles.historyButton, pressed && styles.pressed]} onPress={drawer.open}>
            <PanelLeft size={21} color={colors.assistantInk} />
          </Pressable>
        ),
        headerTitle: () => (
          <Text style={styles.assistantTitle} numberOfLines={1}>{t("nav.assistant")}</Text>
        ),
        headerRight: () => headerRight(false, true),
      }} />
    </Tabs>
  );
}

const useStyles = createThemedStyles((colors) => ({
  tabBar: { backgroundColor: colors.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: 3, paddingHorizontal: 8 },
  headerActions: { flexDirection: "row", alignItems: "center", marginRight: 8 },
  headerButton: { minWidth: 48, minHeight: 48, justifyContent: "center", alignItems: "center" },
  historyButton: { marginLeft: 4, width: 44, height: 48, justifyContent: "center", alignItems: "center" },
  pressed: { opacity: 0.66 },
  brand: { flexDirection: "row", alignItems: "center", gap: 9 },
  brandMark: { width: 37, height: 37, borderRadius: 10, borderCurve: "continuous", backgroundColor: colors.action, alignItems: "center", justifyContent: "center" },
  brandLogo: { width: 37, height: 37, borderRadius: 8, borderCurve: "continuous" },
  brandCopy: { minWidth: 0, flexShrink: 1 },
  brandName: { color: colors.ink, fontSize: 22, fontWeight: "800", letterSpacing: -0.6 },
  brandOrigin: { color: colors.secondary, fontSize: 11 },
  assistantMark: { width: 32, height: 32, borderRadius: 9, borderCurve: "continuous", backgroundColor: colors.assistantSoft, alignItems: "center", justifyContent: "center" },
  assistantTitle: { color: colors.ink, fontSize: 17, fontWeight: "700", flexShrink: 1 },
}));
