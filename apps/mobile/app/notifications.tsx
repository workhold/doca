import { createThemedStyles, useMobileColors } from "../src/theme";
import { notificationMessageKey } from "@doca/i18n";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Redirect, Stack, useFocusEffect, useRouter } from "expo-router";
import { Bell, ChevronRight } from "lucide-react-native";
import { useCallback, useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { Button, Text } from "react-native-paper";
import { api } from "../src/api";
import { useAuth } from "../src/auth";
import { EmptyState, LoadingState } from "../src/chrome";
import { useI18n } from "../src/locale";
import { mobileNotificationTarget, type NoticeReference } from "../src/notification-target";
import type { Session } from "../src/session";

type Notice = NoticeReference & {
  title: string | null;
  description?: string;
  actorName?: string | null;
  read_at: string | null;
};
type NoticePage = { items: Notice[]; unread: number; nextOffset: number | null };

export default function Notifications() {
  const { ready, session } = useAuth();
  const { t } = useI18n();
  if (!ready) return <LoadingState label={t("common.loading")} />;
  if (!session) return <Redirect href="/login" />;
  return <NoticeList key={session.origin} session={session} />;
}

function NoticeList({ session }: { session: Session }) {
  const styles = useStyles();
  const colors = useMobileColors();
  const { t } = useI18n();
  const router = useRouter();
  const query = useInfiniteQuery({
    queryKey: ["notifications", session.origin],
    gcTime: 0,
    staleTime: 0,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => api<NoticePage>(`/notifications?offset=${pageParam}`, { session, signal }),
    getNextPageParam: (page) => page.nextOffset ?? undefined,
  });
  const [busy, setBusy] = useState(false);
  const marking = useRef(false);
  const focused = useRef(false);
  const refetch = query.refetch;
  useFocusEffect(useCallback(() => {
    focused.current = true;
    void refetch({ cancelRefetch: false });
    return () => { focused.current = false; };
  }, [refetch]));
  const [error, setError] = useState("");
  const rows = query.data?.pages.flatMap((page) => page.items) ?? [];
  const unread = query.data?.pages[0]?.unread ?? 0;

  function openNotice(item: Notice) {
    if (!focused.current) return;
    const target = mobileNotificationTarget(item, session.origin);
    switch (target?.kind) {
      case "ticket":
        router.push({ pathname: "/tickets", params: target.id ? { ticketId: target.id } : {} });
        break;
      case "document":
        router.push({
          pathname: "/document/[id]",
          params: { id: target.id, title: item.title ?? "", ...(target.find ? { find: target.find } : {}) },
        });
        break;
      case "workspace":
        router.push({ pathname: "/web-workspace", params: { path: target.path } });
        break;
    }
  }

  async function mark(item?: Notice) {
    if (marking.current) return;
    if (item?.read_at) {
      openNotice(item);
      return;
    }
    marking.current = true;
    setBusy(true);
    setError("");
    try {
      await api(item ? "/notifications/read" : "/notifications/read-all", {
        session,
        body: item ? { ids: [item.id] } : {},
      });
      await query.refetch();
      if (item) openNotice(item);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("common.failed"));
    } finally {
      marking.current = false;
      setBusy(false);
    }
  }

  return (
    <View style={styles.page}>
      <Stack.Screen options={{ title: t("shell.notifications") }} />
      <View style={styles.toolbar}>
        <Text style={styles.muted}>{t("shell.unread", { count: unread })}</Text>
        <Button disabled={!unread || busy} onPress={() => void mark()}>{t("shell.markRead")}</Button>
      </View>
      {error || query.isError ? (
        <View style={styles.toolbar} accessibilityLiveRegion="polite">
          <Text style={styles.error}>{error || query.error?.message}</Text>
          {query.isError ? <Button onPress={() => void query.refetch()}>{t("shell.retry")}</Button> : null}
        </View>
      ) : null}
      <FlatList
        data={rows}
        keyExtractor={(item) => item.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.list}
        refreshing={query.isRefetching}
        onRefresh={() => void query.refetch()}
        ListEmptyComponent={
          query.isPending ? <LoadingState label={t("common.loading")} />
            : !query.isError ? <EmptyState title={t("shell.noNotifications")} /> : null
        }
        ListFooterComponent={query.hasNextPage ? (
          <Button loading={query.isFetchingNextPage} onPress={() => void query.fetchNextPage()}>{t("navigation.more")}</Button>
        ) : null}
        renderItem={({ item }) => {
          const linked = !!mobileNotificationTarget(item, session.origin);
          const description = item.description ?? [item.actorName, t(notificationMessageKey(item.type))].filter(Boolean).join(" · ");
          return (
            <Pressable
              accessibilityRole={linked || !item.read_at ? "button" : undefined}
              disabled={busy || (!linked && !!item.read_at)}
              onPress={() => void mark(item)}
              style={[styles.row, !item.read_at && styles.unread]}
            >
              <Bell size={19} color={item.read_at ? colors.secondary : colors.accent} />
              <View style={styles.copy}>
                <Text style={styles.title}>{item.title || t(item.ticket_id ? "shell.ticket" : "shell.unnamed")}</Text>
                {description && description !== item.title ? <Text style={styles.muted}>{description}</Text> : null}
              </View>
              {linked ? <ChevronRight size={17} color={colors.secondary} /> : null}
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  page: { flex: 1, backgroundColor: colors.bg },
  toolbar: { marginHorizontal: 16, alignItems: "center", gap: 10, flexDirection: "row", justifyContent: "space-between" },
  muted: { color: colors.secondary, fontSize: 13 },
  error: { color: colors.danger, flex: 1 },
  list: { padding: 16, paddingTop: 4, gap: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 58, padding: 12, borderRadius: 12, borderCurve: "continuous", backgroundColor: colors.card },
  unread: { backgroundColor: colors.selected },
  copy: { flex: 1, gap: 3 },
  title: { color: colors.ink, fontWeight: "600" },
}));
