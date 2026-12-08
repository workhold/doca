import { createThemedStyles, useMobileColors } from "../src/theme";
import { navigationTitle } from "@doca/i18n";
import { Redirect, Stack, useRouter } from "expo-router";
import { ChevronRight, Globe, Package } from "lucide-react-native";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "react-native-paper";
import { useAuth } from "../src/auth";
import { LoadingState } from "../src/chrome";
import { useI18n } from "../src/locale";
import { MobileNavigationArea, mobileNavigationIcons, useMobileNavigation } from "../src/plugins/navigation";

const nativeEntries = ["doca.home", "doca.libraries", "doca.files", "doca.ai", "doca.account", "doca.preferences", "doca.tickets", "doca.notifications"];
const slots = ["mobile.more", "mobile.drawer", "mobile.account"] as const;

export default function Extensions() {
  const styles = useStyles();
  const { t, locale } = useI18n();
  const { ready, session } = useAuth();
  const { data } = useMobileNavigation();
  const router = useRouter();
  if (!ready) return <LoadingState label={t("common.loading")} />;
  if (!session) return <Redirect href="/login" />;
  const visibleSlots = slots.filter((slot) =>
    data.layout.placements.some((item) => item.slot === slot && !nativeEntries.includes(item.entryId)),
  );
  const webTools = data.entries.flatMap((entry) => {
    if (nativeEntries.includes(entry.id) || entry.mobilePath || entry.mobile || !entry.webPath || entry.id.startsWith("doca.admin.")) return [];
    const placement = data.layout.placements.find((item) => item.entryId === entry.id && item.slot.startsWith("web."));
    if (entry.pluginId && !placement) return [];
    return [{ id: entry.id, path: entry.webPath, title: navigationTitle(locale, entry, placement?.title), Icon: mobileNavigationIcons[entry.icon] ?? Package }];
  });
  if (webTools.some((tool) => tool.id === "doca.mcp")) {
    webTools.push({ id: "doca.browser-assistant", path: "/browser-assistant", title: t("clipper.title"), Icon: mobileNavigationIcons.mcp! });
  }

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={styles.page} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: t("navigation.more") }} />
      <View style={styles.panel}>
        <Shortcut title={t("mobile.webWorkspace")} Icon={Globe} onPress={() => router.push("/web-workspace")} />
        <Shortcut title={t("nav.tickets")} Icon={mobileNavigationIcons.tickets!} onPress={() => router.push("/tickets")} />
        <Shortcut title={t("shell.notifications")} Icon={mobileNavigationIcons.notifications!} onPress={() => router.push("/notifications")} />
      </View>
      {visibleSlots.map((slot) => (
        <View key={slot} style={styles.panel}>
          <MobileNavigationArea slot={slot} exclude={nativeEntries} />
        </View>
      ))}
      {!!webTools.length && (
        <View style={styles.panel}>
          <Text style={styles.heading}>{t("navigation.webOnly")}</Text>
          {webTools.map(({ id, path, title, Icon }) => (
            <Shortcut
              key={id}
              title={title}
              Icon={Icon}
              onPress={() => router.push({ pathname: "/web-workspace", params: { path } })}
            />
          ))}
        </View>
      )}
    </ScrollView>
  );
}

function Shortcut({ title, Icon, onPress }: { title: string; Icon: typeof Package; onPress: () => void }) {
  const styles = useStyles();
  const colors = useMobileColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <Icon size={18} color={colors.accent} />
      <Text style={styles.label}>{title}</Text>
      <ChevronRight size={17} color={colors.secondary} />
    </Pressable>
  );
}

const useStyles = createThemedStyles((colors) => ({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 18, gap: 12 },
  panel: { backgroundColor: colors.card, borderRadius: 14, borderCurve: "continuous", paddingHorizontal: 12 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, minHeight: 50, paddingVertical: 7 },
  heading: { color: colors.secondary, fontSize: 12, paddingTop: 12 },
  pressed: { opacity: 0.65 },
  label: { flex: 1, color: colors.ink, fontSize: 15, fontWeight: "600" },
}));
