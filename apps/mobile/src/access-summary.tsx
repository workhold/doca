import { createThemedStyles } from "./theme";
import { StyleSheet, Text, View } from "react-native";

import { useI18n } from "./locale";

export function AccessSummary({ role, scope, note }: { role: string; scope?: string; note?: string }) {
  const styles = useStyles();
  const { t } = useI18n();
  return (
    <View style={styles.summary}>
      <View style={styles.row}>
        <Text style={styles.label}>{t("fileManager.myPermission")}</Text>
        <Text style={styles.value}>{role}</Text>
      </View>
      {scope ? (
        <View style={styles.row}>
          <Text style={styles.label}>{t("resourceAccess.scope")}</Text>
          <Text style={styles.value}>{scope}</Text>
        </View>
      ) : null}
      {note ? <Text style={styles.label}>{note}</Text> : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  summary: { padding: 14, gap: 9, backgroundColor: colors.bg, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 12 },
  label: { color: colors.secondary, fontSize: 13, flexShrink: 1 },
  value: { color: colors.ink, fontSize: 14, fontWeight: "600", flexShrink: 1, textAlign: "right" },
}));
