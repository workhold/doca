import { createThemedStyles, useMobileColors } from "../src/theme";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from "react-native";
import { Text } from "react-native-paper";
import { htmlLang, localeLabel, locales } from "@doca/i18n";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { appearanceOptions, type Appearance } from "../../../packages/core/src/shared/appearance";
import { useAuth } from "../src/auth";
import { api } from "../src/api";
import { useAccountProfile } from "../src/account-avatar";
import { useI18n } from "../src/locale";
import { normalizeOrigin } from "../src/session";
import { usePhoneBetas } from "../src/use-phone-betas";

export default function Settings() {
  const styles = useStyles();
  const colors = useMobileColors();
  const router = useRouter();
  const { section } = useLocalSearchParams<{ section?: string }>();
  const { session, accounts, switchServer, signOut } = useAuth();
  const { locale, setLocale, t } = useI18n();
  const client = useQueryClient();
  const { data: profile } = useAccountProfile();
  const phone = usePhoneBetas();
  const appearance = useMutation({
    mutationFn: (theme: Appearance) => {
      const preferences = profile!.preferences;
      return api("/me/preferences", {
        session, method: "PUT", body: {
          version: preferences.version,
          theme,
          density: preferences.density,
          defaultSort: preferences.default_sort,
          sortOrder: preferences.sort_order,
        },
      });
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["me", session?.origin] }),
  });
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [switching, setSwitching] = useState(false);
  const switchPending = useRef(false);
  const showLanguage = section !== "servers";
  const showServers = section !== "language";
  const showAppearance = showLanguage && showServers && !!profile;
  const title = section === "servers" ? t("mobile.me.backends")
    : section === "language" ? t("settings.language") : t("mobile.me.settings");

  async function chooseServer(origin: string) {
    if (switchPending.current || session?.origin === origin) return;
    switchPending.current = true;
    setSwitching(true);
    setError("");
    try {
      await switchServer(origin);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("common.failed"));
    } finally {
      switchPending.current = false;
      setSwitching(false);
    }
  }

  async function addServer() {
    setError("");
    try {
      const origin = normalizeOrigin(draft);
      if (accounts.some((account) => account.origin === origin)) {
        await chooseServer(origin);
        return;
      }
      router.push({ pathname: "/login", params: { add: "1", origin } });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("mobile.settings.invalidServer"));
    }
  }

  function logout() {
    Alert.alert(t("mobile.settings.signOutTitle"), t("mobile.settings.signOutBody"), [
      { text: t("mobile.settings.cancel"), style: "cancel" },
      { text: t("mobile.settings.signOut"), style: "destructive", onPress: () => {
        void signOut().catch((error) => Alert.alert(t("common.failed"), error instanceof Error ? error.message : undefined));
      } },
    ]);
  }

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" style={styles.page} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title }} />
      {showAppearance && (
        <>
          <Text style={styles.section} accessibilityRole="header">{t("settings.appearance")}</Text>
          <View style={styles.card} accessibilityRole="radiogroup" accessibilityLabel={t("settings.themeGroup")}>
            {appearanceOptions.map((option) => {
              const current = profile.preferences.theme === option;
              return (
                <Pressable
                  key={option}
                  style={styles.row}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: current, disabled: appearance.isPending }}
                  disabled={appearance.isPending}
                  onPress={() => { if (!current) appearance.mutate(option); }}
                >
                  <Text style={[styles.name, styles.rowCopy]}>{t(`settings.theme.${option}`)}</Text>
                  {current && <Text style={styles.mark}>{t("mobile.settings.current")}</Text>}
                </Pressable>
              );
            })}
            {appearance.error && <Text accessibilityLiveRegion="polite" style={styles.error}>{appearance.error.message}</Text>}
          </View>
        </>
      )}
      {showAppearance && (
        <>
          <Text style={styles.section} accessibilityRole="header">{t("settings.phoneExperiments")}</Text>
          <View style={styles.card}>
            {([
              ["editor", t("settings.phoneEditor"), t("settings.phoneEditorHint")],
              ["ai", t("settings.phoneAI"), t("settings.phoneAIHint")],
            ] as const).map(([name, label, hint]) => (
              <View style={styles.row} key={name}>
                <View style={[styles.rowCopy, styles.experiment]}>
                  <Text style={styles.name}>{label}</Text>
                  <Text style={styles.description}>{hint}</Text>
                </View>
                <Switch
                  accessibilityLabel={label}
                  accessibilityHint={hint}
                  value={phone.flags[name]}
                  disabled={phone.disabled}
                  onValueChange={value => phone.set({ name, value })}
                />
              </View>
            ))}
            {phone.failed && <Text accessibilityRole="alert" style={styles.error}>{t("settings.phoneStorageError")}</Text>}
          </View>
        </>
      )}
      {showLanguage ? (
        <>
          <Text style={styles.section}>{t("settings.language")}</Text>
          <View style={styles.card}>
            {locales.map((code) => (
              <Pressable
                key={code}
                style={styles.row}
                accessibilityRole="radio"
                accessibilityLanguage={htmlLang(code)}
                accessibilityState={{ checked: locale === code }}
                onPress={() => void setLocale(code)}
              >
                <Text style={styles.name}>{t(localeLabel[code])}</Text>
                <Text style={styles.mark}>{locale === code ? t("mobile.settings.current") : ""}</Text>
              </Pressable>
            ))}
            <Text style={styles.note}>{t("settings.language.hint")}</Text>
          </View>
        </>
      ) : null}
      {showServers ? (
        <>
          <Text style={styles.section}>{t("mobile.settings.currentServer")}</Text>
          <View style={styles.card}>
            <Text style={styles.name}>{session?.name || t("mobile.settings.signedOut")}</Text>
            <Text style={styles.origin}>{session?.origin}</Text>
          </View>
          <Text style={styles.section}>{t("mobile.settings.savedServers")}</Text>
          <View style={styles.card}>
            {accounts.map((account) => {
              const current = account.origin === session?.origin;
              return (
                <Pressable
                  key={account.origin}
                  style={styles.row}
                  accessibilityRole="button"
                  accessibilityState={{ selected: current, disabled: switching || current }}
                  disabled={switching || current}
                  onPress={() => void chooseServer(account.origin)}
                >
                  <View style={styles.rowCopy}>
                    <Text style={styles.name}>{account.name}</Text>
                    <Text style={styles.origin} numberOfLines={1}>{account.origin}</Text>
                  </View>
                  <Text style={styles.mark}>{current ? t("mobile.settings.current") : t("mobile.settings.switch")}</Text>
                </Pressable>
              );
            })}
            {!accounts.length ? <Text style={styles.origin}>{t("mobile.settings.noneSaved")}</Text> : null}
          </View>
          <Text style={styles.section}>{t("mobile.settings.addServer")}</Text>
          <View style={styles.card}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel={t("mobile.settings.addServer")}
              placeholder="https://example.com"
              placeholderTextColor={colors.muted}
              style={styles.input}
            />
            {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
            <Pressable accessibilityRole="button" style={styles.button} disabled={switching} onPress={() => void addServer()}>
              <Text style={styles.buttonText}>{t("mobile.settings.add")}</Text>
            </Pressable>
            <Text style={styles.note}>{t("mobile.settings.addNote")}</Text>
          </View>
        </>
      ) : null}
      {showLanguage && showServers ? (
        <>
          <Pressable style={styles.action} onPress={() => router.push("/account")}>
            <Text style={styles.actionText}>{t("account.profile")}</Text>
          </Pressable>
          <Pressable style={styles.action} onPress={logout}>
            <Text style={styles.danger}>{t("mobile.settings.signOutServer")}</Text>
          </Pressable>
        </>
      ) : null}
    </ScrollView>
  );
}

const useStyles = createThemedStyles((colors, viewColor) => ({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, paddingBottom: 40 },
  section: { color: colors.muted, fontSize: 12, marginTop: 16, marginBottom: 8, marginLeft: 4 },
  card: { backgroundColor: colors.card, borderRadius: 14, borderCurve: "continuous", paddingHorizontal: 14, paddingVertical: 12 },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 12 },
  rowCopy: { flex: 1 },
  experiment: { paddingVertical: 8, gap: 4 },
  description: { color: colors.secondary, fontSize: 13, lineHeight: 18 },
  name: { color: colors.ink, fontSize: 16, fontWeight: "600" },
  origin: { color: colors.secondary, fontSize: 13, marginTop: 2 },
  mark: { color: colors.accent, fontSize: 13 },
  input: {
    height: 40,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    paddingHorizontal: 12,
    color: colors.ink,
    backgroundColor: viewColor("#fff", "card"),
  },
  button: {
    height: 40,
    marginTop: 10,
    borderRadius: 8,
    backgroundColor: colors.action,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: { color: "#fff", fontSize: 15, fontWeight: "600" },
  note: { color: colors.muted, fontSize: 12, marginTop: 10, lineHeight: 18 },
  error: { color: colors.danger, fontSize: 13, marginTop: 8 },
  action: {
    height: 48,
    marginTop: 12,
    borderRadius: 8,
    backgroundColor: colors.card,
    alignItems: "center",
    justifyContent: "center",
  },
  actionText: { color: colors.accent, fontSize: 16, fontWeight: "600" },
  danger: { color: colors.danger, fontSize: 16, fontWeight: "600" },
}));
