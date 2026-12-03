import { FlashList } from "@shopify/flash-list";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { ChevronDown, ChevronRight } from "lucide-react-native";
import { useMemo, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { List, Text } from "react-native-paper";
import { api, type Resource } from "./api";
import { useAuth } from "./auth";
import { EmptyState, LoadingState, colors } from "./chrome";
import { relativeTime } from "./format";
import { useI18n } from "./locale";
import { usePull } from "./query-cache";
import { formatMessage, ResourceIcon, splitTitleIcon } from "./resource-icon";
import { ResourceAccessTag } from "./resource-access-tag";

type Row = {
  item: Resource;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
};

export function LibraryTree({ libraryId }: { libraryId: string }) {
  const router = useRouter();
  const { session } = useAuth();
  const { locale, t } = useI18n();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const query = useQuery({
    queryKey: ["library-tree", session?.origin, libraryId],
    enabled: !!session && !!libraryId,
    queryFn: ({ signal }) =>
      api<{ items: Resource[] }>(
        `/resources?${new URLSearchParams({ scope: "all", libraryId, tree: "true" })}`,
        { session, signal },
      ),
  });
  const pull = usePull(() => query.refetch());
  const rows = useMemo(() => flatten(query.data?.items ?? [], expanded), [expanded, query.data?.items]);

  if (query.isLoading) return <LoadingState label={t("common.loading")} />;
  if (query.isError) {
    return <EmptyState title={query.error instanceof Error ? query.error.message : t("common.failed")} />;
  }

  return (
    <View style={styles.page}>
      <FlashList
        data={rows}
        keyExtractor={(item) => item.item.id}
        estimatedItemSize={56}
        contentContainerStyle={{ paddingBottom: 24 }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
        ListEmptyComponent={<EmptyState title={t("library.emptyTitle")} />}
        renderItem={({ item }) => {
          const { icon, text } = splitTitleIcon(item.item.title);
          const title = text || t("shell.untitled");
          return (
            <View style={[styles.row, { paddingLeft: 8 + item.depth * 18 }]}>
              <List.Item
                style={styles.item}
                title={title}
                left={() => <View style={styles.icon}><ResourceIcon resource={item.item} icon={icon} /></View>}
                description={() => (
                  <View style={styles.metadata}>
                    <ResourceAccessTag state={item.item.access_state} />
                    <Text style={styles.description}>{t(formatMessage[item.item.format])} · {relativeTime(item.item.updated_at, locale)}</Text>
                  </View>
                )}
                titleStyle={styles.title}
                onPress={() =>
                  router.push({
                    pathname: "/document/[id]",
                    params: { id: item.item.id, title: item.item.title },
                  })
                }
              />
              {item.hasChildren ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={title}
                  accessibilityState={{ expanded: item.expanded }}
                  style={styles.expand}
                  hitSlop={8}
                  onPress={() =>
                    setExpanded((current) => {
                      const next = new Set(current);
                      if (next.has(item.item.id)) next.delete(item.item.id);
                      else next.add(item.item.id);
                      return next;
                    })
                  }
                >
                  {item.expanded ? (
                    <ChevronDown color={colors.secondary} size={18} />
                  ) : (
                    <ChevronRight color={colors.secondary} size={18} />
                  )}
                </Pressable>
              ) : (
                <View style={styles.expand} />
              )}
            </View>
          );
        }}
      />
    </View>
  );
}

function flatten(items: Resource[], expanded: Set<string>) {
  const children = new Map<string | null, Resource[]>();
  const ids = new Set(items.map((item) => item.id));
  for (const item of items) {
    const parent = item.parent_id && ids.has(item.parent_id) ? item.parent_id : null;
    children.set(parent, [...(children.get(parent) ?? []), item]);
  }
  const rows: Row[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const item of children.get(parent) ?? []) {
      const nested = children.get(item.id) ?? [];
      const open = expanded.has(item.id);
      rows.push({ item, depth, hasChildren: nested.length > 0, expanded: open });
      if (open) walk(item.id, depth + 1);
    }
  };
  walk(null, 0);
  return rows;
}

const styles = StyleSheet.create({
  metadata: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 5, marginTop: 2 },
  page: { flex: 1, backgroundColor: "#fff" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.lineSoft,
    backgroundColor: "#fff",
  },
  item: { flex: 1, paddingRight: 0 },
  icon: { marginLeft: 4, alignSelf: "center" },
  title: { color: colors.ink, fontSize: 16 },
  description: { color: colors.muted },
  expand: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});
