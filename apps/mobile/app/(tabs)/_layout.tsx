import { Tabs, useRouter, useSegments } from "expo-router";
import { BookOpen, MessageSquare, Sparkles, UserRound } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { IconButton } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppDrawer } from "../../src/app-drawer";
import { useAuth } from "../../src/auth";
import { colors } from "../../src/chrome";
import { useI18n } from "../../src/locale";
import { MobileNavigationArea } from "../../src/plugins/navigation";
import { mobilePluginMessage, mobilePluginRegistry } from "../../src/plugins/registry";

const homeToolbarExclusions = ["doca.search"];

export default function TabsLayout() {
  const drawer = useAppDrawer();
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const isAi = useSegments().includes("ai");
  const { locale, t } = useI18n();
  const { session } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const libraryTab = mobilePluginRegistry.tabs.getByConflictKey("libraries");
  const filesTab = mobilePluginRegistry.tabs.getByConflictKey("files");
  const avatar = session?.name.trim().slice(0, 1);
  useEffect(() => {
    const showing = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () => setKeyboardVisible(true));
    const hiding = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setKeyboardVisible(false));
    return () => {
      showing.remove();
      hiding.remove();
    };
  }, []);

  function headerRight(home = false, showHistory = false) {
    return (
      <View style={styles.headerActions}>
        <MobileNavigationArea slot="mobile.topRight" horizontal exclude={home ? homeToolbarExclusions : undefined} />
        {showHistory ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("chat.sessionList")} style={styles.headerButton} onPress={drawer.open}>
            <MessageSquare size={20} color={colors.secondary} />
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.me.title")} onPress={() => router.push("/me")} style={styles.headerButton}>
          <View style={styles.avatar}>
            {avatar ? <Text style={styles.avatarText}>{avatar}</Text> : <UserRound size={18} color={colors.accent} />}
          </View>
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
        headerTitle: () => (
          <View style={styles.brand}>
            <View style={styles.brandMark}><BookOpen size={21} color={colors.onAccent} /></View>
            <View style={styles.brandCopy}>
              <Text style={styles.brandName}>Doca</Text>
              {session ? <Text numberOfLines={1} style={styles.brandOrigin}>{session.origin.replace(/^https?:\/\//, "")}</Text> : null}
            </View>
          </View>
        ),
        headerRight: () => headerRight(true),
      }} />
      <Tabs.Screen name="libraries" options={{ title: libraryTab ? mobilePluginMessage(locale, libraryTab.labelKey) : t("nav.libraries") }} />
      <Tabs.Screen name="files" options={{ title: filesTab ? mobilePluginMessage(locale, filesTab.labelKey) : t("search.files") }} />
      <Tabs.Screen name="ai" options={{
        title: t("nav.assistant"),
        headerTitle: () => (
          <View style={styles.brand}>
            <View style={styles.assistantMark}><Sparkles size={18} color={colors.assistantInk} /></View>
            <Text style={styles.assistantTitle} numberOfLines={1}>{t("nav.assistant")}</Text>
          </View>
        ),
        headerRight: () => headerRight(false, true),
      }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  tabBar: { backgroundColor: colors.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: 3, paddingHorizontal: 8 },
  headerActions: { flexDirection: "row", alignItems: "center", marginRight: 8 },
  headerButton: { minWidth: 46, minHeight: 46, justifyContent: "center", alignItems: "center" },
  avatar: { width: 35, height: 35, borderRadius: 18, backgroundColor: colors.selected, alignItems: "center", justifyContent: "center" },
  avatarText: { color: colors.accent, fontSize: 15, fontWeight: "700" },
  brand: { flexDirection: "row", alignItems: "center", gap: 9 },
  brandMark: { width: 37, height: 37, borderRadius: 10, borderCurve: "continuous", backgroundColor: colors.accent, alignItems: "center", justifyContent: "center" },
  brandCopy: { minWidth: 0 },
  brandName: { color: colors.ink, fontSize: 22, fontWeight: "800", letterSpacing: -0.6 },
  brandOrigin: { color: colors.secondary, fontSize: 11 },
  assistantMark: { width: 32, height: 32, borderRadius: 9, borderCurve: "continuous", backgroundColor: colors.assistantSoft, alignItems: "center", justifyContent: "center" },
  assistantTitle: { color: colors.ink, fontSize: 17, fontWeight: "700", flexShrink: 1 },
});
