import { createThemedStyles, useMobileColors } from "../src/theme";
import { localeLabel } from "@doca/i18n";
import { Redirect, Stack, useRouter } from "expo-router";
import { Bell, ChevronRight, ClipboardList, Ellipsis, Globe, Languages, LogOut, ScanLine, Server, Settings, UserRound, Users } from "lucide-react-native";
import { Alert, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button, Text } from "react-native-paper";
import { AccountAvatar, useAccountProfile } from "../src/account-avatar";
import { useAuth } from "../src/auth";
import { LoadingState } from "../src/chrome";
import { useI18n } from "../src/locale";

function MenuRow({
  label,
  detail,
  Icon,
  onPress,
}: {
  label: string;
  detail?: string;
  Icon: typeof UserRound;
  onPress: () => void;
}) {
  const styles = useStyles();
  const colors = useMobileColors();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.rowIcon}><Icon color={colors.accent} size={18} /></View>
      <View style={styles.rowCopy}>
        <Text style={styles.rowLabel}>{label}</Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      </View>
      <ChevronRight color={colors.secondary} size={16} />
    </Pressable>
  );
}

export default function MyAccount() {
  const styles = useStyles();
  const colors = useMobileColors();
  const router = useRouter();
  const { ready, session, signOut } = useAuth();
  const { t, locale } = useI18n();
  const { data: profile } = useAccountProfile();

  if (!ready) return <LoadingState label={t("common.loading")} />;
  if (!session) return <Redirect href="/login" />;

  function confirmSignOut() {
    Alert.alert(t("mobile.settings.signOutTitle"), t("mobile.settings.signOutBody"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("account.signOut"), style: "destructive", onPress: () => {
        void signOut().catch((error) => Alert.alert(t("common.failed"), error instanceof Error ? error.message : undefined));
      } },
    ]);
  }

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={styles.page} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: t("mobile.me.title") }} />
      <View style={styles.panel}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("account.profile")} style={({ pressed }) => [styles.identity, pressed && styles.pressed]} onPress={() => router.push("/account")}>
          <AccountAvatar profile={profile} session={session} size={48} />
          <View style={styles.rowCopy}>
            <Text style={styles.name}>{profile?.profileName || session.name}</Text>
            <Text style={styles.detail}>{session.origin}</Text>
          </View>
          <ChevronRight color={colors.secondary} size={16} />
        </Pressable>
        <View style={styles.line} />
        <MenuRow
          label={t("mobile.me.backends")}
          Icon={Server}
          onPress={() => router.push({ pathname: "/settings", params: { section: "servers" } })}
        />
      </View>
      <View style={styles.panel}>
        <MenuRow label={t("shell.notifications")} Icon={Bell} onPress={() => router.push("/notifications")} />
        <View style={styles.line} />
        <MenuRow label={t("ticket.all")} Icon={ClipboardList} onPress={() => router.push("/tickets")} />
        <View style={styles.line} />
        <MenuRow label={t("groups.resourceInvitations")} Icon={Users} onPress={() => router.push("/group-access")} />
        <View style={styles.line} />
        <MenuRow
          label={t("settings.language")}
          detail={t(localeLabel[locale])}
          Icon={Languages}
          onPress={() => router.push({ pathname: "/settings", params: { section: "language" } })}
        />
      </View>
      <View style={styles.panel}>
        <MenuRow label={t("mobile.webWorkspace")} Icon={Globe} onPress={() => router.push("/web-workspace")} />
        <View style={styles.line} />
        <MenuRow label={t("mobile.me.settings")} Icon={Settings} onPress={() => router.push("/settings")} />
        <View style={styles.line} />
        <MenuRow label={t("mobile.settings.scan")} Icon={ScanLine} onPress={() => router.push("/scan")} />
        <View style={styles.line} />
        <MenuRow label={t("navigation.more")} Icon={Ellipsis} onPress={() => router.push("/extensions")} />
      </View>
      <Button icon={() => <LogOut size={16} color={colors.danger} />} textColor={colors.danger} onPress={confirmSignOut}>
        {t("account.signOut")}
      </Button>
    </ScrollView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 18, paddingBottom: 28, gap: 13 },
  panel: {
    backgroundColor: colors.card, borderRadius: 16, borderCurve: "continuous",
    paddingHorizontal: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
  },
  identity: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14 },
  name: { fontSize: 18, fontWeight: "700", color: colors.ink },
  line: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  row: { minHeight: 54, flexDirection: "row", alignItems: "center", paddingVertical: 7, gap: 10 },
  rowIcon: { width: 34, height: 34, borderRadius: 9, borderCurve: "continuous", backgroundColor: colors.bg, alignItems: "center", justifyContent: "center" },
  rowCopy: { flex: 1, minWidth: 0, gap: 3 },
  rowLabel: { fontSize: 15, fontWeight: "600", color: colors.ink },
  detail: { color: colors.secondary, fontSize: 12 },
  pressed: { opacity: 0.65 },
}));
