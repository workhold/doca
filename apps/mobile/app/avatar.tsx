import { createThemedStyles } from "../src/theme";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as FileSystem from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { Redirect, Stack } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { avatars } from "../../../packages/core/src/modules/identity/avatar-choices";
import { AccountAvatar, useAccountProfile, type Profile } from "../src/account-avatar";
import { api, ApiError, isAccessDenied } from "../src/api";
import { useAuth } from "../src/auth";
import { LoadingState } from "../src/chrome";
import { DocaFilePicker } from "../src/doca-file-picker";
import type { FileItem } from "../src/file-browser-data";
import { useI18n } from "../src/locale";
import { FormButton, FormFeedback, FormSection, ResourceForm } from "../src/resource-forms";
import type { Session } from "../src/session";
import { uploadImageAsset } from "../src/upload-image-asset";

type AvatarDraft =
  | { kind: "preset"; preset: string }
  | ({ kind: "image"; assetId?: string } & (
      | { source: "device"; uri: string; filename: string }
      | { source: "doca"; file: FileItem }
    ));
const presets = ["initials", ...Object.keys(avatars)];
const maxBytes = 5 * 1024 * 1024;
const imageMimes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

function fileImage(session: Session, file: FileItem) {
  return {
    uri: `${session.origin}/api/v1/files/items/${encodeURIComponent(file.id)}/content?download=1`,
    headers: { Authorization: `Bearer ${session.token}` },
  };
}

export default function AvatarSettings() {
  const { session, ready } = useAuth();
  const profile = useAccountProfile();
  const { t } = useI18n();
  if (!ready || (session && profile.isPending)) return <LoadingState label={t("common.loading")} />;
  if (!session) return <Redirect href="/login" />;
  return (
    <>
      <Stack.Screen options={{ title: t("profile.chooseAvatar") }} />
      {profile.data && !isAccessDenied(profile.error) ? <AvatarForm key={`${session.origin}:${session.token}`} profile={profile.data} session={session} /> : (
        <ResourceForm>
          <FormFeedback error={profile.error} />
          <FormButton onPress={() => void profile.refetch()}>{t("shell.retry")}</FormButton>
        </ResourceForm>
      )}
    </>
  );
}

function AvatarForm({ session, profile }: { session: Session; profile: Profile }) {
  const styles = useStyles();
  const { t } = useI18n();
  const client = useQueryClient();
  const [draft, setDraft] = useState<AvatarDraft>();
  const [picking, setPicking] = useState<"device" | "doca">();
  const [pickError, setPickError] = useState<Error>();
  const refresh = () => client.invalidateQueries({ queryKey: ["me", session.origin] });
  const save = useMutation({
    mutationFn: async ({ selection, profile }: { selection: AvatarDraft; profile: Profile }) => {
      let assetId: string | null = null;
      if (selection.kind === "image") {
        assetId = selection.assetId ?? await upload(selection);
        if (!selection.assetId) setDraft({ ...selection, assetId });
      }
      await api("/me/profile", {
        session,
        method: "PUT",
        body: {
          avatar: selection.kind === "preset" ? selection.preset : profile.preferences.avatar,
          displayName: profile.profileName,
          version: profile.preferences.version,
          avatarAssetId: assetId,
          clearSourceAvatar: true,
        },
      });
    },
    onSuccess: async () => {
      await refresh();
      setDraft(undefined);
    },
    onError: (error) => error instanceof ApiError && [403, 409].includes(error.status) ? refresh() : undefined,
  });
  const allowed = profile.fields.avatar.enabled && profile.editable.avatar;
  const disabled = !allowed || !!picking || save.isPending;
  const selected = draft?.kind === "preset" ? draft.preset
    : !draft && !profile.avatarUrl && !profile.preferences.avatar_asset_id ? profile.preferences.avatar : undefined;
  const preview = draft?.kind === "preset" ? { preset: draft.preset }
    : draft?.source === "device" ? { uri: draft.uri }
    : draft?.source === "doca" ? fileImage(session, draft.file) : undefined;

  async function upload(selection: Extract<AvatarDraft, { kind: "image" }>) {
    const send = (file: { uri: string; filename: string }) => uploadImageAsset(session, file, { purpose: "avatar" }, t("fileManager.uploadFailed"));
    if (selection.source === "device") return send(selection);
    if (!FileSystem.cacheDirectory) throw new Error(t("profile.imageReadFailed"));
    const file = selection.file;
    const { uri, headers } = fileImage(session, file);
    const cache = `${FileSystem.cacheDirectory}avatar-${encodeURIComponent(file.id)}`;
    try {
      const result = await FileSystem.downloadAsync(uri, cache, { headers });
      if (result.status !== 200) throw new Error(t("profile.imageReadFailed"));
      const local = await FileSystem.getInfoAsync(cache);
      if (!local.exists || !local.size || local.size > maxBytes) throw new Error(t("profile.avatarFormats"));
      return await send({ uri: result.uri, filename: file.name });
    } finally {
      await FileSystem.deleteAsync(cache, { idempotent: true }).catch(() => undefined);
    }
  }

  function choose(selection: AvatarDraft) {
    setDraft(selection);
    setPickError(undefined);
    save.reset();
  }

  async function pickPhoto() {
    setPicking("device");
    setPickError(undefined);
    try {
      const photo = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 1,
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      });
      if (photo.canceled) return;
      const image = photo.assets[0];
      if (!image) throw new Error(t("profile.imageReadFailed"));
      if (image.fileSize !== undefined && (!image.fileSize || image.fileSize > maxBytes)) throw new Error(t("profile.avatarFormats"));
      choose({ kind: "image", source: "device", uri: image.uri, filename: image.fileName || "avatar" });
    } catch (error) {
      setPickError(error instanceof Error ? error : new Error(t("profile.imageReadFailed")));
    } finally {
      setPicking(undefined);
    }
  }

  return (
    <View style={styles.page}>
      <ResourceForm>
        <FormSection title={profile.profileName}>
          <View style={styles.preview}>
            <AccountAvatar session={session} profile={profile} preview={preview} size={96} />
          </View>
          {allowed ? <>
            <View style={styles.choices}>
              <FormButton mode="outlined" icon="image" accessibilityLabel={t("mobile.files.album")} disabled={disabled} onPress={() => void pickPhoto()}>{t("mobile.files.album")}</FormButton>
              <FormButton mode="outlined" icon="folder" accessibilityLabel={t("fileManager.chooseDocaFiles")} disabled={disabled} onPress={() => setPicking("doca")}>{t("fileManager.chooseDocaFiles")}</FormButton>
            </View>
            <Text style={styles.hint}>{t("profile.avatarFormats")}</Text>
            <View style={styles.choices}>
              {presets.map((preset) => (
                <Pressable
                  key={preset}
                  accessibilityRole="radio"
                  accessibilityLabel={t("profile.avatarOption", { name: avatars[preset] ?? t("profile.initials") })}
                  accessibilityState={{ checked: selected === preset, disabled }}
                  onPress={() => choose({ kind: "preset", preset })}
                  disabled={disabled}
                  style={({ pressed }) => [styles.preset, selected === preset && styles.selected, pressed && styles.pressed]}
                >
                  <AccountAvatar session={session} profile={profile} preview={{ preset }} size={36} />
                </Pressable>
              ))}
            </View>
          </> : <FormFeedback notice={t("role.none")} />}
        </FormSection>
      </ResourceForm>
      {allowed ? (
        <SafeAreaView edges={["left", "right", "bottom"]} style={styles.footer}>
          <View style={styles.footerContent}>
            <FormFeedback error={pickError ?? save.error} notice={save.isSuccess ? t("common.settingsSaved") : undefined} />
            <FormButton mode="contained" disabled={!draft || disabled} loading={save.isPending} onPress={() => {
              if (draft) save.mutate({ selection: draft, profile });
            }}>{t("common.confirm")}</FormButton>
          </View>
        </SafeAreaView>
      ) : null}
      {picking === "doca" ? <DocaFilePicker
        session={session}
        single
        accept={(file) => imageMimes.has(file.mime)}
        onFiles={([file]) => {
          if (file) {
            if (file.size > 0 && file.size <= maxBytes) choose({ kind: "image", source: "doca", file });
            else setPickError(new Error(t("profile.avatarFormats")));
          }
          return true;
        }}
        close={() => setPicking(undefined)}
      /> : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  page: { flex: 1 },
  preview: { alignItems: "center", paddingVertical: 8 },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  hint: { color: colors.secondary },
  preset: { width: 48, height: 48, borderRadius: 24, justifyContent: "center", alignItems: "center", borderWidth: 2, borderColor: "transparent" },
  selected: { borderColor: colors.accent },
  pressed: { opacity: 0.65 },
  footer: { backgroundColor: colors.card, borderTopColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth },
  footerContent: { alignSelf: "center", width: "100%", maxWidth: 600, gap: 8, paddingVertical: 8, paddingHorizontal: 16 },
}));
