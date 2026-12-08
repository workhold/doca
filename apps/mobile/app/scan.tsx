import { createThemedStyles } from "../src/theme";
import { CameraView, scanFromURLAsync, useCameraPermissions, type BarcodeType } from "expo-camera";
import { launchImageLibraryAsync } from "expo-image-picker";
import { Stack, useNavigation, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button, Text } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError, submitQrLogin } from "../src/api";
import { useAuth } from "../src/auth";

import { parseDocumentLink } from "../src/document-link";
import { useI18n } from "../src/locale";
import { parseLoginQr } from "../src/login-qr";
import { removeAccount, type Session } from "../src/session";

type Scan = { account: Session; code: string };
const qrTypes: BarcodeType[] = ["qr"];

export default function ScanLogin() {
  const styles = useStyles();
  const navigation = useNavigation();
  const router = useRouter();
  const { accounts, session, refresh } = useAuth();
  const { t } = useI18n();
  const [permission, requestPermission] = useCameraPermissions();
  const [pending, setPending] = useState<Scan | null>(null);
  const [checked, setChecked] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pickingPhoto, setPickingPhoto] = useState(false);
  const working = useRef(false);
  const lastScanned = useRef("");
  const requestedCamera = useRef(false);

  useEffect(() => {
    if (permission?.status !== "undetermined" || requestedCamera.current) return;
    requestedCamera.current = true;
    void requestPermission().catch(() => undefined);
  }, [permission?.status, requestPermission]);

  async function submit(scan: Scan, step: "scan" | "confirm") {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      await submitQrLogin(scan.account, scan.code, step);
      if (step === "scan") {
        setChecked(true);
      } else {
        setMessage(t("mobile.scan.signedIn", { name: scan.account.name }));
        setPending(null);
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
    if (working.current || pending || !navigation.isFocused()) return;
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
        working.current = true;
        router.replace({ pathname: "/document/[id]", params: { id: link.id, ...(link.find ? { find: link.find } : {}) } });
        break;
      case "share":
        working.current = true;
        router.replace({ pathname: "/open-link", params: { share: link.token } });
        break;
      case "folder-share":
        working.current = true;
        router.replace({ pathname: "/open-link", params: { folderShare: link.token } });
        break;
      case "ticket":
        working.current = true;
        router.replace({ pathname: "/tickets", params: { ticketId: link.id } });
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

  async function choosePhoto() {
    if (working.current || pending) return;
    working.current = true;
    setPickingPhoto(true);
    let code: string | undefined;
    try {
      const photo = await launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
      if (photo.canceled || !navigation.isFocused()) return;
      setMessage("");
      setError("");
      const asset = photo.assets[0];
      if (!asset) {
        setError(t("mobile.scan.photoFailed"));
        return;
      }
      const results = await scanFromURLAsync(asset.uri, qrTypes);
      if (!navigation.isFocused()) return;
      const values = [...new Set(results.map(({ data }) => data.trim()).filter(Boolean))];
      if (values.length === 1) code = values[0];
      else setError(t(values.length ? "mobile.scan.multipleQr" : "mobile.scan.noQr"));
    } catch {
      if (navigation.isFocused()) setError(t("mobile.scan.photoFailed"));
    } finally {
      working.current = false;
      setPickingPhoto(false);
    }
    if (code) {
      lastScanned.current = code;
      accept(code);
    }
  }

  return (
    <SafeAreaView style={styles.page} edges={["left", "right", "bottom"]}>
      <Stack.Screen options={{ title: t("mobile.scan.title") }} />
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
            <View style={styles.camera}>
              {!pickingPhoto && <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: qrTypes }} onBarcodeScanned={onScan} />}
            </View>
          ) : (
            <View style={styles.cameraFallback}>
              <Text style={styles.hint}>{t("mobile.scan.cameraPermission")}</Text>
              {permission?.canAskAgain ? (
                <Button mode="contained-tonal" contentStyle={styles.button} disabled={pickingPhoto} onPress={() => void requestPermission()}>{t("mobile.scan.allowCamera")}</Button>
              ) : null}
            </View>
          )}
          <View style={styles.panel}>
            {message ? <Text variant="titleMedium" accessibilityLiveRegion="polite">{message}</Text> : null}
            <Button icon="image-outline" mode="contained" contentStyle={styles.button} loading={pickingPhoto} disabled={pickingPhoto} onPress={() => void choosePhoto()}>
              {t("mobile.scan.choosePhoto")}
            </Button>
            {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
          </View>
        </>
      )}
    </SafeAreaView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  page: { flex: 1, backgroundColor: colors.card },
  camera: { flex: 1, backgroundColor: colors.bg },
  cameraFallback: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 20, gap: 12, backgroundColor: colors.bg },
  panel: { padding: 18, gap: 12 },
  confirmation: { flex: 1, justifyContent: "center", backgroundColor: colors.bg },
  hint: { color: colors.secondary },
  button: { minHeight: 48 },
  error: { color: colors.danger },
}));
