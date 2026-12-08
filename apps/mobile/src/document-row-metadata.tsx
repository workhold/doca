import { createThemedStyles, useMobileAppearance } from "./theme";
import { Globe, LockKeyhole, UsersRound } from "lucide-react-native";
import { StyleSheet, Text, View } from "react-native";
import type { Resource } from "./api";

import { useI18n } from "./locale";

// Match the Web resource-access-tag colors in resource-metadata.css.
const tags = {
  private: {
    label: "resourceAccess.private", Icon: LockKeyhole,
    light: { ink: "#b33b45", background: "#fdf0f1", border: "#f5d9dd" },
    dark: { ink: "#ff9a99", background: "#44292d", border: "#865254" },
  },
  collaborative: {
    label: "resourceAccess.collaborative", Icon: UsersRound,
    light: { ink: "#3565c7", background: "#edf3ff", border: "#d9e5fc" },
    dark: { ink: "#9db3ff", background: "#263653", border: "#556f9c" },
  },
  public: {
    label: "resourceAccess.public", Icon: Globe,
    light: { ink: "#287b4f", background: "#edf8f1", border: "#d8eddf" },
    dark: { ink: "#7bd3a5", background: "#203d32", border: "#4b7967" },
  },
} as const;

export function DocumentRowMetadata({ state, details }: {
  state: Resource["access_state"];
  details: readonly (string | null | undefined)[];
}) {
  const styles = useStyles();
  const { t } = useI18n();
  const mode = useMobileAppearance() === "dark" ? "dark" : "light";
  const tag = state && Object.hasOwn(tags, state) ? tags[state] : null;
  const colors = tag?.[mode];
  return (
    <View style={styles.row}>
      {tag && colors ? (
        <View style={[styles.tag, { backgroundColor: colors.background, borderColor: colors.border }]}>
          <tag.Icon size={12} color={colors.ink} />
          <Text style={[styles.label, { color: colors.ink }]} numberOfLines={1} ellipsizeMode="tail">
            {t(tag.label)}
          </Text>
        </View>
      ) : null}
      <Text style={styles.detail} numberOfLines={1} ellipsizeMode="tail">
        {details.filter(Boolean).join(" · ")}
      </Text>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  tag: {
    flexDirection: "row", alignItems: "center", maxWidth: "50%", gap: 4,
    borderRadius: 8, borderWidth: 1, paddingHorizontal: 6, paddingVertical: 1,
  },
  label: { flexShrink: 1, fontSize: 11, fontWeight: "600" },
  detail: { flex: 1, minWidth: 0, color: colors.secondary, fontSize: 12 },
}));
