import { createThemedStyles, useMobileColors } from "./theme";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Archive, FileText, FolderOpen, FolderSymlink, Sparkles } from "lucide-react-native";
import { Fragment } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { Button, Text } from "react-native-paper";
import { useAuth } from "./auth";

import { sharedFolderRole, sharedFolderScope, sharedFoldersOptions } from "./file-browser-data";
import { FileBrowserRow } from "./file-browser-row";
import { useI18n } from "./locale";
import { usePull } from "./query-cache";

const categories = [
  { id: "root", label: "mobile.files.folders", Icon: FolderOpen },
  { id: "shared", label: "nav.sharedFiles", Icon: FolderSymlink },
  { id: "system", label: "mobile.files.systemFolders", Icon: Archive },
] as const;

const systemCategories = [
  { id: "documents", label: "nav.documents", detail: "fileManager.documentsHelp", Icon: FileText },
  { id: "ai", label: "nav.assistant", detail: "fileManager.aiFolderHelp", Icon: Sparkles },
] as const;

export function FileCategories({ system = false }: { system?: boolean }) {
  const styles = useStyles();
  const colors = useMobileColors();
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useAuth();
  const shares = useQuery({ ...sharedFoldersOptions(session), enabled: !!session && !system });
  const pull = usePull(shares.refetch);
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} refreshControl={system ? undefined : <RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}>
      {(system ? systemCategories : categories).map(({ id, label, Icon, ...entry }) => (
        <Fragment key={id}>
          <FileBrowserRow
            title={t(label)}
            detail={"detail" in entry ? t(entry.detail) : undefined}
            icon={<Icon size={24} color={colors.accent} />}
            onOpen={() => router.push({
              pathname: "/folder/[id]",
              params: { id, parentType: "system" },
            })}
          />
          {id === "shared" ? (
            <View style={styles.shared}>
              {shares.data?.items.slice(0, 3).map((folder) => {
                const scope = sharedFolderScope(folder);
                return (
                  <FileBrowserRow
                    key={folder.id}
                    title={folder.name}
                    detail={[t(sharedFolderRole[folder.role]), scope ? t(scope) : undefined].filter(Boolean).join(" · ")}
                    icon={<FolderOpen size={20} color={colors.secondary} />}
                    onOpen={() => router.push({
                      pathname: "/folder/[id]",
                      params: { id: folder.id, title: folder.name, parentType: "folder", rootFolderId: folder.id },
                    })}
                  />
                );
              })}
              {shares.isError ? (
                <View style={styles.problem}>
                  <Text style={styles.problemText}>{t("fileManager.sharedLoadFailed")}</Text>
                  <Button onPress={() => void shares.refetch()}>{t("shell.retry")}</Button>
                </View>
              ) : null}
            </View>
          ) : null}
        </Fragment>
      ))}
    </ScrollView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { paddingTop: 10 },
  shared: { marginLeft: 24 },
  problem: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12 },
  problemText: { flex: 1, color: colors.secondary },
}));
