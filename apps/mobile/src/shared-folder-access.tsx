import { createThemedStyles, useMobileColors } from "./theme";
import { useRouter } from "expo-router";
import { ChevronRight, Shield } from "lucide-react-native";
import { Pressable, StyleSheet } from "react-native";
import { Text } from "react-native-paper";

import { sharedFolderRole, sharedFolderScope, type SharedFolder } from "./file-browser-data";
import { useI18n } from "./locale";
import { accessRoute } from "./permissions/api";

export function SharedFolderAccess({ folder, inherited }: { folder: SharedFolder; inherited: boolean }) {
  const styles = useStyles();
  const colors = useMobileColors();
  const { t } = useI18n();
  const router = useRouter();
  const scope = sharedFolderScope(folder);
  const role = t(sharedFolderRole[folder.role]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[t("sharingUi.title"), folder.name, role, scope ? t(scope) : undefined].filter(Boolean).join(", ")}
      onPress={() => router.push(accessRoute({ kind: "folder", id: folder.id }))}
      style={({ pressed }) => [styles.entry, pressed && styles.pressed]}
    >
      <Shield size={18} color={colors.accent} />
      <Text style={styles.entryLabel}>{t("sharingUi.title")}</Text>
      <Text style={styles.muted}>{inherited ? t("permissionsUi.inherited") : role}</Text>
      <ChevronRight size={16} color={colors.secondary} />
    </Pressable>
  );
}

const useStyles = createThemedStyles((colors) => ({
  entry: { minHeight: 48, paddingHorizontal: 14, marginHorizontal: 12, marginBottom: 6, flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 10, backgroundColor: colors.card },
  pressed: { backgroundColor: colors.selected },
  entryLabel: { flex: 1, color: colors.ink, fontWeight: "600" },
  muted: { flexShrink: 1, color: colors.secondary, fontSize: 13 },
}));
