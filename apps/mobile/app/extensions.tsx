import { Stack } from "expo-router";
import { useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { ExternalLink, Package } from "lucide-react-native";
import { navigationTitle } from "@doca/i18n";
import { useAuth } from "../src/auth";
import { colors } from "../src/chrome";
import { useI18n } from "../src/locale";
import {
  MobileNavigationArea,
  mobileNavigationIcons,
  useMobileNavigation,
} from "../src/plugins/navigation";

/** Site sections without a native screen: a labelled same-origin browser open, no credential handoff. */
function SiteSections() {
  const { data } = useMobileNavigation();
  const { session } = useAuth();
  const { locale, t } = useI18n();
  const [openError, setOpenError] = useState("");
  const entries = data.entries.filter(
    (entry) => !entry.pluginId && entry.webPath && !entry.mobilePath,
  );
  if (!session || entries.length === 0) return null;
  const origin = session.origin;
  async function openInBrowser(path: string) {
    if (!origin) return;
    setOpenError("");
    try {
      await Linking.openURL(origin + path);
    } catch {
      setOpenError(t("navigation.openFailed"));
    }
  }
  return (
    <View style={styles.section}>
      <Text style={styles.heading}>{t("navigation.webOnly")}</Text>
      {openError ? <Text style={styles.error}>{openError}</Text> : null}
      {entries.map((entry) => {
        const Icon = mobileNavigationIcons[entry.icon] ?? Package;
        const title = navigationTitle(locale, entry);
        return (
          <Pressable
            key={entry.id}
            style={({ pressed }) => [
              styles.row,
              pressed ? { backgroundColor: colors.bg } : undefined,
            ]}
            onPress={() => void openInBrowser(entry.webPath!)}
            accessibilityLabel={`${title}, ${t("navigation.openInBrowser")}`}
          >
            <Icon color={colors.muted} size={20} />
            <Text style={styles.rowTitle} numberOfLines={1}>
              {title}
            </Text>
            <ExternalLink color={colors.muted} size={15} />
            <Text style={styles.rowAction}>{t("navigation.openInBrowser")}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function Extensions() {
  const { t } = useI18n();
  return (
    <>
      <Stack.Screen options={{ title: t("navigation.more") }} />
      <ScrollView contentContainerStyle={styles.page}>
        <MobileNavigationArea slot="mobile.more" />
        <SiteSections />
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingVertical: 12, paddingHorizontal: 16, gap: 4 },
  section: { marginTop: 16 },
  heading: { color: colors.muted, fontSize: 12, marginBottom: 4 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  rowTitle: { color: colors.ink, fontSize: 16, flex: 1 },
  rowAction: { color: colors.accent, fontSize: 13 },
  error: { color: colors.danger, fontSize: 12, marginBottom: 8 },
});
