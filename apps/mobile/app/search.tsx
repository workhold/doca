import { createThemedStyles, useMobileColors } from "../src/theme";
import { useQuery } from "@tanstack/react-query";
import { useNavigation, useRouter } from "expo-router";
import { Search } from "lucide-react-native";
import { useEffect, useLayoutEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Text } from "react-native-paper";
import { api, ApiError } from "../src/api";
import { searchMobile, type Mode, type FileHit } from "../src/search-data";
import { searchMatchLabel, semanticSearchHint } from "../../../packages/core/src/modules/discovery/search-presentation";
import { useAuth } from "../src/auth";

import { DocumentRowMetadata } from "../src/document-row-metadata";
import { useI18n } from "../src/locale";
import { formatMessage, ResourceIcon, splitTitleIcon } from "../src/resource-icon";

function openFile(router: ReturnType<typeof useRouter>, file: FileHit) {
  const location = file.locations[0];
  if (!location) return;
  if (location.parentType === "document") {
    router.push({ pathname: "/document/[id]", params: { id: location.parentId, title: location.name || file.name } });
    return;
  }
  const trail = location.navigation?.filter((item) => item.id && item.id !== "root") ?? [];
  const last = trail.at(-1);
  const rootFolderId = location.sharedRoot?.id ?? trail.find((item) => item.type === "folder")?.id;
  const container = trail.at(-2);
  const context = { ...(rootFolderId ? { rootFolderId } : {}), ...(container?.type === "folder" && container.id ? { containerId: container.id } : {}) };
  if (last?.id) {
    const parentType = last.type === "system" || last.type === "document" ? last.type : "folder";
    router.push({ pathname: "/folder/[id]", params: { id: last.id, title: last.name || "文件夹", parentType, ...context } });
    return;
  }
  router.push({ pathname: "/folder/[id]", params: { id: location.parentId, parentType: location.parentType === "system" ? "system" : "folder", ...context } });
}

export default function SearchScreen() {
  const styles = useStyles();
  const colors = useMobileColors();
  const navigation = useNavigation();
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useAuth();
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState<Mode>("keyword");
  const [keyword, setKeyword] = useState("");
  const [aiQuery, setAiQuery] = useState("");
  useLayoutEffect(() => {
    navigation.setOptions({ title: t("search.ai") });
  }, [navigation, t]);
  useEffect(() => {
    if (mode !== "keyword") return;
    const timer = setTimeout(() => setKeyword(draft.trim()), 280);
    return () => clearTimeout(timer);
  }, [draft, mode]);
  const readiness = useQuery({
    queryKey: ["search-status", session?.origin],
    enabled: !!session,
    refetchOnMount: "always",
    queryFn: ({ signal }) => semanticSearchHint(() =>
      api<{ status: string }>("/search/status", { session, signal }),
    ),
  });
  const hint = readiness.isFetching ? "common.loading" : readiness.data;
  const active = mode === "keyword" ? keyword : aiQuery;
  const results = useQuery({
    queryKey: ["search", session?.origin, mode, active],
    enabled: !!session && (mode === "keyword" || !!active),
    queryFn: ({ signal }) => searchMobile(session, active, mode, signal),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const data = results.data;
  const failed = data?.documents.error || data?.files.error;
  const empty = data && !results.isFetching && !failed && !!active && !data.documents.items.length && !data.files.items.length;
  const documentLabel = active && data && searchMatchLabel(data.documents, mode === "ai", "documents");
  const fileLabel = active && data && searchMatchLabel(data.files, mode === "ai", "files");
  const fallback = mode === "ai" && (data?.documents.mode === "keyword" || data?.files.mode === "keyword");
  function errorText(error: Error) {
    if (error instanceof ApiError && mode === "ai" && error.status === 503) return t("search.aiDown");
    return error instanceof TypeError ? t("shell.offline") : error.message || t("common.failed");
  }

  function submit() {
    const text = draft.trim();
    if (!text) return;
    if (text === active) void results.refetch();
    else if (mode === "ai") setAiQuery(text);
    else setKeyword(text);
  }

  function selectMode(next: Mode) {
    setMode(next);
    if (next === "ai") setAiQuery("");
    else setKeyword(draft.trim());
  }

  return (
    <View style={styles.page}>
      <View style={styles.box}>
        <Search color={colors.muted} size={16} />
        <TextInput
          value={draft}
          onChangeText={(text) => {
            setDraft(text);
            if (mode === "ai") setAiQuery("");
          }}
          onSubmitEditing={submit}
          accessibilityLabel={t(mode === "ai" ? "search.queryAi" : "search.query")}
          placeholder={t(mode === "ai" ? "search.placeholderAi" : "search.placeholder")}
          placeholderTextColor={colors.muted}
          style={styles.input}
          returnKeyType="search"
          autoFocus
          maxLength={500}
        />
        <Pressable onPress={submit} style={styles.submit}>
          <Text style={styles.submitText}>{t("search.ai")}</Text>
        </Pressable>
      </View>
      <View style={styles.modes}>
        {(
          [
            ["keyword", t("search.keyword")],
            ["ai", t("search.semantic")],
          ] as const
        ).map(([key, label]) => (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityState={{ selected: key === mode, disabled: key === "ai" && !!hint }}
            accessibilityHint={key === "ai" && hint ? t(hint) : undefined}
            disabled={key === "ai" && !!hint}
            onPress={() => selectMode(key)}
            style={[styles.mode, mode === key && styles.modeActive, key === "ai" && !!hint && styles.disabled]}
          >
            <Text style={[styles.modeText, mode === key && styles.modeTextActive]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {hint ? (
        <View>
          <Text accessibilityLiveRegion="polite" style={styles.hint}>{t(hint)}</Text>
          {hint !== "common.loading" && hint !== "search.semanticDisabled" && (
            <Pressable accessibilityRole="button" onPress={() => void readiness.refetch()}>
              <Text style={styles.action}>{t("shell.retry")}</Text>
            </Pressable>
          )}
        </View>
      ) : mode === "ai" ? <Text style={styles.hint}>{t("search.semanticHint")}</Text> : null}
      <ScrollView contentContainerStyle={styles.results} keyboardShouldPersistTaps="handled">
        {results.isFetching ? <Text style={styles.hint}>{t("search.looking")}</Text> : null}
        {results.isError ? <Text style={styles.error}>{errorText(results.error)}</Text> : null}
        {data?.documents.error ? (
          <Text style={styles.error}>{t("workspace.kind.document")} · {errorText(data.documents.error)}</Text>
        ) : null}
        {data?.files.error ? (
          <Text style={styles.error}>{t("search.type.files")} · {errorText(data.files.error)}</Text>
        ) : null}
        {failed && !results.isFetching ? (
          <Pressable accessibilityRole="button" onPress={() => void results.refetch()}>
            <Text style={styles.action}>{t("shell.retry")}</Text>
          </Pressable>
        ) : null}
        {mode === "ai" && (failed || fallback) ? (
          <Pressable accessibilityRole="button" onPress={() => selectMode("keyword")}>
            <Text style={styles.action}>{t("search.useKeyword")}</Text>
          </Pressable>
        ) : null}
        {data?.documents.notice ? (
          <Text style={styles.hint}>
            {data.documents.engine === "database" ? t("search.databaseFallback") : data.documents.notice}
          </Text>
        ) : null}
        {empty ? <Text style={styles.hint}>{t(mode === "ai" && !fallback ? "search.emptyAi" : "common.emptySearchHint")}</Text> : null}
        {data?.documents.items.length || documentLabel ? (
          <Text style={styles.section}>
            {documentLabel === "search.documentFallback"
              ? t(documentLabel)
              : t(active ? "workspace.kind.document" : "search.recentHeading") + (documentLabel ? ` · ${t(documentLabel)}` : "")}
          </Text>
        ) : null}
        {data?.documents.items.map((item) => {
          const { icon, text } = splitTitleIcon(item.title);
          const library = item.kind === "library";
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              style={[styles.card, styles.document]}
              onPress={() =>
                library
                  ? router.push({ pathname: "/library/[id]", params: { id: item.id, title: item.title } })
                  : router.push({ pathname: "/document/[id]", params: { id: item.id, title: item.title, ...((mode === "keyword" || data.documents.mode === "keyword") && active ? { find: active } : {}) } })
              }
            >
              <ResourceIcon resource={item} icon={icon} />
              <View style={styles.documentCopy}>
                <Text style={styles.cardTitle} numberOfLines={library ? undefined : 1} ellipsizeMode="tail">
                  {text || t("shell.untitled")}
                </Text>
                {library ? (
                  <Text style={styles.cardMeta} numberOfLines={2}>
                    {t("nav.libraries")}{item.summary ? ` · ${item.summary}` : ""}
                  </Text>
                ) : (
                  <DocumentRowMetadata state={item.access_state} details={[t(formatMessage[item.format]), item.summary]} />
                )}
              </View>
            </Pressable>
          );
        })}
        {data?.files.items.length || fileLabel ? (
          <Text style={styles.section}>
            {fileLabel === "search.fileFallback"
              ? t(fileLabel)
              : t("search.type.files") + (fileLabel ? ` · ${t(fileLabel)}` : "")}
          </Text>
        ) : null}
        {data?.files.items.map((item) => (
          <Pressable key={item.id} style={styles.card} onPress={() => openFile(router, item)}>
            <Text style={styles.cardTitle}>{item.name}</Text>
            <Text style={styles.cardMeta} numberOfLines={2}>
              {item.description || item.mime}
            </Text>
          </Pressable>
        ))}

      </ScrollView>
    </View>
  );
}

const useStyles = createThemedStyles((colors, viewColor) => ({
  page: { flex: 1, backgroundColor: colors.bg },
  document: { flexDirection: "row", alignItems: "center", gap: 10 },
  documentCopy: { flex: 1, minWidth: 0 },
  box: {
    flexDirection: "row",
    alignItems: "center",
    height: 40,
    marginHorizontal: 16,
    marginTop: 12,
    paddingLeft: 12,
    backgroundColor: viewColor("#fff", "card"),
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  input: { flex: 1, height: 40, marginLeft: 8, color: colors.ink, fontSize: 15, paddingVertical: 0 },
  submit: { height: 40, justifyContent: "center", paddingHorizontal: 12 },
  submitText: { color: colors.accent, fontSize: 15, fontWeight: "600" },
  modes: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16, paddingTop: 10 },
  mode: {
    height: 28,
    justifyContent: "center",
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: viewColor("#fff", "card"),
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  action: { color: colors.accent, fontSize: 14, paddingHorizontal: 16, paddingVertical: 8 },
  disabled: { opacity: 0.5 },
  modeActive: { backgroundColor: colors.selected, borderColor: colors.selected },
  modeText: { color: colors.secondary, fontSize: 13 },
  modeTextActive: { color: colors.accent, fontWeight: "600" },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 18, paddingHorizontal: 16, paddingTop: 8 },
  error: { color: colors.danger, fontSize: 13, paddingHorizontal: 16, paddingTop: 8 },
  results: { paddingBottom: 32 },
  section: { color: colors.muted, fontSize: 12, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 6 },
  card: {
    marginHorizontal: 16,
    marginBottom: 8,
    backgroundColor: viewColor("#fff", "card"),
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineSoft,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  cardTitle: { color: colors.ink, fontSize: 15, fontWeight: "600" },
  cardMeta: { color: colors.muted, fontSize: 13, lineHeight: 18 },
}));
