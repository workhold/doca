import { Globe, LockKeyhole, UsersRound } from "lucide-react-native";
import { StyleSheet, Text, View } from "react-native";
import type { Resource } from "./api";
import { colors } from "./chrome";
import { useI18n } from "./locale";

const tags = {
  private: { label: "resourceAccess.private", Icon: LockKeyhole, ink: colors.secondary, background: colors.lineSoft },
  collaborative: { label: "resourceAccess.collaborative", Icon: UsersRound, ink: "#234f9a", background: colors.selected },
  public: { label: "resourceAccess.public", Icon: Globe, ink: "#12644e", background: "#e4f5ee" },
} as const;

export function ResourceAccessTag({ state }: { state: Resource["access_state"] }) {
  const { t } = useI18n();
  if (!state || !Object.hasOwn(tags, state)) return null;
  const { label, Icon, ink, background } = tags[state];
  return (
    <View style={[styles.tag, { backgroundColor: background }]}>
      <Icon size={12} color={ink} />
      <Text style={[styles.label, { color: ink }]}>{t(label)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tag: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
  label: { fontSize: 11, fontWeight: "600" },
});
