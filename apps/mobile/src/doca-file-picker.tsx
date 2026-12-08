import { createThemedStyles, useMobileColors } from "./theme";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronRight, FileText, Folder as FolderIcon } from "lucide-react-native";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { Button, Dialog, Portal, Text } from "react-native-paper";
import { EmptyState, LoadingState } from "./chrome";
import { folderPageOptions, folderTitle, sharedFoldersOptions, type FileItem, type Location } from "./file-browser-data";
import { useI18n } from "./locale";
import type { Session } from "./session";

const roots: Location[] = [
  { type: "system", id: "root", name: "" },
  { type: "system", id: "shared", name: "" },
  { type: "system", id: "system", name: "" },
];

export function DocaFilePicker({ session, onFiles, onLocation, accept, single, close }: {
  session: Session | null;
  onFiles: (files: FileItem[]) => boolean;
  onLocation?: (location: Location) => Promise<void>;
  accept?: (file: FileItem) => boolean;
  single?: boolean;
  close: () => void;
}) {
  const styles = useStyles();
  const colors = useMobileColors();
  const { t } = useI18n();
  const { height } = useWindowDimensions();
  const [path, setPath] = useState<Location[]>([]);
  const [selected, setSelected] = useState<FileItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const location = path.at(-1);
  const query = useQuery(folderPageOptions(session, location?.type, location?.id));
  const shared = location?.type === "system" && location.id === "shared";
  const shares = useQuery({ ...sharedFoldersOptions(session), enabled: !!session && shared });
  const entries = shared ? shares.data?.items : query.data?.folders;
  const folders: Location[] = location ? entries ?? [] : roots;
  const files = accept ? (query.data?.files ?? []).filter(accept) : query.data?.files ?? [];
  const error = query.error ?? (shared ? shares.error : null);
  const loading = query.isPending || (shared && shares.isPending);
  return (
    <Portal>
      <Dialog visible dismissable={!saving} onDismiss={close} style={styles.dialog}>
        <Dialog.Title>{location ? folderTitle(location, t) : t("fileManager.chooseDocaFiles")}</Dialog.Title>
        {location ? <Button onPress={() => setPath((current) => current.slice(0, -1))} disabled={saving}>{t("fileManager.back")}</Button> : null}
        <Dialog.ScrollArea>
          <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: Math.min(height * 0.42, 360) }}>
            {location && loading ? <LoadingState label={t("common.loading")} /> : null}
            {error ? (
              <>
                <Text style={styles.error}>{error.message}</Text>
                <Button onPress={() => {
                  void query.refetch();
                  if (shared) void shares.refetch();
                }}>{t("shell.retry")}</Button>
              </>
            ) : null}
            {location && !loading && !error && !folders.length && !files.length ? <EmptyState title={t("fileManager.noMatches")} /> : null}
            {folders.map((folder) => (
              <Pressable key={folder.id} accessibilityRole="button" disabled={saving} style={styles.row} onPress={() => setPath((current) => [...current, folder])}>
                <FolderIcon size={19} color={colors.accent} />
                <Text style={styles.label} numberOfLines={2}>{folderTitle(folder, t)}</Text>
                <ChevronRight size={17} color={colors.secondary} />
              </Pressable>
            ))}
            {files.map((file) => {
              const checked = selected.some((item) => item.id === file.id);
              return (
                <Pressable key={file.id} accessibilityRole={single ? "radio" : "checkbox"} accessibilityState={{ checked }} disabled={saving} style={styles.row} onPress={() => {
                  setNotice("");
                  setSelected((current) => checked ? current.filter(({ id }) => id !== file.id) : single ? [file] : [...current, file]);
                }}>
                  <FileText size={19} color={colors.secondary} />
                  <Text style={styles.label} numberOfLines={2}>{file.name}</Text>
                  {checked ? <Check size={18} color={colors.accent} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </Dialog.ScrollArea>
        {notice ? <Dialog.Content><Text accessibilityLiveRegion="polite" style={styles.error}>{notice}</Text></Dialog.Content> : null}
        <Dialog.Actions style={styles.actions}>
          <Button onPress={close} disabled={saving}>{t("common.cancel")}</Button>
          {onLocation && location && location.type !== "system" && query.isSuccess && !selected.length ? (
            <Button disabled={saving} loading={saving} onPress={async () => {
              setSaving(true);
              setNotice("");
              try {
                await onLocation(location);
                close();
              } catch (error) {
                setNotice(error instanceof Error ? error.message : t("common.failed"));
              } finally {
                setSaving(false);
              }
            }}>{t(location.type === "document" ? "chat.reference" : "fileManager.selectFolder")}</Button>
          ) : null}
          {selected.length ? <Button disabled={saving} onPress={() => {
            if (onFiles(selected)) close();
            else setNotice(t("chat.attachmentLimit"));
          }}>{t("common.confirm")}</Button> : null}
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  dialog: { backgroundColor: colors.card },
  row: { minHeight: 48, flexDirection: "row", alignItems: "center", paddingVertical: 5, gap: 10 },
  label: { flex: 1, color: colors.ink },
  actions: { flexWrap: "wrap" },
  error: { color: colors.danger },
}));
