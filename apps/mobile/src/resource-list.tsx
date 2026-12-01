import { FlashList } from "@shopify/flash-list";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useFocusEffect, useRouter } from "expo-router";
import { ArrowUpRight, BookOpen, ChevronRight, FileCode, FileText, LayoutDashboard, Presentation, Table2 } from "lucide-react-native";
import { useCallback, type ReactNode } from "react";
import { Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { Button, Text } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, formatLabel, type Resource } from "./api";
import { useAuth } from "./auth";
import { colors, EmptyState, LoadingState } from "./chrome";
import { relativeTime } from "./format";
import { useI18n } from "./locale";
import { usePull } from "./query-cache";

const formats = {
  rich_text: { Icon: FileText, bg: colors.selected, ink: colors.accent },
  markdown: { Icon: FileCode, bg: colors.assistantSoft, ink: colors.assistantInk },
  spreadsheet: { Icon: Table2, bg: "#e6f4ed", ink: "#257456" },
  presentation: { Icon: Presentation, bg: "#fbf1df", ink: "#875417" },
  canvas: { Icon: LayoutDashboard, bg: colors.assistantSoft, ink: colors.assistantInk },
} satisfies Record<Resource["format"], { Icon: typeof FileText; bg: string; ink: string }>;

type ResourcePage = { items: Resource[]; nextCursor?: string | null };

export function ResourceList({
  params,
  empty,
  header,
  featureLatest = false,
}: {
  params: Record<string, string>;
  empty: string;
  header?: ReactNode;
  featureLatest?: boolean;
}) {
  const router = useRouter();
  const { session } = useAuth();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const queryText = new URLSearchParams(params).toString();
  const query = useInfiniteQuery({
    queryKey: ["resources", session?.origin, queryText],
    enabled: !!session,
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<ResourcePage>(
        `/resources?${queryText}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`,
        { session },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const { refetch } = query;
  useFocusEffect(useCallback(() => {
    if (featureLatest && session) void refetch();
  }, [featureLatest, session, refetch]));
  const pull = usePull(refetch);
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  const featured = featureLatest ? items[0] : undefined;
  const error = query.error instanceof Error ? query.error.message : t("common.failed");

  function open(item: Resource) {
    router.push({
      pathname: item.kind === "library" ? "/library/[id]" : "/document/[id]",
      params: { id: item.id, title: item.title },
    });
  }

  function updated(item: Resource) {
    return relativeTime(params.sort === "visited_at" ? item.visited_at || item.updated_at : item.updated_at);
  }

  return (
    <View style={styles.page}>
      <FlashList
        data={featured ? items.slice(1) : items}
        keyExtractor={(item) => item.id}
        estimatedItemSize={65}
        contentContainerStyle={{ paddingBottom: Math.max(22, insets.bottom + 12) }}
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (query.hasNextPage && !query.isFetching) void query.fetchNextPage();
        }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
        ListHeaderComponent={
          <>
            {featured ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${t("mobile.home.resume")} ${featured.title || t("shell.untitled")}`}
                onPress={() => open(featured)}
                style={({ pressed }) => [styles.feature, pressed && styles.pressed]}
              >
                <View style={styles.featureCopy}>
                  <View style={styles.featureAction}>
                    <Text style={styles.featureMeta}>{t("mobile.home.resume")}</Text>
                    <ArrowUpRight color={colors.featureDetail} size={15} />
                  </View>
                  <Text numberOfLines={3} style={styles.featureTitle}>{featured.title || t("shell.untitled")}</Text>
                  <Text style={styles.featureMeta}>{updated(featured)}</Text>
                </View>
                <View importantForAccessibility="no-hide-descendants" style={styles.paper}>
                  <FileText color={colors.accent} size={22} />
                  <View style={[styles.paperLine, styles.paperTitle]} />
                  <View style={styles.paperLine} />
                  <View style={[styles.paperLine, styles.paperShort]} />
                </View>
              </Pressable>
            ) : null}
            {header}
            {query.isError ? (
              <View style={styles.problem} accessibilityLiveRegion="polite">
                <Text style={{ flex: 1, color: colors.danger }}>{error}</Text>
                <Button onPress={() => void refetch()}>{t("shell.retry")}</Button>
              </View>
            ) : null}
          </>
        }
        ListEmptyComponent={
          query.isPending ? <LoadingState label={t("common.loading")} />
            : !featured && !query.isError ? <EmptyState title={empty} /> : null
        }
        renderItem={({ item }) => {
          const library = item.kind === "library";
          const { Icon, bg, ink } = library
            ? { Icon: BookOpen, bg: colors.selected, ink: colors.accent }
            : formats[item.format];
          return (
            <Pressable
              accessibilityRole="button"
              onPress={() => open(item)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <View style={[styles.icon, { backgroundColor: bg }]}>
                <Icon size={19} color={ink} />
              </View>
              <View style={styles.copy}>
                <Text style={styles.title} numberOfLines={2}>{item.title || t("shell.untitled")}</Text>
                <Text style={styles.meta}>{library ? t("nav.libraries") : formatLabel[item.format]} · {updated(item)}</Text>
              </View>
              <ChevronRight size={16} color={colors.secondary} />
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  pressed: { opacity: 0.72 },
  feature: {
    minHeight: 132, overflow: "hidden", marginHorizontal: 18, marginTop: 12, marginBottom: 6,
    borderRadius: 17, borderCurve: "continuous", backgroundColor: colors.feature,
    flexDirection: "row", alignItems: "center", padding: 16, gap: 12,
  },
  featureCopy: { flex: 1, gap: 6 },
  featureAction: { flexDirection: "row", alignItems: "center", gap: 5 },
  featureTitle: { color: colors.onAccent, fontSize: 21, fontWeight: "700" },
  featureMeta: { color: colors.featureDetail, fontSize: 12 },
  paper: {
    width: 72, minHeight: 88, gap: 7, padding: 10,
    borderRadius: 12, borderCurve: "continuous", backgroundColor: colors.featurePaper,
    transform: [{ rotate: "12deg" }, { translateY: 17 }],
  },
  paperLine: { height: 4, borderRadius: 3, backgroundColor: colors.featureLine },
  paperTitle: { width: "60%", backgroundColor: colors.accent },
  paperShort: { width: "75%" },
  row: {
    minHeight: 65, marginHorizontal: 18, paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line,
    flexDirection: "row", alignItems: "center", gap: 10,
  },
  icon: { width: 40, height: 40, borderRadius: 11, borderCurve: "continuous", alignItems: "center", justifyContent: "center" },
  copy: { flex: 1, gap: 2 },
  title: { color: colors.ink, fontSize: 15, fontWeight: "600" },
  meta: { color: colors.secondary, fontSize: 12 },
  problem: { paddingHorizontal: 18, paddingVertical: 6, flexDirection: "row", alignItems: "center", gap: 8 },
});
