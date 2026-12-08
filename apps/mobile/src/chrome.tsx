import { createThemedStyles, useMobileColors } from "./theme";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "react-native-paper";

export function Card({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return <View style={styles.card}>{children}</View>;
}

export function EmptyState({ title, detail }: { title: string; detail?: string }) {
  const styles = useStyles();
  const colors = useMobileColors();
  return (
    <View style={styles.empty}>
      <Text variant="titleMedium" style={{ color: colors.ink, textAlign: "center" }}>
        {title}
      </Text>
      {detail ? (
        <Text variant="bodyMedium" style={styles.detail}>
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

export function LoadingState({ label = "正在加载…" }: { label?: string }) {
  const styles = useStyles();
  return (
    <Text variant="bodyLarge" style={styles.loading}>
      {label}
    </Text>
  );
}

const useStyles = createThemedStyles(colors => ({
  card: {
    marginHorizontal: 16,
    marginTop: 8,
    borderRadius: 8,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    overflow: "hidden",
  },
  empty: { alignItems: "center", marginTop: 72, paddingHorizontal: 32, gap: 8 },
  detail: { color: colors.muted, textAlign: "center" },
  loading: { margin: 24, color: colors.muted },
}));
