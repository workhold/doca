import { createThemedStyles } from "../src/theme";
import { createTranslator, localeNames, locales, type Locale } from "@doca/i18n";
import { zodResolver } from "@hookform/resolvers/zod";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { Button, HelperText, Menu, Text, TextInput } from "react-native-paper";
import { z } from "zod";
import { ApiError, readSiteLocale } from "../src/api";
import { useAuth } from "../src/auth";

import { normalizeOrigin } from "../src/session";
import { systemErrorMessage } from "../src/system-errors";

const originSchema = z.string().trim().min(1, "fields.required").transform((value, context) => {
  try {
    return normalizeOrigin(value);
  } catch {
    context.addIssue({ code: "custom", message: "mobile.settings.invalidServer" });
    return z.NEVER;
  }
});

const schema = z.object({
  origin: originSchema,
  login: z.string().trim().min(1),
  password: z.string().min(1),
});

type FormValues = z.infer<typeof schema>;
type Connection = { status: "idle" | "connecting" | "failed" } | { status: "connected"; locale: Locale };

export default function Login() {
  const styles = useStyles();
  const router = useRouter();
  const params = useLocalSearchParams<{ origin?: string; add?: string }>();
  const adding = params.add === "1";
  const { ready, session, signIn } = useAuth();
  const [connection, setConnection] = useState<Connection>({ status: "idle" });
  const [languageOverride, setLanguageOverride] = useState<Locale | null>(null);
  const [languageMenuOpen, setLanguageMenuOpen] = useState(false);
  const [error, setError] = useState<ApiError | "unknown" | null>(null);
  const connectionRequest = useRef<AbortController | null>(null);
  const locale = languageOverride ?? (connection.status === "connected" ? connection.locale : "en");
  const t = createTranslator(locale);
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      origin: typeof params.origin === "string" ? params.origin : "http://127.0.0.1:39130",
      login: "",
      password: "",
    },
  });
  useEffect(() => () => connectionRequest.current?.abort(), []);

  if (!ready) return null;
  if (session && !adding) return <Redirect href="/(tabs)" />;

  async function connect() {
    const origin = originSchema.safeParse(form.getValues("origin"));
    if (!origin.success) {
      form.setError("origin", { message: origin.error.issues[0]?.message });
      return;
    }
    form.clearErrors("origin");
    connectionRequest.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    connectionRequest.current = controller;
    setConnection({ status: "connecting" });
    try {
      const siteLocale = await readSiteLocale(origin.data, signal);
      if (signal.aborted) return;
      setLanguageOverride(null);
      setConnection({ status: "connected", locale: siteLocale });
    } catch {
      if (!signal.aborted) setConnection({ status: "failed" });
    }
  }

  async function submit(values: FormValues) {
    setError(null);
    try {
      await signIn(values.origin, values.login, values.password, adding ? "back" : undefined);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason : "unknown");
    }
  }

  function signInErrorMessage() {
    if (!error) return "";
    if (error === "unknown") return t("common.failed");
    if (error.status === 401) return t("login.invalidCredentials");
    if (error.messageKey) return t(error.messageKey);
    return error.message ? systemErrorMessage(error.message, t) : t("common.failed");
  }

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Text variant="headlineMedium" style={styles.title}>Doca</Text>
          <Menu
            visible={languageMenuOpen}
            onDismiss={() => setLanguageMenuOpen(false)}
            overlayAccessibilityLabel={t("mobile.settings.cancel")}
            anchor={(
              <Button
                mode="text"
                icon="translate"
                accessibilityLabel={t("settings.language")}
                accessibilityValue={{ text: localeNames[locale] }}
                accessibilityState={{ expanded: languageMenuOpen }}
                onPress={() => setLanguageMenuOpen(true)}
              >
                {localeNames[locale]}
              </Button>
            )}
          >
            {locales.map((code) => (
              <Menu.Item
                key={code}
                title={localeNames[code]}
                accessibilityState={{ selected: code === locale }}
                trailingIcon={code === locale ? "check" : undefined}
                onPress={() => {
                  setLanguageOverride(code);
                  setLanguageMenuOpen(false);
                }}
              />
            ))}
          </Menu>
        </View>
        <Text variant="bodyMedium" style={styles.hint}>
          {t(adding ? "mobile.settings.addNote" : "mobile.login.serverHint")}
        </Text>
        <Controller
          control={form.control}
          name="origin"
          render={({ field, fieldState }) => (
            <View>
              <TextInput
                mode="outlined"
                label={t("mobile.login.server")}
                accessibilityLabel={t("mobile.login.server")}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                value={field.value}
                onChangeText={(value) => {
                  if (value === field.value) return;
                  connectionRequest.current?.abort();
                  setConnection({ status: "idle" });
                  form.clearErrors("origin");
                  field.onChange(value);
                }}
                onBlur={field.onBlur}
              />
              <HelperText type="error" visible={!!fieldState.error || connection.status === "failed"}>
                {connection.status === "failed" ? t("mobile.login.connectionFailed")
                  : fieldState.error && t(fieldState.error.message === "mobile.settings.invalidServer"
                    ? "mobile.settings.invalidServer" : "fields.required")}
              </HelperText>
            </View>
          )}
        />
        <Button
          mode="outlined"
          style={styles.connect}
          loading={connection.status === "connecting"}
          disabled={connection.status === "connecting" || connection.status === "connected" || form.formState.isSubmitting}
          onPress={() => void connect()}
        >
          {t(connection.status === "connected" ? "mobile.login.connected" : "mobile.login.connect")}
        </Button>
        <Controller
          control={form.control}
          name="login"
          render={({ field, fieldState }) => (
            <View>
              <TextInput
                mode="outlined"
                label={t("login.username")}
                accessibilityLabel={t("login.username")}
                autoCapitalize="none"
                autoCorrect={false}
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
              />
              <HelperText type="error" visible={!!fieldState.error}>
                {fieldState.error && t("fields.required")}
              </HelperText>
            </View>
          )}
        />
        <Controller
          control={form.control}
          name="password"
          render={({ field, fieldState }) => (
            <View>
              <TextInput
                mode="outlined"
                label={t("login.password")}
                accessibilityLabel={t("login.password")}
                secureTextEntry
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
              />
              <HelperText type="error" visible={!!fieldState.error}>
                {fieldState.error && t("fields.required")}
              </HelperText>
            </View>
          )}
        />
        <HelperText type="error" visible={!!error}>{signInErrorMessage()}</HelperText>
        <Button
          mode="contained"
          loading={form.formState.isSubmitting}
          disabled={form.formState.isSubmitting}
          onPress={form.handleSubmit(submit)}
        >
          {t("login.submit")}
        </Button>
        {adding ? <Button mode="text" onPress={() => router.back()}>{t("mobile.settings.cancel")}</Button> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { flex: 1, backgroundColor: colors.bg },
  page: { padding: 24, paddingTop: 72, gap: 4 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  title: { color: colors.ink },
  hint: { marginBottom: 16, color: colors.secondary },
  connect: { alignSelf: "flex-start", marginBottom: 8 },
}));
