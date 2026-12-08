import { createThemedStyles, useMobileColors } from "./theme";
import { FlashList } from "@shopify/flash-list";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Folder } from "lucide-react-native";
import { useRef, useState } from "react";
import { Modal, StyleSheet, View } from "react-native";
import { Button, Text } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, ApiError } from "./api";
import { EmptyState, LoadingState } from "./chrome";
import { fileRowPath, folderPageOptions, sharedFoldersOptions, type FileRow, type Location } from "./file-browser-data";
import { FileBrowserRow } from "./file-browser-row";
import { useI18n } from "./locale";
import type { Session } from "./session";

export function FileDestinationDialog({
  target, operation, session, onClose, onSaved,
}: {
  target: FileRow;
  operation: "move" | "copy";
  session: Session;
  onClose: () => void;
  onSaved: () => void;
}) {
  const styles = useStyles();
  const colors = useMobileColors();
  const { t } = useI18n();
  const client = useQueryClient();
  const insets = useSafeAreaInsets();
  const [trail, setTrail] = useState<Location[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const current = trail.at(-1);
  const copying = operation === "copy";
  const atSharedRoot = current?.type === "system" && current.id === "shared";
  const options = folderPageOptions(session, current?.type, current?.id);
  const page = useQuery(options);
  const shares = useQuery({ ...sharedFoldersOptions(session), enabled: atSharedRoot });
  const paths = current
    ? (page.data?.folders ?? [])
        .filter((folder) => !folder.virtual && !folder.locked && folder.id !== target.id)
        .filter((folder) => !atSharedRoot || shares.data?.items.some((share) => share.id === folder.id && share.role !== "reader"))
        .map((folder) => ({ type: folder.type, id: folder.id, name: folder.name }))
    : [
        { type: "system", id: "root", name: t("nav.files") },
        { type: "system", id: "shared", name: t("nav.sharedFiles") },
      ] satisfies Location[];
  const directoryError = page.error ?? (atSharedRoot ? shares.error : null);
  const childrenLoading = !!current && (page.isPending || (atSharedRoot && shares.isPending));
  const sourceParent = !copying && page.data?.[target.kind === "folder" ? "folders" : "files"]
    .some((entry) => entry.id === target.id);

  function changeTrail(next: Location[]) {
    setError("");
    setTrail(next);
  }

  async function save() {
    if (!current || !page.data || sourceParent || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const destination = await client.fetchQuery({ ...options, staleTime: 0 });
      const entries = [...destination.folders.filter((folder) => !folder.virtual), ...destination.files];
      if (!copying && entries.some((entry) => entry.id === target.id)) {
        throw new Error(t("mobile.files.sameFolder"));
      }
      if (entries.some((entry) => entry.name === target.name)) {
        throw new Error(t("fileManager.nameExists", { name: target.name }));
      }
      const destinationBody = target.kind === "folder"
        ? { parentId: current.id === "root" ? null : current.id }
        : { parentType: current.type, parentId: current.id };
      await api(`${fileRowPath(target)}${copying ? "/copy" : ""}`, {
        method: copying ? "POST" : "PATCH",
        body: copying ? destinationBody : { ...destinationBody, version: target.version },
        session,
      });
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t(copying ? "fileManager.copyFailed" : "fileManager.moveFailed"));
      if (reason instanceof ApiError && reason.status === 409) {
        void client.invalidateQueries({ queryKey: ["files", session.origin] });
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal
      visible
      animationType="slide"
      onRequestClose={() => {
        if (!submitting.current) onClose();
      }}
    >
      <View accessibilityViewIsModal style={[styles.page, { paddingTop: insets.top, paddingBottom: Math.max(12, insets.bottom) }]}>
        <View style={styles.header}>
          <View style={styles.heading}>
            <Text variant="titleLarge" accessibilityRole="header">{t(copying ? "fileManager.copyToDialog" : "fileManager.moveToDialog")}</Text>
            <Text style={styles.detail} numberOfLines={2}>{target.name}</Text>
          </View>
          <Button disabled={busy} onPress={onClose}>{t("common.cancel")}</Button>
        </View>
        {current ? (
          <View style={styles.path}>
            <Button
              compact
              icon={() => <ArrowLeft size={18} color={colors.accent} />}
              disabled={busy}
              accessibilityLabel={t("fileManager.parent")}
              onPress={() => changeTrail(trail.slice(0, -1))}
              style={styles.parent}
            >
              {t("fileManager.parent")}
            </Button>
            <Text style={styles.pathText} numberOfLines={2}>{trail.map((part) => part.name).join(" / ")}</Text>
          </View>
        ) : null}
        <FlashList
          data={paths}
          estimatedItemSize={63}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <FileBrowserRow
              title={item.name}
              disabled={busy}
              icon={<Folder size={23} color={colors.accent} />}
              onOpen={() => changeTrail([...trail, item])}
            />
          )}
          ListHeaderComponent={directoryError ? (
            <View style={styles.errorRow}>
              <Text accessibilityLiveRegion="polite" style={[styles.detail, styles.error]}>{directoryError.message}</Text>
              <Button onPress={() => {
                void page.refetch();
                if (atSharedRoot) void shares.refetch();
              }}>{t("shell.retry")}</Button>
            </View>
          ) : null}
          ListEmptyComponent={childrenLoading ? <LoadingState label={t("fileManager.loading")} />
            : !directoryError ? <EmptyState title={t("mobile.files.noSubfolders")} /> : null}
        />
        <View style={styles.footer}>
          {error || sourceParent ? (
            <Text accessibilityLiveRegion="polite" style={error ? styles.error : styles.detail}>
              {error || t("mobile.files.sameFolder")}
            </Text>
          ) : null}
          <Button
            mode="contained"
            disabled={!current || !page.data || !!directoryError || !!sourceParent || busy}
            loading={busy}
            contentStyle={styles.moveButton}
            onPress={() => void save()}
          >
            {t(copying ? "fileManager.copyHere" : "mobile.files.moveHere")}
          </Button>
        </View>
      </View>
    </Modal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  page: { flex: 1, backgroundColor: colors.bg },
  header: { minHeight: 65, flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 8, gap: 8, backgroundColor: colors.card },
  heading: { flex: 1, gap: 2 },
  detail: { color: colors.secondary },
  path: { paddingVertical: 6, paddingHorizontal: 12, backgroundColor: colors.card, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  parent: { alignSelf: "flex-start" },
  pathText: { color: colors.secondary, marginHorizontal: 4, paddingBottom: 4 },
  errorRow: { paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 8 },
  footer: { paddingHorizontal: 16, paddingTop: 10, gap: 8 },
  moveButton: { minHeight: 44 },
  error: { color: colors.danger },
}));
