import { navigationTitle } from "@doca/i18n";
import { Redirect, Stack } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { ArrowUpRight, Package } from "lucide-react-native";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "react-native-paper";
import { useAuth } from "../src/auth";
import { colors, EmptyState, LoadingState } from "../src/chrome";
import { useI18n } from "../src/locale";
import { MobileNavigationArea, mobileNavigationIcons, useMobileNavigation } from "../src/plugins/navigation";

const nativeEntries = ["doca.home", "doca.libraries", "doca.files", "doca.ai", "doca.account", "doca.preferences"];
const slots = ["mobile.more", "mobile.drawer", "mobile.account"] as const;

export default function Extensions() {
  const { t, locale } = useI18n();
  const { ready, session } = useAuth();
  const { data } = useMobileNavigation();
  const [error, setError] = useState("");
  if (!ready) return <LoadingState label={t("common.loading")} />;
  if (!session) return <Redirect href="/login" />;
  const origin = session.origin;
  const visibleSlots = slots.filter((slot) =>
    data.layout.placements.some((item) => item.slot === slot && !nativeEntries.includes(item.entryId)),
  );
  const webTools = data.layout.placements.flatMap((placement) => {
    const isTicketShortcut = placement.slot === "web.topRight" && placement.entryId === "doca.tickets";
    if ((!isTicketShortcut && placement.slot !== "web.user") || nativeEntries.includes(placement.entryId)) return [];
    const entry = data.entries.find((item) => item.id === placement.entryId);
    return entry?.webPath?.startsWith("/")
      ? [{ id: entry.id, path: entry.webPath, title: navigationTitle(locale, entry, placement.title), Icon: mobileNavigationIcons[entry.icon] ?? Package }]
      : [];
  });
  const visibleWebIds = new Set(webTools.map(({ id }) => id));
  for (const entry of data.entries) {
    if (entry.pluginId || entry.mobilePath || !entry.webPath?.startsWith("/") || visibleWebIds.has(entry.id)) continue;
    webTools.push({ id: entry.id, path: entry.webPath, title: navigationTitle(locale, entry), Icon: mobileNavigationIcons[entry.icon] ?? Package });
  }
  const browserAssistant = webTools.some((tool) => tool.id === "doca.mcp");
  if (browserAssistant) {
    webTools.push({ id: "doca.browser-assistant", path: "/browser-assistant", title: t("clipper.title"), Icon: mobileNavigationIcons.mcp! });
  }

  async function openWeb(path: string) {
    setError("");
    try {
      await WebBrowser.openBrowserAsync(`${origin}/#${path}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("common.failed"));
    }
  }

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={styles.page} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: t("navigation.more") }} />
      {error ? <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{error}</Text> : null}
      {visibleSlots.map((slot) => (
        <View key={slot} style={styles.panel}>
          <MobileNavigationArea slot={slot} exclude={nativeEntries} />
        </View>
      ))}
      {!!webTools.length && (
        <View style={styles.panel}>
          <Text style={styles.heading}>{t("navigation.webOnly")}</Text>
          {webTools.map(({ id, path, title, Icon }) => (
            <Pressable
              key={id}
              accessibilityRole="link"
              accessibilityLabel={`${title}, ${t("navigation.openInBrowser")}`}
              onPress={() => void openWeb(path)}
              style={styles.row}
            >
              <Icon size={18} color={colors.accent} />
              <Text style={styles.label}>{title}</Text>
              <Text style={styles.webAction}>{t("navigation.openInBrowser")}</Text>
              <ArrowUpRight size={17} color={colors.secondary} />
            </Pressable>
          ))}
        </View>
      )}
      {!visibleSlots.length && !webTools.length ? <EmptyState title={t("mobile.me.no.shortcuts")} /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 18, gap: 12 },
  panel: { backgroundColor: colors.card, borderRadius: 14, borderCurve: "continuous", paddingHorizontal: 12 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, minHeight: 50, paddingVertical: 7 },
  heading: { color: colors.secondary, fontSize: 12, paddingTop: 12 },
  webAction: { color: colors.secondary, fontSize: 12 },
  label: { flex: 1, color: colors.ink, fontSize: 15, fontWeight: "600" },
});
