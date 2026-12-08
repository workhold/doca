import { createThemedStyles, useMobileColors } from "../../src/theme";
import type { MessageKey } from "@doca/i18n";
import { useRouter } from "expo-router";
import { ClipboardList, Search } from "lucide-react-native";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "react-native-paper";

import { useI18n } from "../../src/locale";
import { MobileNavigationArea } from "../../src/plugins/navigation";
import { CreateResourceButton } from "../../src/resource-forms";
import { ResourceList } from "../../src/resource-list";

const filters = [
  { scope: "recent", label: "home.tab.recent", sort: "visited_at" },
  { scope: "owned", label: "home.mine", sort: "updated_at" },
  { scope: "favorites", label: "home.tab.favorites", sort: "updated_at" },
  { scope: "pins", label: "nav.pinnedDocs", sort: "updated_at" },
  { scope: "shared", label: "home.tab.shared", sort: "updated_at" },
  { scope: "favorites", label: "home.tab.libraries", sort: "updated_at" },
] as const satisfies readonly { scope: string; label: MessageKey; sort: string }[];

export default function Home() {
  const styles = useStyles();
  const colors = useMobileColors();
  const router = useRouter();
  const { t } = useI18n();
  const [selected, setSelected] = useState<MessageKey>("home.tab.recent");
  const filter = filters.find((item) => item.label === selected) ?? filters[0];
  return (
    <View style={styles.page}>
      <MobileNavigationArea slot="mobile.home" horizontal />
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("mobile.home.search")}
          style={({ pressed }) => [styles.search, pressed && styles.pressed]}
          onPress={() => router.push("/search")}
        >
          <Search color={colors.secondary} size={19} />
          <Text numberOfLines={1} style={styles.searchText}>{t("mobile.home.search")}</Text>
        </Pressable>
        <CreateResourceButton kind="document" compact />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("nav.tickets")}
          style={({ pressed }) => [styles.tickets, pressed && styles.pressed]}
          onPress={() => router.push("/tickets")}
        >
          <ClipboardList color={colors.accent} size={20} />
        </Pressable>
      </View>
      <ResourceList
        params={{
          scope: filter.scope,
          kind: selected === "home.tab.libraries" ? "library" : "document",
          sort: filter.sort,
          order: "desc",
        }}
        empty={t(filter.scope === "recent" ? "home.emptyRecent" : filter.scope === "pins" ? "nav.pinnedEmpty" : "home.empty")}
        header={
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filters}
          >
            {filters.map(({ label }) => (
              <Pressable
                key={label}
                accessibilityRole="tab"
                accessibilityState={{ selected: label === selected }}
                onPress={() => setSelected(label)}
                style={[styles.filter, label === selected && styles.selected]}
              >
                <Text style={[styles.filterText, label === selected && styles.selectedText]}>{t(label)}</Text>
              </Pressable>
            ))}
          </ScrollView>
        }
      />
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  page: { flex: 1, backgroundColor: colors.bg },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, marginHorizontal: 18, marginTop: 10, marginBottom: 5 },
  search: {
    flex: 1, minWidth: 120, minHeight: 50,
    paddingHorizontal: 14, borderRadius: 13, borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
    backgroundColor: colors.card, flexDirection: "row", alignItems: "center", gap: 10,
  },
  pressed: { opacity: 0.72 },
  searchText: { color: colors.secondary, flex: 1, fontSize: 15 },
  tickets: { width: 48, minHeight: 48, alignItems: "center", justifyContent: "center", backgroundColor: colors.card, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  filters: { paddingHorizontal: 16, gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  filter: { minHeight: 48, borderBottomWidth: 2, borderBottomColor: "transparent", paddingHorizontal: 8, justifyContent: "center" },
  selected: { borderBottomColor: colors.accent },
  filterText: { color: colors.secondary, fontSize: 13 },
  selectedText: { color: colors.accent, fontWeight: "700" },
}));
