import { FlashList } from "@shopify/flash-list";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useFocusEffect, useRouter } from "expo-router";
import { BookOpen, ChevronRight, FileText } from "lucide-react-native";
import { useCallback, type ReactNode } from "react";
import { Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { Button, Text } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, type Resource } from "./api";
import { assetImageSource } from "./asset-image";
import { useAuth } from "./auth";
import { colors, EmptyState, LoadingState } from "./chrome";
import { relativeTime } from "./format";
import { useI18n } from "./locale";
import { usePull } from "./query-cache";
import { ResourceAccessTag } from "./resource-access-tag";
import { formatMessage, ResourceIcon, splitTitleIcon } from "./resource-icon";

type ResourcePage = { items: Resource[]; nextCursor?: string | null };
const coverColors = ["#536988", "#527b77", "#807095", "#826751"] as const;

export function ResourceList({
  params,
  empty,
  header,
}: {
  params: Record<string, string>;
  empty: string;
  header?: ReactNode;
}) {
  const router = useRouter();
  const { session } = useAuth();
  const { locale, t } = useI18n();
  const insets = useSafeAreaInsets();
  const queryText = new URLSearchParams(params).toString();
  const query = useInfiniteQuery({
    queryKey: ["resources", session?.origin, queryText],
    enabled: !!session,
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      api<ResourcePage>(
        `/resources?${queryText}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`,
        { session, signal },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const { refetch } = query;
  const recent = params.scope === "recent";
  useFocusEffect(useCallback(() => {
    if (recent && session) void refetch({ cancelRefetch: false });
  }, [recent, session, refetch]));
  const pull = usePull(refetch);
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  const error = query.error instanceof Error ? query.error.message : t("common.failed");

  function open(item: Resource) {
    router.push({
      pathname: item.kind === "library" ? "/library/[id]" : "/document/[id]",
      params: { id: item.id, title: item.title },
    });
  }

  return (
    <View style={styles.page}>
      <FlashList
        data={items}
        keyExtractor={(item) => item.id}
        getItemType={(item) => item.kind}
        estimatedItemSize={params.kind === "library" ? 198 : 65}
        contentContainerStyle={{ paddingBottom: Math.max(22, insets.bottom + 12) }}
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (query.hasNextPage && !query.isFetching) void query.fetchNextPage();
        }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
        ListHeaderComponent={
          <>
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
            : !query.isError ? <EmptyState title={empty} /> : null
        }
        renderItem={({ item, index }) => {
          const { icon, text } = splitTitleIcon(item.title);
          const title = text || t("shell.untitled");
          const updated = relativeTime(recent ? item.visited_at || item.updated_at : item.updated_at, locale);
          if (item.kind === "library") {
            const source = session && item.cover_asset_id ? assetImageSource(session, item.cover_asset_id) : undefined;
            return (
              <Pressable
                accessibilityRole="button"
                onPress={() => open(item)}
                style={({ pressed }) => [styles.libraryCard, pressed && styles.pressed]}
              >
                <View style={[styles.libraryCover, { backgroundColor: coverColors[index % coverColors.length] }]}>
                  {source ? (
                    <>
                      <Image
                        source={source}
                        recyclingKey={source.uri}
                        cachePolicy="none"
                        style={StyleSheet.absoluteFill}
                        contentFit="cover"
                      />
                      <View style={styles.coverScrim} />
                    </>
                  ) : null}
                  <ResourceIcon resource={item} icon={icon} />
                  <Text style={styles.libraryTitle} numberOfLines={2}>{title}</Text>
                </View>
                <View style={styles.libraryFooter}>
                  <Text style={styles.meta}>{updated ? t("common.updatedAt", { date: updated }) : t("nav.libraries")}</Text>
                  <ChevronRight size={17} color={colors.secondary} />
                </View>
              </Pressable>
            );
          }
          const inLibrary = !!(item.inLibrary || item.library_id);
          const LocationIcon = inLibrary ? BookOpen : FileText;
          return (
            <Pressable
              accessibilityRole="button"
              onPress={() => open(item)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <ResourceIcon resource={item} icon={icon} />
              <View style={styles.copy}>
                <Text style={styles.title} numberOfLines={2}>{title}</Text>
                {recent ? (
                  <View style={styles.location}>
                    <LocationIcon color={colors.secondary} size={13} />
                    <Text style={[styles.meta, styles.locationText]} numberOfLines={1}>
                      {item.libraryName ?? t(inLibrary ? "home.libraryDoc" : "home.personalDoc")}
                    </Text>
                  </View>
                ) : null}
                <View style={styles.metadata}>
                  <ResourceAccessTag state={item.access_state} />
                  <Text style={styles.meta}>{t(formatMessage[item.format])}{updated ? ` · ${updated}` : ""}</Text>
                </View>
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
  row: {
    minHeight: 65, marginHorizontal: 18, paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line,
    flexDirection: "row", alignItems: "center", gap: 10,
  },
  copy: { flex: 1, gap: 2 },
  title: { color: colors.ink, fontSize: 15, fontWeight: "600" },
  meta: { color: colors.secondary, fontSize: 12 },
  metadata: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 5 },
  location: { flexDirection: "row", alignItems: "center", gap: 4 },
  locationText: { flexShrink: 1 },
  problem: { paddingHorizontal: 18, paddingVertical: 6, flexDirection: "row", alignItems: "center", gap: 8 },
  libraryCard: {
    marginHorizontal: 18, marginTop: 14, borderRadius: 16, borderCurve: "continuous",
    backgroundColor: colors.card, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
  },
  libraryCover: { minHeight: 144, padding: 16, justifyContent: "space-between", alignItems: "flex-start", gap: 14 },
  coverScrim: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(16, 26, 44, 0.55)" },
  libraryTitle: { color: colors.onAccent, fontWeight: "700", fontSize: 21 },
  libraryFooter: { minHeight: 41, paddingHorizontal: 16, paddingVertical: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
});
