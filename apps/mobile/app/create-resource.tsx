import { useMobileColors } from "../src/theme";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Keyboard } from "react-native";
import { HelperText, Text, TextInput } from "react-native-paper";
import { api, type Resource } from "../src/api";
import { useAuth } from "../src/auth";
import { EmptyState, LoadingState } from "../src/chrome";
import { canCreateLibraryDocument, refreshResources, useLibrary } from "../src/library-data";
import { useI18n } from "../src/locale";
import { FormButton, FormChoices, FormFeedback, FormSection, ResourceForm } from "../src/resource-forms";
import { formatMessage, ResourceIcon } from "../src/resource-icon";

const formats = ["rich_text", "spreadsheet", "markdown", "canvas", "presentation"] as const;

export default function CreateResource() {
  const colors = useMobileColors();
  const params = useLocalSearchParams<{ kind?: string; libraryId?: string }>();
  const kind = params.kind === "library" ? "library" : "document";
  const libraryId = kind === "document" ? params.libraryId : undefined;
  const router = useRouter();
  const client = useQueryClient();
  const { session } = useAuth();
  const { t } = useI18n();
  const [title, setTitle] = useState("");
  const [touched, setTouched] = useState(false);
  const [format, setFormat] = useState<Resource["format"]>("rich_text");
  const library = useLibrary(libraryId);
  const canCreate = !libraryId || canCreateLibraryDocument(library.data);
  const creation = useMutation({
    mutationFn: () => api<Pick<Resource, "id" | "title">>("/resources", {
      session,
      body: { kind, title: title.trim(), format: kind === "library" ? "rich_text" : format, ...(libraryId ? { libraryId } : {}) },
    }),
    onSuccess: () => session ? refreshResources(client, session.origin, libraryId) : undefined,
  });
  const label = t(kind === "library" ? "library.libraryName" : "library.documentName");
  const missingName = touched && !title.trim();

  function create() {
    setTouched(true);
    if (!session || !title.trim() || !canCreate || creation.isPending) return;
    Keyboard.dismiss();
    creation.mutate(undefined, {
      onSuccess: (item) => router.replace({
        pathname: kind === "library" ? "/library/[id]" : "/document/[id]",
        params: { id: item.id, title: item.title },
      }),
    });
  }

  return (
    <>
      <Stack.Screen options={{ title: t(kind === "library" ? "shell.createLibrary" : "shell.createDocument") }} />
      {libraryId && library.isPending ? (
        <LoadingState label={t("common.loading")} />
      ) : libraryId && library.isError ? (
        <ResourceForm>
          <FormFeedback error={library.error} />
          <FormButton onPress={() => void library.refetch()}>{t("shell.retry")}</FormButton>
        </ResourceForm>
      ) : !canCreate ? (
        <EmptyState title={t("role.none")} />
      ) : (
        <ResourceForm>
          {libraryId && library.data ? (
            <Text variant="bodyMedium" style={{ color: colors.secondary }}>
              {library.data.title}{"\n"}{t("shell.inheritAccess")}
            </Text>
          ) : null}
          <TextInput
            mode="outlined"
            label={label}
            accessibilityLabel={label}
            placeholder={t("shell.namePlaceholder")}
            value={title}
            maxLength={160}
            error={missingName}
            disabled={creation.isPending}
            onBlur={() => setTouched(true)}
            onChangeText={setTitle}
          />
          {missingName ? <HelperText type="error" visible>{t("fields.required")}</HelperText> : null}
          {kind === "document" ? (
            <FormSection title={t("shell.docType")}>
              <FormChoices
                value={format}
                choices={formats.map((value) => ({ value, label: t(formatMessage[value]) }))}
                onChange={setFormat}
                disabled={creation.isPending}
                leading={(value) => <ResourceIcon resource={{ kind: "document", format: value }} icon={null} />}
              />
            </FormSection>
          ) : null}
          <FormFeedback error={creation.error} />
          <FormButton mode="contained" loading={creation.isPending} disabled={creation.isPending} onPress={create}>
            {t("workspace.create")}
          </FormButton>
        </ResourceForm>
      )}
    </>
  );
}
