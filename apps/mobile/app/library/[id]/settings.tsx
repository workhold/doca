import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as FileSystem from "expo-file-system";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ImagePlus, Shield } from "lucide-react-native";
import { useState } from "react";
import { Keyboard, StyleSheet, View } from "react-native";
import { HelperText, Text, TextInput } from "react-native-paper";
import { ApiError, api, isAccessDenied } from "../../../src/api";
import { assetImageSource } from "../../../src/asset-image";
import { useAuth } from "../../../src/auth";
import { colors, EmptyState, LoadingState } from "../../../src/chrome";
import { canManageLibrary, refreshResources, useLibrary, type LibraryResource } from "../../../src/library-data";
import { useI18n } from "../../../src/locale";
import { accessRoute } from "../../../src/permissions/api";
import { FormButton, FormFeedback, FormSection, ResourceForm } from "../../../src/resource-forms";
import type { Session } from "../../../src/session";
import { apiErrorMessage } from "../../../src/system-errors";

type CoverDraft = { uri: string; filename: string; assetId?: string };
type Change =
  | { kind: "name"; title: string; version: number }
  | { kind: "cover"; cover: CoverDraft | null; version: number };

export default function LibrarySettings() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const { t } = useI18n();
  const library = useLibrary(id);

  if (library.isPending) return <LoadingState label={t("common.loading")} />;
  if (library.isError && (!library.data || isAccessDenied(library.error))) {
    return (
      <ResourceForm>
        <FormFeedback error={library.error} />
        <FormButton onPress={() => void library.refetch()}>{t("shell.retry")}</FormButton>
      </ResourceForm>
    );
  }
  if (!session || !library.data || !canManageLibrary(library.data)) return <EmptyState title={t("role.none")} />;
  return <SettingsForm key={id} library={library.data} session={session} />;
}

function SettingsForm({ library, session }: { library: LibraryResource; session: Session }) {
  const { t } = useI18n();
  const router = useRouter();
  const client = useQueryClient();
  const [nameDraft, setNameDraft] = useState<string>();
  const [coverDraft, setCoverDraft] = useState<CoverDraft | null>();
  const [picking, setPicking] = useState(false);
  const [pickError, setPickError] = useState<Error | null>(null);
  const name = nameDraft ?? library.title;
  const invalidName = nameDraft !== undefined && !name.trim();
  const coverId = library.cover_asset_id;
  const preview = coverDraft === undefined && coverId ? assetImageSource(session, coverId)
    : coverDraft ? { uri: coverDraft.uri } : undefined;
  const refresh = () => refreshResources(client, session.origin, library.id);
  const resourcePath = `/resources/${encodeURIComponent(library.id)}`;
  const save = useMutation({
    mutationFn: async (change: Change) => {
      if (change.kind === "name") {
        return api(resourcePath, { session, method: "PATCH", body: { title: change.title, version: change.version } });
      }
      let assetId = change.cover?.assetId ?? null;
      if (change.cover && !assetId) {
        assetId = await uploadCover(session, library.id, change.cover, t("fileManager.uploadFailed"));
        setCoverDraft({ ...change.cover, assetId });
      }
      return api(`${resourcePath}/cover`, { session, method: "PUT", body: { assetId, version: change.version } });
    },
    onSuccess: refresh,
    onError: (error) => error instanceof ApiError && [403, 404, 409].includes(error.status) ? refresh() : undefined,
  });
  const busy = picking || save.isPending;

  async function pickCover() {
    setPicking(true);
    setPickError(null);
    try {
      const photo = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      });
      if (photo.canceled) return;
      const image = photo.assets[0];
      if (!image) throw new Error(t("library.coverReadFailed"));
      if (image.fileSize !== undefined && (image.fileSize === 0 || image.fileSize > 5 * 1024 * 1024)) {
        throw new Error(t("library.coverHelp"));
      }
      save.reset();
      setCoverDraft({ uri: image.uri, filename: (image.fileName || "cover").slice(0, 255) });
    } catch (error) {
      setPickError(error instanceof Error ? error : new Error(t("library.coverReadFailed")));
    } finally {
      setPicking(false);
    }
  }

  const notice = save.isSuccess ? t("common.settingsSaved") : undefined;
  return (
    <ResourceForm>
      <FormButton
        mode="outlined"
        disabled={busy}
        icon={({ color }) => <Shield size={18} color={color} />}
        onPress={() => router.push(accessRoute({ kind: "library", id: library.id }))}
      >
        {t("share.title")}
      </FormButton>
      <FormSection title={t("library.basic")}>
        <TextInput
          mode="outlined"
          label={t("library.libraryName")}
          accessibilityLabel={t("library.libraryName")}
          value={name}
          onChangeText={setNameDraft}
          maxLength={160}
          disabled={busy}
          error={invalidName}
        />
        {invalidName ? <HelperText type="error" visible>{t("fields.required")}</HelperText> : null}
        {save.variables?.kind === "name" ? <FormFeedback error={save.error} notice={notice} /> : null}
        <FormButton
          mode="contained"
          loading={save.isPending && save.variables?.kind === "name"}
          disabled={busy || !name.trim() || name.trim() === library.title}
          onPress={() => {
            Keyboard.dismiss();
            save.mutate({ kind: "name", title: name.trim(), version: library.version }, { onSuccess: () => setNameDraft(undefined) });
          }}
        >
          {t("shell.rename")}
        </FormButton>
      </FormSection>
      <FormSection title={t("library.coverTitle")}>
        <View style={styles.preview}>
          {preview ? (
            <Image source={preview} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="none" accessibilityRole="image" accessibilityLabel={t("library.coverPreview")} />
          ) : <ImagePlus size={32} color={colors.secondary} accessible={false} />}
        </View>
        <Text style={styles.help}>{t("library.coverHelp")}</Text>
        <FormFeedback error={pickError ?? (save.variables?.kind === "cover" ? save.error : null)} notice={save.variables?.kind === "cover" ? notice : undefined} />
        <View style={styles.actions}>
          <FormButton mode="outlined" disabled={busy} onPress={() => void pickCover()}>{t("library.chooseCover")}</FormButton>
          {preview ? (
            <FormButton disabled={busy} onPress={() => { setPickError(null); save.reset(); setCoverDraft(null); }}>
              {t("library.removeCover")}
            </FormButton>
          ) : null}
        </View>
        {coverDraft !== undefined && (coverDraft || coverId) ? (
          <FormButton
            mode="contained"
            disabled={busy}
            loading={save.isPending && save.variables?.kind === "cover"}
            onPress={() => save.mutate({ kind: "cover", cover: coverDraft, version: library.version }, { onSuccess: () => setCoverDraft(undefined) })}
          >
            {t("library.saveCover")}
          </FormButton>
        ) : null}
      </FormSection>
    </ResourceForm>
  );
}

async function uploadCover(session: Session, id: string, draft: CoverDraft, fallback: string) {
  const params = new URLSearchParams({ purpose: "cover", resourceId: id, filename: draft.filename });
  const result = await FileSystem.uploadAsync(`${session.origin}/api/v1/assets?${params}`, draft.uri, {
    httpMethod: "POST",
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    headers: { authorization: `Bearer ${session.token}`, "content-type": "application/octet-stream" },
  });
  let body: { id?: string; message?: string } = {};
  try { body = JSON.parse(result.body); } catch { /* The connection may return a non-JSON response. */ }
  if (result.status >= 200 && result.status < 300 && body.id) return body.id;
  throw new ApiError(result.status, body.message ? apiErrorMessage(body.message) : fallback);
}

const styles = StyleSheet.create({
  preview: { height: 128, backgroundColor: colors.bg, borderRadius: 12, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  help: { color: colors.secondary },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
