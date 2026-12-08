import { createThemedStyles, useMobileColors } from "./theme";
import { ChevronRight, Ellipsis, Square, SquareCheck } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "react-native-paper";

import { useI18n } from "./locale";

export function FileBrowserRow({
  title, detail, icon, onOpen, onMenu, disabled, selected,
}: {
  title: string;
  detail?: string;
  icon: ReactNode;
  onOpen: () => void;
  onMenu?: () => void;
  disabled?: boolean;
  selected?: boolean;
}) {
  const styles = useStyles();
  const colors = useMobileColors();
  const { t } = useI18n();
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole={selected === undefined ? "button" : "checkbox"}
        accessibilityState={selected === undefined ? undefined : { checked: selected }}
        accessibilityLabel={detail ? `${title}, ${detail}` : title}
        disabled={disabled}
        onPress={onOpen}
        style={({ pressed }) => [styles.main, selected && styles.selected, pressed && styles.pressed]}
      >
        <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={styles.leading}>
          {icon}
        </View>
        <View style={styles.copy}>
          <Text numberOfLines={2} style={styles.title}>{title}</Text>
          {detail ? <Text numberOfLines={2} style={styles.detail}>{detail}</Text> : null}
        </View>
        {selected !== undefined ? (
          selected ? <SquareCheck size={21} color={colors.accent} /> : <Square size={21} color={colors.secondary} />
        ) : !onMenu ? <ChevronRight size={17} color={colors.secondary} /> : null}
      </Pressable>
      {onMenu ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("mobile.files.itemActions", { name: title })}
          disabled={disabled}
          onPress={onMenu}
          style={({ pressed }) => [styles.menu, pressed && styles.pressed]}
        >
          <Ellipsis size={21} color={colors.secondary} />
        </Pressable>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  row: { flexDirection: "row", alignItems: "center", backgroundColor: colors.card, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  main: { flex: 1, minHeight: 63, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8, paddingLeft: 16, paddingRight: 12 },
  leading: { width: 38, height: 38, alignItems: "center", justifyContent: "center" },
  copy: { flex: 1, gap: 2 },
  title: { color: colors.ink, fontSize: 15, fontWeight: "600" },
  detail: { color: colors.secondary, fontSize: 12 },
  menu: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center", marginRight: 4 },
  pressed: { backgroundColor: colors.bg },
  selected: { backgroundColor: colors.selected },
}));
