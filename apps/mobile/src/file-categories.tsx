import { useRouter } from "expo-router";
import { Archive, FileText, FolderOpen, FolderSymlink, Sparkles } from "lucide-react-native";
import { ScrollView, StyleSheet } from "react-native";
import { colors } from "./chrome";
import { FileBrowserRow } from "./file-browser-row";
import { useI18n } from "./locale";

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
  const router = useRouter();
  const { t } = useI18n();
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      {(system ? systemCategories : categories).map(({ id, label, Icon, ...entry }) => (
        <FileBrowserRow
          key={id}
          title={t(label)}
          detail={"detail" in entry ? t(entry.detail) : undefined}
          icon={<Icon size={24} color={colors.accent} />}
          onOpen={() => router.push({
            pathname: "/folder/[id]",
            params: { id, parentType: "system" },
          })}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { paddingTop: 10 },
});
