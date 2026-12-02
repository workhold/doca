import { CameraView, useCameraPermissions } from "expo-camera";
import { Stack, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, StyleSheet, View } from "react-native";
import { Button, Text, TextInput } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError, submitQrLogin } from "../src/api";
import { useAuth } from "../src/auth";
import { colors } from "../src/chrome";
import { parseDocumentLink } from "../src/document-link";
import { useI18n } from "../src/locale";
import { parseLoginQr } from "../src/login-qr";
import { removeAccount, type Session } from "../src/session";

type Scan = { account: Session; code: string };

export default function ScanLogin() {
  const router = useRouter();
  const { accounts, session, refresh } = useAuth();
  const { t } = useI18n();
  const [permission, requestPermission] = useCameraPermissions();
  const [payload, setPayload] = useState("");
  const [pending, setPending] = useState<Scan | null>(null);
  const [checked, setChecked] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const lastScanned = useRef("");
  const requestedCamera = useRef(false);

  useEffect(() => {
    if (permission?.status !== "undetermined" || requestedCamera.current) return;
    requestedCamera.current = true;
    void requestPermission().catch(() => undefined);
  }, [permission?.status, requestPermission]);

  async function submit(scan: Scan, action: "scan" | "confirm") {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      await submitQrLogin(scan.account, scan.code, action);
      if (action === "scan") {
        setChecked(true);
      } else {
        setMessage(t("mobile.scan.signedIn", { name: scan.account.name }));
        setPending(null);
        setPayload("");
      }
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) {
        await removeAccount(scan.account.origin, scan.account.token);
        await refresh();
        setPending(null);
        setError(t("mobile.scan.accountExpired"));
      } else {
        if (reason instanceof ApiError && [403, 409, 410].includes(reason.status)) setPending(null);
        setError(reason instanceof ApiError && reason.message ? reason.message : t("common.failed"));
      }
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  function accept(value: string) {
    if (working.current || pending) return;
    setMessage("");
    setError("");
    const login = parseLoginQr(value);
    if (login) {
      const account = session?.origin === login.origin ? session : accounts.find((item) => item.origin === login.origin);
      if (!account) {
        setError(t("mobile.scan.accountRequired", { origin: login.origin }));
        return;
      }
      const scan = { account, code: login.code };
      setChecked(false);
      setPending(scan);
      void submit(scan, "scan");
      return;
    }

    const link = session ? parseDocumentLink(value, session.origin) : { type: "invalid" as const };
    switch (link.type) {
      case "document":
        router.replace({ pathname: "/document/[id]", params: { id: link.id, ...(link.find ? { find: link.find } : {}) } });
        break;
      case "share":
        router.replace({ pathname: "/open-link", params: { share: link.token } });
        break;
      default:
        setError(t(link.type === "otherServer" ? "mobile.link.otherServer" : "mobile.scan.invalid"));
    }
  }

  function onScan({ data }: { data: string }) {
    if (working.current || pending || data === lastScanned.current) return;
    lastScanned.current = data;
    accept(data);
  }

  return (
    <SafeAreaView style={styles.page} edges={["left", "right", "bottom"]}>
      <Stack.Screen options={{ title: t("mobile.scan.title") }} />
      <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {pending ? (
          <View style={[styles.panel, styles.confirmation]}>
            <Text variant="titleLarge" accessibilityLiveRegion="polite">{t(checked ? "login.qr.scanned" : "common.loading")}</Text>
            <Text style={styles.hint}>{t("mobile.scan.confirmAccount", { origin: pending.account.origin, name: pending.account.name })}</Text>
            {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
            <Button mode="contained" contentStyle={styles.button} loading={busy} disabled={busy} onPress={() => void submit(pending, checked ? "confirm" : "scan")}>
              {t(checked ? "login.submit" : "shell.retry")}
            </Button>
            <Button contentStyle={styles.button} disabled={busy} onPress={() => { setPending(null); setError(""); }}>{t("common.cancel")}</Button>
          </View>
        ) : (
          <>
            {permission?.granted ? (
              <CameraView style={styles.camera} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={onScan} />
            ) : (
              <View style={styles.cameraFallback}>
                <Text style={styles.hint}>{t("mobile.scan.cameraPermission")}</Text>
                {permission?.canAskAgain ? (
                  <Button mode="contained-tonal" contentStyle={styles.button} onPress={() => void requestPermission()}>{t("mobile.scan.allowCamera")}</Button>
                ) : null}
              </View>
            )}
            <View style={styles.panel}>
              {message ? <Text variant="titleMedium" accessibilityLiveRegion="polite">{message}</Text> : null}
              <TextInput mode="outlined" label={t("mobile.scan.paste")} value={payload} onChangeText={setPayload} autoCapitalize="none" autoCorrect={false} keyboardType="url" onSubmitEditing={() => payload.trim() && accept(payload)} />
              <Button mode="contained" contentStyle={styles.button} disabled={!payload.trim()} onPress={() => accept(payload)}>{t("common.open")}</Button>
              {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
            </View>
          </>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.card },
  camera: { flex: 1 },
  cameraFallback: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 20, gap: 12, backgroundColor: colors.bg },
  panel: { padding: 18, gap: 12 },
  confirmation: { flex: 1, justifyContent: "center", backgroundColor: colors.bg },
  hint: { color: colors.secondary },
  button: { minHeight: 48 },
  error: { color: colors.danger },
});
