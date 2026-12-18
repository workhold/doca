import { createThemedStyles, useMobileColors } from "./theme";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { ChevronDown, ChevronRight } from "lucide-react-native";
import { useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, useWindowDimensions, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { Button, Dialog, List, Portal, Text } from "react-native-paper";
import Animated from "react-native-reanimated";
import { api, isAccessDenied } from "./api";
import { useAuth } from "./auth";
import { EmptyState, LoadingState } from "./chrome";
import { DocumentRowMetadata } from "./document-row-metadata";
import { relativeTime } from "./format";
import { refreshResources } from "./library-data";
import { useLibraryDirectory } from "./library-directory-data";
import { treeBottomPadding, treeExpandWidth, useLibraryDrag } from "./library-drag";
import { canDragDocument, orderedTree, placementAllowed, placements, type Placement, type TreeDocument } from "./library-order";
import { useI18n } from "./locale";
import { usePull } from "./query-cache";
import { formatMessage, ResourceIcon, splitTitleIcon } from "./resource-icon";

type Target = { item: TreeDocument; placement: Placement };
const placementLabels = { before: "tree.placeBefore", inside: "tree.placeInside", after: "tree.placeAfter" } as const;

export function LibraryTree({ libraryId, canArrange, refreshLibrary }: { libraryId: string; canArrange: boolean; refreshLibrary: () => Promise<unknown> }) {
  const styles = useStyles();
  const colors = useMobileColors();
  const router = useRouter();
  const client = useQueryClient();
  const { session } = useAuth();
  const { locale, t } = useI18n();
  const { fontScale } = useWindowDimensions();
  const rowHeight = Math.ceil(64 * Math.max(1, fontScale));
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<TreeDocument | null>(null);
  const [tapTarget, setTapTarget] = useState<TreeDocument | null>(null);
  const [dragged, setDragged] = useState<TreeDocument | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [moving, setMoving] = useState(false);
  const movingRef = useRef(false);
  const [error, setError] = useState("");
  const directory = useLibraryDirectory(libraryId, session, expanded);
  const root = directory.branchStates.get(null)!;
  const pull = usePull(() => Promise.all([directory.refresh(), refreshLibrary()]));
  const { rows, items } = useMemo(() => {
    const nodes = new Map<string, TreeDocument>();
    const controls = new Set<string | null>();
    for (const [parent, branch] of directory.branchStates) {
      for (const item of branch.items) nodes.set(item.id, item);
      if (branch.query.isPending || branch.query.isError || branch.query.data?.nextCursor)
        controls.add(parent);
    }
    return { rows: orderedTree([...nodes.values()], expanded, directory.paged ? controls : undefined), items: nodes };
  }, [directory.branchStates, directory.paged, expanded]);
  const available = canArrange && !root.query.isError &&
    ![...directory.branchStates.values()].some((branch) => branch.query.isFetching || branch.loadingMore);
  const draggableRows = useMemo(() => rows.map(({ item }) => !!item && available && !picked && !moving && canDragDocument(item)), [rows, available, picked, moving]);
  const dragSource = useRef<TreeDocument | null>(null);

  async function arrange(source: TreeDocument, destination: Target) {
    if (!session || !available || movingRef.current || !placementAllowed(items, source, destination.item, destination.placement)) return;
    movingRef.current = true;
    setMoving(true);
    setError("");
    setPicked(null);
    setTapTarget(null);
    try {
      await api(`/resources/${source.id}/arrange`, {
        session,
        body: { version: source.version, targetId: destination.item.id, placement: destination.placement },
      });
      if (destination.placement === "inside") setExpanded((current) => new Set([...current, destination.item.id]));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("common.failed"));
    } finally {
      await refreshResources(client, session.origin, libraryId);
      movingRef.current = false;
      setMoving(false);
    }
  }

  function destinationFor(index: number, placement: Placement) {
    const source = dragSource.current;
    const item = rows[index]?.item;
    return source && item && placementAllowed(items, source, item, placement) ? { item, placement } : null;
  }

  function selectSource(item: TreeDocument) {
    setError("");
    setPicked(item);
  }

  const drag = useLibraryDrag({
    draggableRows, rowHeight,
    start(index) {
      dragSource.current = draggableRows[index] ? rows[index]?.item ?? null : null;
      setDragged(dragSource.current);
      setError("");
    },
    hover(index, placement) {
      setTarget(destinationFor(index, placement));
    },
    end(index, placement) {
      const destination = destinationFor(index, placement);
      if (dragSource.current && destination) void arrange(dragSource.current, destination);
    },
    choose() {
      if (dragSource.current) selectSource(dragSource.current);
    },
    clear() {
      dragSource.current = null;
      setDragged(null);
      setTarget(null);
    },
  });

  const errorBeforeDisplay = isAccessDenied(root.query.error) ? root.query.error
    : !root.query.data ? directory.capability.error || root.query.error : null;
  if (errorBeforeDisplay) {
    return (
      <View style={styles.page}>
        <EmptyState title={errorBeforeDisplay.message} />
        <Button onPress={pull.onRefresh}>{t("shell.retry")}</Button>
      </View>
    );
  }
  if (!root.query.data) return <LoadingState label={t("common.loading")} />;
  const queryError = directory.capability.error || root.query.error;

  const tapPlacements = picked && tapTarget ? placements.filter((placement) => placementAllowed(items, picked, tapTarget, placement)) : [];
  return (
    <View style={styles.page}>
      {moving || error || queryError || root.query.data.truncated ? (
        <Text accessibilityLiveRegion="polite" style={[styles.status, (error || queryError) && styles.error]}>
          {moving ? t("tree.arranging") : error || queryError?.message || t("tree.tooLarge")}
        </Text>
      ) : null}
      {picked ? (
        <View style={styles.pickBar}>
          <Text style={styles.pickCopy}>{t("tree.chooseTarget", { title: picked.title })}</Text>
          <Button onPress={() => setPicked(null)}>{t("common.cancel")}</Button>
        </View>
      ) : null}
      <GestureDetector gesture={drag.gesture}>
        <Animated.View style={styles.list} onLayout={({ nativeEvent: { layout } }) => {
          drag.size.value = { width: layout.width, height: layout.height };
        }}>
          <Animated.FlatList
            ref={drag.list}
            data={rows}
            keyExtractor={(row) => row.item ? row.item.id : "page:" + (row.parentId ?? "root")}
            getItemLayout={(_, index) => ({ index, length: rowHeight, offset: rowHeight * index })}
            contentContainerStyle={styles.listContent}
            onScroll={drag.onScroll}
            scrollEventThrottle={16}
            scrollEnabled={!dragged}
            refreshControl={<RefreshControl enabled={!picked && !moving && !dragged} refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
            ListEmptyComponent={<EmptyState title={t("library.emptyTitle")} />}
            renderItem={({ item: row, index }) => {
              if (!row.item) {
                const branch = directory.branchStates.get(row.parentId)!;
                const loading = branch.query.isPending || branch.loadingMore;
                const failure = branch.query.error || branch.continuationError;
                return (
                  <View style={[styles.row, { height: rowHeight, paddingLeft: 6 + Math.min(row.depth, 6) * 13 }]}>
                    {failure && <Text numberOfLines={2} style={styles.pageError}>{failure.message}</Text>}
                    <Button disabled={loading || !!dragged || moving} onPress={() => {
                      if (branch.query.isError) void branch.query.refetch();
                      else void directory.loadMore(row.parentId);
                    }}>
                      {t(loading ? "common.loading" : failure ? "shell.retry" : "common.more")}
                    </Button>
                  </View>
                );
              }
              const { item } = row;
              const { icon, text } = splitTitleIcon(item.title);
              const title = text || t("shell.untitled");
              const drop = target?.item.id === item.id ? target.placement : null;
              const placementOptions = picked ? placements.some((placement) => placementAllowed(items, picked, item, placement)) : false;
              const disabled = dragged !== null || (picked ? !placementOptions : item.role === "none");
              return (
                <View style={[
                  styles.row, { height: rowHeight, paddingLeft: 6 + Math.min(row.depth, 6) * 13 },
                  (drop === "inside" || picked?.id === item.id) && styles.inside,
                  dragged?.id === item.id && styles.source,
                ]}>
                  <List.Item
                    style={styles.item}
                    title={title}
                    titleNumberOfLines={1}
                    left={() => <View style={styles.icon}><ResourceIcon resource={item} icon={icon} /></View>}
                    description={() => (
                      <DocumentRowMetadata
                        state={item.access_state}
                        details={[t(formatMessage[item.format]), relativeTime(item.updated_at, locale)]}
                      />
                    )}
                    titleStyle={styles.title}
                    disabled={disabled}
                    accessibilityState={{ disabled }}
                    accessibilityActions={draggableRows[index] ? [{ name: "move", label: t("tree.moveSource", { title }) }] : undefined}
                    onAccessibilityAction={({ nativeEvent }) => {
                      if (nativeEvent.actionName === "move" && draggableRows[index]) selectSource(item);
                    }}
                    onPress={() => {
                      if (picked) setTapTarget(item);
                      else router.push({ pathname: "/document/[id]", params: { id: item.id, title: item.title } });
                    }}
                  />
                  {row.hasChildren ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={title}
                      accessibilityState={{ expanded: row.expanded }}
                      disabled={!!dragged}
                      style={({ pressed }) => [styles.expand, pressed && styles.pressed]}
                      onPress={() => setExpanded((current) => {
                        const next = new Set(current);
                        if (next.has(item.id)) next.delete(item.id);
                        else next.add(item.id);
                        return next;
                      })}
                    >
                      {row.expanded ? <ChevronDown color={colors.secondary} size={18} /> : <ChevronRight color={colors.secondary} size={18} />}
                    </Pressable>
                  ) : <View style={styles.expand} />}
                  {drop === "before" || drop === "after" ? <View pointerEvents="none" style={[styles.dropLine, drop === "before" ? styles.top : styles.bottom]} /> : null}
                </View>
              );
            }}
          />
          {dragged ? (
            <Animated.View pointerEvents="none" style={[styles.preview, drag.previewStyle]}>
              <Text numberOfLines={1} style={styles.previewTitle}>{dragged.title}</Text>
              {target ? <Text numberOfLines={1} style={styles.previewHint}>{t(placementLabels[target.placement])}</Text> : null}
              {target && dragged.access_mode === "inherit" && (target.placement === "inside" ? target.item.id : target.item.parent_id) !== dragged.parent_id ? (
                <Text numberOfLines={1} style={styles.previewHint}>{t("tree.followParent")}</Text>
              ) : null}
            </Animated.View>
          ) : null}
        </Animated.View>
      </GestureDetector>
      {picked && tapTarget ? (
        <Portal>
          <Dialog visible onDismiss={() => setTapTarget(null)}>
            <Dialog.Title>{tapTarget.title}</Dialog.Title>
            {picked.access_mode === "inherit" && tapPlacements.some((placement) => (placement === "inside" ? tapTarget.id : tapTarget.parent_id) !== picked.parent_id) ? (
              <Dialog.Content><Text>{t("tree.followParent")}</Text></Dialog.Content>
            ) : null}
            <Dialog.Content>
              {tapPlacements.map((placement) => (
                <Button key={placement} onPress={() => void arrange(picked, { item: tapTarget, placement })}>
                  {t(placementLabels[placement])}
                </Button>
              ))}
            </Dialog.Content>
            <Dialog.Actions><Button onPress={() => setTapTarget(null)}>{t("common.cancel")}</Button></Dialog.Actions>
          </Dialog>
        </Portal>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  page: { flex: 1, backgroundColor: colors.card },
  list: { flex: 1 },
  pageError: { flex: 1, color: colors.danger },
  listContent: { paddingBottom: treeBottomPadding },
  row: {
    flexDirection: "row", alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft, backgroundColor: colors.card,
  },
  item: { flex: 1, paddingRight: 0 },
  icon: { marginLeft: 4, alignSelf: "center" },
  title: { color: colors.ink, fontSize: 16 },
  expand: { width: treeExpandWidth, height: "100%", alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.55 },
  dropLine: { position: "absolute", height: 3, left: 12, right: 8, borderRadius: 2, backgroundColor: colors.accent },
  top: { top: 0 },
  bottom: { bottom: 0 },
  inside: { backgroundColor: colors.selected },
  source: { opacity: 0.45 },
  preview: {
    position: "absolute", right: 48, top: 0, maxWidth: "66%", paddingHorizontal: 10, paddingVertical: 4,
    borderRadius: 8, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.accent,
  },
  previewTitle: { color: colors.ink, fontWeight: "600", fontSize: 13 },
  previewHint: { color: colors.accent, fontSize: 11 },
  status: { paddingHorizontal: 16, paddingVertical: 8, color: colors.secondary },
  error: { color: colors.danger },
  pickBar: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, backgroundColor: colors.selected },
  pickCopy: { flex: 1, color: colors.ink },
}));
