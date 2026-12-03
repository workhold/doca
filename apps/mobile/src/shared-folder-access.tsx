import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Shield } from "lucide-react-native";
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button, Text } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { AccessSummary } from "./access-summary";
import { api } from "./api";
import { useAuth } from "./auth";
import { colors, LoadingState } from "./chrome";
import { sharedFolderRole, sharedFolderScope, type SharedFolder } from "./file-browser-data";
import { useI18n } from "./locale";

type Sharing = {
  role: SharedFolder["role"];
  owner: { id: string; display_name: string } | null;
  members: { user_id: string; display_name: string; role: "admin" | "reader" }[];
};

export function SharedFolderAccess({ folder, inherited }: { folder: SharedFolder; inherited: boolean }) {
  const { t } = useI18n();
  const { session } = useAuth();
  const [open, setOpen] = useState(false);
  const sharing = useQuery({
    queryKey: ["files", session?.origin, "folder-shares", folder.id],
    enabled: !!session && open && folder.parent_id === "shared",
    staleTime: 0,
    queryFn: ({ signal }) => api<Sharing>(`/files/folders/${encodeURIComponent(folder.id)}/shares`, { session, signal }),
  });
  const scope = sharedFolderScope(folder);
  const role = t(sharedFolderRole[sharing.data?.role ?? folder.role]);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t("sharingUi.title")}, ${role}`}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.entry, pressed && styles.pressed]}
      >
        <Shield size={18} color={colors.accent} />
        <Text style={styles.entryLabel}>{t("sharingUi.title")}</Text>
        <Text style={styles.muted}>{role}</Text>
        <ChevronRight size={16} color={colors.secondary} />
      </Pressable>
      {open ? (
        <Modal animationType="slide" onRequestClose={() => setOpen(false)}>
          <SafeAreaView style={styles.page}>
            <View style={styles.heading}>
              <Text accessibilityRole="header" style={styles.title}>{folder.name}</Text>
              <Button onPress={() => setOpen(false)}>{t("dialog.close")}</Button>
            </View>
            <ScrollView contentContainerStyle={styles.content}>
              <AccessSummary role={role} scope={scope ? t(scope) : undefined} note={inherited ? t("permissionsUi.inherited") : undefined} />
              {sharing.isLoading ? <LoadingState label={t("common.loading")} /> : null}
              {sharing.isError ? (
                <View>
                  <Text style={styles.muted}>{sharing.error.message}</Text>
                  <Button onPress={() => void sharing.refetch()}>{t("shell.retry")}</Button>
                </View>
              ) : null}
              {folder.parent_id === "shared" && sharing.isSuccess ? (
                <>
                  <Text style={styles.section}>{t("permissionsUi.collaborators")}</Text>
                  {sharing.data.owner ? (
                    <View style={styles.member}>
                      <Text style={styles.name}>{sharing.data.owner.display_name}</Text>
                      <Text style={styles.muted}>{t("role.owner")}</Text>
                    </View>
                  ) : null}
                  {sharing.data.members.map((member) => (
                    <View key={member.user_id} style={styles.member}>
                      <Text style={styles.name}>{member.display_name}</Text>
                      <Text style={styles.muted}>{t(sharedFolderRole[member.role])}</Text>
                    </View>
                  ))}
                </>
              ) : null}
            </ScrollView>
          </SafeAreaView>
        </Modal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  entry: { minHeight: 48, paddingHorizontal: 14, marginHorizontal: 12, marginBottom: 6, flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 10, backgroundColor: colors.card },
  pressed: { backgroundColor: colors.selected },
  entryLabel: { flex: 1, color: colors.ink, fontWeight: "600" },
  page: { flex: 1, backgroundColor: colors.card },
  heading: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, gap: 12 },
  title: { flex: 1, fontWeight: "700", fontSize: 20, color: colors.ink },
  content: { padding: 16, gap: 10 },
  section: { color: colors.ink, fontWeight: "700", marginTop: 10 },
  member: { flexDirection: "row", gap: 8, justifyContent: "space-between", alignItems: "center", minHeight: 42, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  name: { flexShrink: 1, color: colors.ink },
  muted: { flexShrink: 1, color: colors.secondary, fontSize: 13 },
});
