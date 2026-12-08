import { createThemedStyles, useMobileColors } from "../theme";
import { navigationTitle } from "@doca/i18n";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, Fragment } from "react";
import { AppState, Pressable, StyleSheet, View } from "react-native";
import { Text } from "react-native-paper";
import { usePathname, useRouter, type Href } from "expo-router";
import {
  Package,
  Home,
  BookOpen,
  FolderOpen,
  Sparkles,
  Settings,
  UserRound,
  Mail,
  MoreHorizontal,
  FileText,
  BookMarked,
  Share2,
  Compass,
  Users,
  Trash2,
  Plug,
  Ticket,
  Shield,
  Bell,
  Search,
} from "lucide-react-native";
import {
  builtinNavigation,
  resolveNavigation,
  type ResolvedNavigation,
  type NavigationEntry,
  type NavigationSlot,
} from "@smartdoca/web-plugin-registry";
import { api } from "../api";
import { useAuth } from "../auth";
import { useI18n } from "../locale";

export function useMobileNavigation() {
  const { session } = useAuth();
  const query = useQuery({
    queryKey: ["navigation", session?.origin, session?.token],
    enabled: !!session,
    queryFn: ({ signal }) => api<ResolvedNavigation>("/navigation", { session, signal }),
    refetchInterval: 30000,
  });
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active" && session) void query.refetch();
    });
    return () => sub.remove();
  }, [session?.origin, session?.token]);
  return {
    ...query,
    data:
      query.data ??
      resolveNavigation(
        builtinNavigation,
        {schemaVersion:1,layout:{placements:[]}},
        { id: "", admin: false },
      ),
  };
}
export function mobileEntryPath(entry: NavigationEntry): Href {
  return (
    entry.pluginId
      ? `/plugin/${encodeURIComponent(entry.id)}`
      : (entry.mobilePath ?? "/")
  ) as Href;
}
export const mobileNavigationIcons: Record<string, typeof Package> = {
  home: Home,
  libraries: BookOpen,
  files: FolderOpen,
  ai: Sparkles,
  preferences: Settings,
  account: UserRound,
  mail: Mail,
  documents: FileText,
  "knowledge-books": BookMarked,
  "shared-files": Share2,
  discover: Compass,
  groups: Users,
  trash: Trash2,
  mcp: Plug,
  tickets: Ticket,
  admin: Shield,
  notifications: Bell,
  search: Search,
};
export function MobileNavigationArea({
  slot,
  close,
  horizontal = false,
  exclude,
  iconOnly = false,
}: {
  slot: NavigationSlot;
  close?: () => void;
  horizontal?: boolean;
  exclude?: readonly string[];
  iconOnly?: boolean;
}) {
  const colors = useMobileColors();
  const styles = useStyles();
  const { data } = useMobileNavigation(),
    { locale, t } = useI18n(),
    router = useRouter();
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const placements = data.layout.placements.filter((p) => p.slot === slot && !exclude?.includes(p.entryId));
  const tabs = slot === "mobile.bottom" && horizontal;
  const toolbar = slot === "mobile.topRight";
  return (
    <View
      style={{
        flexDirection: horizontal ? "row" : "column",
        flexWrap: tabs || toolbar ? "nowrap" : "wrap",
        gap: 4,
      }}
    >
      {placements.map((p, index) => {
        const entry = data.entries.find((e) => e.id === p.entryId);
        if (!entry) return null;
        const Icon = mobileNavigationIcons[p.icon ?? entry.icon] ?? Package,
          title = navigationTitle(locale, entry, p.title);
        const path = mobileEntryPath(entry);
        const active = pathname === path || (path !== "/" && pathname.startsWith(`${path}/`));
        const accent = entry.id === "doca.ai" ? colors.assistantInk : colors.accent;
        const tint = (tabs || iconOnly) && !active ? colors.secondary : accent;
        const group = p.group ?? "";
        const first =
          group && !placements.slice(0, index).some((x) => x.group === group);
        const folded = collapsed[group] ?? p.collapsed ?? false;
        return (
          <Fragment key={entry.id}>
            {!horizontal && first && (
              <Pressable
                onPress={() =>
                  setCollapsed({ ...collapsed, [group]: !folded })
                }
              >
                <Text style={{ padding: 12, fontWeight: "bold" }}>
                  {group} {folded ? "+" : "−"}
                </Text>
              </Pressable>
            )}
            {(horizontal || !group || !folded) && (
              <Pressable
                key={entry.id}
                accessibilityLabel={title}
                accessibilityRole={tabs ? "tab" : "button"}
                accessibilityState={tabs ? { selected: active } : undefined}
                onPress={() => {
                  close?.();
                  router.navigate(path);
                }}
                style={({ pressed }) => [
                  tabs ? styles.tab : toolbar ? styles.toolbarButton : styles.entry,
                  !tabs && !toolbar && horizontal && styles.shortcut,
                  iconOnly && styles.railEntry,
                  iconOnly && active && styles.railActive,
                  pressed && styles.pressed,
                ]}
              >
                {(iconOnly || p.display !== "text") && (
                  <View style={tabs ? [styles.tabIcon, active && {
                    backgroundColor: entry.id === "doca.ai" ? colors.assistantSoft : colors.selected,
                  }] : undefined}>
                    <Icon color={tint} size={20} />
                  </View>
                )}
                {!iconOnly && p.display !== "icon" && (
                  <Text
                    numberOfLines={tabs ? 1 : undefined}
                    style={tabs ? [styles.tabText, { color: tint }, active && styles.tabActive] : undefined}
                  >
                    {title}
                  </Text>
                )}
              </Pressable>
            )}
          </Fragment>
        );
      })}
      {slot === "mobile.bottom" && iconOnly ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("navigation.more")}
          onPress={() => router.navigate("/extensions")}
          style={({ pressed }) => [styles.entry, styles.railEntry, pathname === "/extensions" && styles.railActive, pressed && styles.pressed]}
        >
          <MoreHorizontal size={20} color={colors.accent} />
        </Pressable>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  tab: { flex: 1, minHeight: 52, minWidth: 0, alignItems: "center", justifyContent: "center", gap: 2 },
  tabIcon: { width: 46, height: 27, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  tabText: { fontSize: 11, textAlign: "center" },
  tabActive: { fontWeight: "700" },
  toolbarButton: { minWidth: 44, minHeight: 44, paddingHorizontal: 4, alignItems: "center", justifyContent: "center" },
  entry: { minHeight: 48, padding: 11, flexDirection: "row", alignItems: "center", gap: 8 },
  railEntry: { minHeight: 44, padding: 8, justifyContent: "center", borderRadius: 9, marginHorizontal: 4 },
  railActive: { backgroundColor: colors.selected },
  shortcut: { flex: 1, flexDirection: "column" },
  pressed: { opacity: 0.7 },
}));
