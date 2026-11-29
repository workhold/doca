import { navigationTitle } from "@doca/i18n";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, Fragment } from "react";
import { AppState, Pressable, View } from "react-native";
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
import { colors } from "../chrome";
export function useMobileNavigation() {
  const { session } = useAuth();
  const query = useQuery({
    queryKey: ["navigation", session?.origin, session?.token],
    enabled: !!session,
    queryFn: () => api<ResolvedNavigation>("/navigation"),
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
  iconOnly = false,
}: {
  slot: NavigationSlot;
  close?: () => void;
  horizontal?: boolean;
  iconOnly?: boolean;
}) {
  const { data } = useMobileNavigation(),
    { locale, t } = useI18n(),
    router = useRouter(),
    pathname = usePathname();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const placements = data.layout.placements.filter((p) => p.slot === slot);
  return (
    <View
      style={{
        flexDirection: horizontal ? "row" : "column",
        flexWrap: "wrap",
        gap: 4,
      }}
    >
      {data.layout.placements
        .filter((p) => p.slot === slot)
        .map((p, index) => {
          const entry = data.entries.find((e) => e.id === p.entryId);
          if (!entry) return null;
          const Icon = mobileNavigationIcons[p.icon ?? entry.icon] ?? Package,
            title = navigationTitle(locale, entry, p.title),
            target = mobileEntryPath(entry),
            active = pathname === target || (target !== "/" && pathname.startsWith(`${target}/`));
          const group = p.group ?? "";
          const first =
            group && !placements.slice(0, index).some((x) => x.group === group);
          const folded = collapsed[group] ?? p.collapsed ?? false;
          return (
            <Fragment key={entry.id}>
              {!horizontal && !iconOnly && first && (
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
              {(horizontal || !group || !folded || iconOnly) && (
                <Pressable
                  key={entry.id}
                  accessibilityLabel={title}
                  onPress={() => {
                    close?.();
                    router.navigate(mobileEntryPath(entry));
                  }}
                  style={({ pressed }) => ({
                    padding: iconOnly ? 9 : 12,
                    flexDirection: horizontal ? "column" : "row",
                    gap: iconOnly ? 0 : 8,
                    alignItems: "center",
                    justifyContent: iconOnly || horizontal ? "center" : "flex-start",
                    flex: horizontal ? 1 : undefined,
                    borderRadius: 9,
                    backgroundColor: active ? colors.selected : pressed ? colors.bg : "transparent",
                  })}
                >
                  {(iconOnly || p.display !== "text") && (
                    <Icon color={active ? colors.accent : colors.muted} size={iconOnly ? 21 : 20} />
                  )}
                  {p.display !== "icon" && !iconOnly && <Text>{title}</Text>}
                </Pressable>
              )}
            </Fragment>
          );
        })}
      {slot === "mobile.bottom" && (
        <Pressable
          onPress={() => router.navigate("/extensions" as Href)}
          accessibilityLabel={t("navigation.more")}
          style={({ pressed }) => ({
            padding: iconOnly ? 9 : 12,
            alignItems: "center",
            justifyContent: "center",
            flex: horizontal ? 1 : undefined,
            borderRadius: 9,
            backgroundColor: pathname === "/extensions" && iconOnly ? colors.selected : pressed ? colors.bg : "transparent",
          })}
        >
          <MoreHorizontal color={colors.accent} size={iconOnly ? 21 : 20} />
          {!iconOnly && <Text>{t("navigation.more")}</Text>}
        </Pressable>
      )}
    </View>
  );
}
