import { createThemedStyles } from "./theme";
import { Globe, LockKeyhole, UsersRound } from "lucide-react-native";
import { StyleSheet, Text, View } from "react-native";
import type { Resource } from "./api";

import { useI18n } from "./locale";

// Match the Web resource-access-tag colors in resource-metadata.css.
const tags = {
  private: {
    label: "resourceAccess.private", Icon: LockKeyhole,
    ink: "#b33b45", background: "#fdf0f1", border: "#f5d9dd",
  },
  collaborative: {
    label: "resourceAccess.collaborative", Icon: UsersRound,
    ink: "#3565c7", background: "#edf3ff", border: "#d9e5fc",
  },
  public: {
    label: "resourceAccess.public", Icon: Globe,
    ink: "#287b4f", background: "#edf8f1", border: "#d8eddf",
  },
} as const;

export function DocumentRowMetadata({ state, details }: {
  state: Resource["access_state"];
  details: readonly (string | null | undefined)[];
}) {
  const styles = useStyles();
  const { t } = useI18n();
  const tag = state && Object.hasOwn(tags, state) ? tags[state] : null;
  return (
    <View style={styles.row}>
      {tag ? (
        <View style={[styles.tag, { backgroundColor: tag.background, borderColor: tag.border }]}>
          <tag.Icon size={12} color={tag.ink} />
          <Text style={[styles.label, { color: tag.ink }]} numberOfLines={1} ellipsizeMode="tail">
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
