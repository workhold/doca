import { createThemedStyles } from "../../src/theme";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Settings2, Shield } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { isAccessDenied } from "../../src/api";
import { canCreateLibraryDocument, canManageLibrary, useLibrary } from "../../src/library-data";
import { LibraryTree } from "../../src/library-tree";
import { useI18n } from "../../src/locale";
import { accessRoute, useAccessOverview } from "../../src/permissions/api";
import { CreateResourceButton, FormButton, FormFeedback } from "../../src/resource-forms";

export default function Library() {
  const styles = useStyles();
  const { id, title } = useLocalSearchParams<{ id: string; title?: string }>();
  const router = useRouter();
  const { t } = useI18n();
  const library = useLibrary(id);
  const target = { kind: "library" as const, id };
  const denied = isAccessDenied(library.error);
  const access = useAccessOverview(target, denied);
  const accessData = access.data?.type === "resource" ? access.data.data : undefined;
  const requestable = denied && !access.isError && accessData?.effectiveRequestsEnabled && accessData.requestRoles.length > 0;
  const create = !library.isError && canCreateLibraryDocument(library.data);
  const manage = !library.isError && canManageLibrary(library.data);
  const canViewAccess = !library.isError && library.data?.kind === "library";

  return (
    <View style={styles.page}>
      <Stack.Screen options={{ title: library.data?.title || title || t("mobile.screen.library") }} />
      {create || canViewAccess ? (
        <View style={styles.actions}>
          {create ? <CreateResourceButton kind="document" libraryId={id} /> : null}
          {manage ? (
            <FormButton
              mode="outlined"
              icon={({ color }) => <Settings2 size={18} color={color} />}
              onPress={() => router.push({ pathname: "/library/[id]/settings", params: { id } })}
            >
              {t("nav.librarySettings")}
            </FormButton>
          ) : canViewAccess ? (
            <FormButton mode="outlined" icon={({ color }) => <Shield size={18} color={color} />} onPress={() => router.push(accessRoute(target))}>
              {t("share.title")}
            </FormButton>
          ) : null}
        </View>
      ) : null}
      {library.isError ? (
        <View style={styles.actions}>
          <FormFeedback error={library.error} />
          {requestable ? <FormButton mode="outlined" onPress={() => router.push(accessRoute(target, "request"))}>{t("share.request")}</FormButton> : null}
          <FormButton onPress={() => void library.refetch()}>{t("shell.retry")}</FormButton>
        </View>
      ) : null}
      <LibraryTree key={id} libraryId={id} canArrange={create} refreshLibrary={library.refetch} />
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  page: { flex: 1, backgroundColor: colors.card },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
}));
