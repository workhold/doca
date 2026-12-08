import { createThemedStyles, useMobileColors } from "./theme";
import { useRouter } from "expo-router";
import { Check, ChevronRight, Plus } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { Button, Switch, Text, useTheme, type ButtonProps } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Resource } from "./api";

import { useI18n } from "./locale";

export function CreateResourceButton({ kind, libraryId, compact }: { kind: Resource["kind"]; libraryId?: string; compact?: boolean }) {
  const styles = useStyles();
  const colors = useMobileColors();
  const router = useRouter();
  const { t } = useI18n();
  const label = t(kind === "library" ? "home.newLibrary" : "home.newDocument");
  const openForm = () => router.push({ pathname: "/create-resource", params: libraryId ? { kind, libraryId } : { kind } });
  if (compact) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={openForm} style={styles.compactTarget}>
        {({ pressed }) => (
          <View style={[styles.compactButton, pressed && styles.pressed]}>
            <Plus size={16} color={colors.onAccent} />
            <Text style={styles.compactLabel}>{label}</Text>
          </View>
        )}
      </Pressable>
    );
  }
  return (
    <FormButton
      mode="contained"
      icon={({ color }) => <Plus size={20} color={color} />}
      onPress={openForm}
    >
      {label}
    </FormButton>
  );
}

export function ResourceForm({ children, refresh }: { children: ReactNode; refresh?: { refreshing: boolean; onRefresh: () => void } }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      refreshControl={refresh ? <RefreshControl {...refresh} /> : undefined}
      contentContainerStyle={{
        paddingTop: 16,
        paddingBottom: Math.max(insets.bottom, 16) + 16,
        paddingLeft: Math.max(insets.left, 16),
        paddingRight: Math.max(insets.right, 16),
      }}
    >
      <View style={styles.form}>{children}</View>
    </ScrollView>
  );
}

export function FormSection({ title, children }: { title: string; children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" variant="titleMedium" style={styles.heading}>{title}</Text>
      {children}
    </View>
  );
}

export function FormButton({ contentStyle, ...props }: ButtonProps) {
  const styles = useStyles();
  return <Button {...props} contentStyle={[styles.button, contentStyle]} />;
}

export function FormFeedback({ error, notice }: { error?: Error | null; notice?: string }) {
  const colors = useMobileColors();
  const { t } = useI18n();
  const { colors: themeColors } = useTheme();
  if (!error && !notice) return null;
  return (
    <Text accessibilityRole={error ? "alert" : undefined} accessibilityLiveRegion="polite" style={{ color: error ? themeColors.error : colors.secondary }}>
      {error ? error.message || t("common.failed") : notice}
    </Text>
  );
}

export function FormRow({ label, detail, disabled, onPress }: {
  label: string;
  detail?: string;
  disabled?: boolean;
  onPress?: () => void;
}) {
  const styles = useStyles();
  const colors = useMobileColors();
  const copy = (
    <View style={styles.rowCopy}>
      <Text style={styles.choiceLabel}>{label}</Text>
      {detail ? <Text style={styles.subtle}>{detail}</Text> : null}
    </View>
  );
  if (!onPress) return <View style={styles.row}>{copy}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      {copy}
      <ChevronRight size={18} color={colors.secondary} accessible={false} />
    </Pressable>
  );
}

export function FormChoices<T extends string>({ value, choices, onChange, disabled, leading }: {
  value: T;
  choices: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  leading?: (value: T) => ReactNode;
}) {
  const styles = useStyles();
  const colors = useMobileColors();
  return (
    <View style={styles.choices}>
      {choices.map((choice) => (
        <Pressable
          key={choice.value}
          accessibilityRole="radio"
          accessibilityLabel={choice.label}
          accessibilityState={{ checked: value === choice.value, disabled }}
          disabled={disabled}
          onPress={() => onChange(choice.value)}
          style={({ pressed }) => [styles.choice, value === choice.value && styles.selected, pressed && styles.pressed]}
        >
          {leading?.(choice.value)}
          <Text style={styles.choiceLabel}>{choice.label}</Text>
          {value === choice.value ? <Check size={20} color={colors.accent} accessible={false} /> : null}
        </Pressable>
      ))}
    </View>
  );
}

export function FormToggle({ label, value, disabled, onChange }: {
  label: string;
  value: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => onChange(!value)}
      style={({ pressed }) => [styles.choice, pressed && styles.pressed]}
    >
      <Text style={styles.choiceLabel}>{label}</Text>
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Switch value={value} disabled={disabled} />
      </View>
    </Pressable>
  );
}

const useStyles = createThemedStyles((colors) => ({
  form: { alignSelf: "center", width: "100%", maxWidth: 600, gap: 16 },
  section: { padding: 16, gap: 12, borderRadius: 16, backgroundColor: colors.card, borderColor: colors.line, borderWidth: StyleSheet.hairlineWidth },
  heading: { color: colors.ink, fontWeight: "700" },
  button: { minHeight: 48 },
  compactTarget: { minHeight: 48, flexShrink: 1, justifyContent: "center" },
  compactButton: { minHeight: 34, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 11, flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: colors.action },
  compactLabel: { flexShrink: 1, color: colors.onAccent, fontSize: 13, fontWeight: "600" },
  choices: { gap: 6 },
  choice: { minHeight: 48, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 10, backgroundColor: colors.bg, flexDirection: "row", alignItems: "center", gap: 10 },
  selected: { backgroundColor: colors.selected },
  pressed: { opacity: 0.72 },
  choiceLabel: { flex: 1, color: colors.ink, fontWeight: "500" },
  row: { minHeight: 48, paddingVertical: 8, paddingHorizontal: 12, gap: 8, flexDirection: "row", alignItems: "center", borderRadius: 10, backgroundColor: colors.bg },
  rowCopy: { flex: 1, gap: 2 },
  subtle: { color: colors.secondary },
}));
