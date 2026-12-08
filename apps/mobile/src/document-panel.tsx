import { createThemedStyles, useMobileColors } from "./theme";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button, Text, TextInput } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ranks, type Role } from "../../../packages/core/src/modules/access/roles";
import { api, ApiError, isAccessDenied, type Resource } from "./api";
import { useAuth } from "./auth";
import { LoadingState } from "./chrome";
import { relativeTime } from "./format";
import { useI18n } from "./locale";
import { useAccessOverview } from "./permissions/api";
import { refreshResources } from "./library-data";
import { FormButton, FormFeedback, ResourceForm } from "./resource-forms";
import type { Session } from "./session";

type Tab = "info" | "history";
type InfoTab = "stats" | "visits" | "audit";
type DocumentDetail = { resource: Resource; favorite: boolean; pinned: boolean };
type Stats = {
  title: string;
  createdAt: string;
  updatedAt: string;
  pageWidth?: string;
  visits: number;
  likes: number;
  favorites: number;
  comments: number;
};
type RecordRow = { id: string; name?: string; display_name?: string; title?: string; action?: string; created_at: string; is_ai?: boolean };
type RecordPage = { items: RecordRow[]; nextCursor: string | null };
type VersionPreview = {
  id: string;
  title?: string;
  createdAt: string;
  text?: string;
  markdown?: string;
  currentSeq?: number;
  canRestore?: boolean;
  surface?: unknown;
};
const widthLabel: Record<string, string> = { a4: "A4", a3: "A3", fluid: "全宽" };

function documentDetailOptions(session: Session | null, id: string) {
  return queryOptions({
    queryKey: ["document-detail", session?.origin, id, session?.token],
    enabled: !!session,
    staleTime: 0,
    gcTime: 0,
    queryFn: ({ signal }) => api<DocumentDetail>(`/resources/${encodeURIComponent(id)}`, { session, signal }),
  });
}

function eventLabel(action: string) {
  const labels: Record<string, string> = {
    "resource.created": "创建文档",
    "document.created": "创建文档",
    "library.created": "创建知识库",
    "document.updated": "更新正文并生成自动快照",
    "favorite.added": "收藏",
    "favorite.removed": "取消收藏",
    "resource.renamed": "修改标题",
    "resource.permissions_changed": "调整权限",
    "resource.moved": "移动位置",
    "resource.trashed": "移入回收站",
    "resource.restored": "恢复文档",
    "resource.link_enabled": "开启或更新链接分享",
    "resource.link_disabled": "关闭链接分享",
    "document.snapshot_created": "保存快照",
    "document.ai_edited": "AI 编辑了文档",
    "document.version_restored": "回滚历史版本",
    "resource.transferred": "转移所有权",
    "comment.created": "发表评论",
    "comment.updated": "更新评论",
    "like.added": "点赞",
    "like.removed": "取消点赞",
  };
  return labels[action] ?? action;
}

export function DocumentPanel({ id, close, onRename, openWorkspace }: {
  id: string;
  close: () => void;
  onRename: (title: string) => void;
  openWorkspace: () => void;
}) {
  const styles = useStyles();
  const colors = useMobileColors();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { t } = useI18n();
  const [renaming, setRenaming] = useState(false);
  const [tab, setTab] = useState<Tab>("info");
  const [infoTab, setInfoTab] = useState<InfoTab>("stats");
  const [preview, setPreview] = useState<VersionPreview | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const client = useQueryClient();
  const detailOptions = documentDetailOptions(session, id);
  const detail = useQuery(detailOptions);
  const document = detail.data;
  const reaction = useMutation({
    mutationFn: (body: { kind: "favorite" | "pin"; enabled: boolean }) =>
      api(`/resources/${encodeURIComponent(id)}/reaction`, { session, method: "PUT", body }),
    onSuccess: (_, { kind, enabled }) => {
      client.setQueryData(detailOptions.queryKey, (current) => current && {
        ...current, [kind === "pin" ? "pinned" : "favorite"]: enabled,
      });
      if (session) void refreshResources(client, session.origin);
    },
    onError: (error) => isAccessDenied(error) ? detail.refetch() : undefined,
  });
  const access = useAccessOverview({ kind: "document", id });
  const rank = access.data?.type === "resource" ? access.data.data.rank : 0;
  const info = useQuery({
    queryKey: ["document-info", session?.origin, id, infoTab],
    enabled: tab === "info" && (infoTab === "stats" || rank >= 4),
    queryFn: () => api<Stats | RecordPage>(`/resources/${id}/info?tab=${infoTab}`),
  });
  const history = useQuery({
    queryKey: ["document-versions", session?.origin, id],
    enabled: tab === "history",
    queryFn: () => api<RecordPage>(`/resources/${id}/versions`),
  });

  async function saveSnapshot() {
    setBusy(true);
    setNotice("");
    try {
      await api(`/resources/${id}/versions`, { method: "POST" });
      await history.refetch();
      setNotice("已保存当前快照");
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : "无法保存快照");
    } finally {
      setBusy(false);
    }
  }

  async function openVersion(versionId: string) {
    setBusy(true);
    setNotice("");
    try {
      setPreview(await api<VersionPreview>(`/resources/${id}/versions/${versionId}`));
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : "无法打开快照");
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    if (!preview || preview.currentSeq == null) return;
    setBusy(true);
    setNotice("");
    try {
      await api(`/resources/${id}/versions/${preview.id}/restore`, {
        method: "POST",
        body: { expectedSeq: preview.currentSeq },
      });
      close();
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : "无法回滚");
    } finally {
      setBusy(false);
    }
  }

  const stats = infoTab === "stats" ? (info.data as Stats | undefined) : undefined;
  const records = infoTab === "stats" ? undefined : (info.data as RecordPage | undefined);
  const previewText = preview?.markdown || preview?.text || "";

  const back = () => renaming ? setRenaming(false) : close();

  return (
    <Modal animationType="slide" onRequestClose={back}>
      <View style={[styles.page, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12 }]}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>{t(renaming ? "shell.rename" : "mobile.screen.document")}</Text>
          <Button onPress={back}>{t(renaming ? "common.cancel" : "dialog.close")}</Button>
        </View>
        {renaming ? (
          <DocumentRename id={id} saved={(title) => { onRename(title); close(); }} />
        ) : <>
        <View style={styles.tabs}>
          {rank >= ranks.editor && !isAccessDenied(access.error) ? (
            <FormButton mode="outlined" icon="pencil" accessibilityLabel={t("shell.rename")} onPress={() => setRenaming(true)}>{t("shell.rename")}</FormButton>
          ) : null}
          <FormButton icon="web" accessibilityLabel={t("mobile.webWorkspace")} onPress={openWorkspace}>{t("mobile.webWorkspace")}</FormButton>
        </View>
        <View style={styles.tabs}>
          {(
            [
              ["info", t("doc.info")],
              ["history", t("doc.history")],
            ] as const
          ).map(([key, label]) => (
            <Pressable key={key} onPress={() => setTab(key)} style={[styles.chip, tab === key && styles.chipActive]}>
              <Text style={[styles.chipText, tab === key && styles.chipTextActive]}>{label}</Text>
            </Pressable>
          ))}
        </View>
        {notice ? <Text style={styles.notice}>{notice}</Text> : null}
        <ScrollView contentContainerStyle={styles.body}>
          {document && !isAccessDenied(detail.error) ? (
            <View style={styles.tabs}>
              <FormButton
                icon={document.favorite ? "star" : "star-outline"}
                accessibilityLabel={t(document.favorite ? "doc.unfavorite" : "doc.favorite")}
                accessibilityState={{ selected: document.favorite }}
                disabled={reaction.isPending}
                onPress={() => reaction.mutate({ kind: "favorite", enabled: !document.favorite })}
              >{t(document.favorite ? "doc.unfavorite" : "doc.favorite")}</FormButton>
              <FormButton
                icon={document.pinned ? "pin-off-outline" : "pin-outline"}
                accessibilityLabel={t(document.pinned ? "nav.unpin" : "nav.pin")}
                accessibilityState={{ selected: document.pinned }}
                disabled={reaction.isPending}
                onPress={() => reaction.mutate({ kind: "pin", enabled: !document.pinned })}
              >{t(document.pinned ? "nav.unpin" : "nav.pin")}</FormButton>
            </View>
          ) : null}
          <FormFeedback error={reaction.error ?? detail.error} />
          {detail.isError ? <FormButton onPress={() => void detail.refetch()}>{t("shell.retry")}</FormButton> : null}
          {tab === "info" ? (
            <>
              <View style={styles.tabs}>
                <Pressable onPress={() => setInfoTab("stats")} style={[styles.chip, infoTab === "stats" && styles.chipActive]}>
                  <Text style={[styles.chipText, infoTab === "stats" && styles.chipTextActive]}>作品数据</Text>
                </Pressable>
                {rank >= 4 ? (
                  <>
                    <Pressable onPress={() => setInfoTab("visits")} style={[styles.chip, infoTab === "visits" && styles.chipActive]}>
                      <Text style={[styles.chipText, infoTab === "visits" && styles.chipTextActive]}>访问记录</Text>
                    </Pressable>
                    <Pressable onPress={() => setInfoTab("audit")} style={[styles.chip, infoTab === "audit" && styles.chipActive]}>
                      <Text style={[styles.chipText, infoTab === "audit" && styles.chipTextActive]}>操作记录</Text>
                    </Pressable>
                  </>
                ) : null}
              </View>
              {info.isLoading ? <Text style={styles.muted}>正在加载…</Text> : null}
              {info.isError ? <Text style={styles.notice}>{info.error instanceof Error ? info.error.message : "加载失败"}</Text> : null}
              {stats ? (
                <>
                  <Text style={styles.heading}>{stats.title}</Text>
                  <View style={styles.grid}>
                    {[
                      ["访问", stats.visits],
                      ["点赞", stats.likes],
                      ["收藏", stats.favorites],
                      ["评论", stats.comments],
                    ].map(([label, value]) => (
                      <View key={String(label)} style={styles.stat}>
                        <Text style={styles.statValue}>{value}</Text>
                        <Text style={styles.muted}>{label}</Text>
                      </View>
                    ))}
                  </View>
                  <Text style={styles.line}>创建于 {new Date(stats.createdAt).toLocaleString("zh-CN")}</Text>
                  <Text style={styles.line}>更新于 {new Date(stats.updatedAt).toLocaleString("zh-CN")}</Text>
                  {stats.pageWidth ? <Text style={styles.line}>内容宽度 {widthLabel[stats.pageWidth] ?? stats.pageWidth}</Text> : null}
                </>
              ) : null}
              {records?.items.map((row) => (
                <View key={row.id} style={styles.row}>
                  <Text style={styles.rowTitle}>{row.name || row.display_name || "用户"}</Text>
                  <Text style={styles.muted}>{infoTab === "visits" ? "访问了文档" : eventLabel(row.action || "")}</Text>
                  <Text style={styles.muted}>{relativeTime(row.created_at)}</Text>
                </View>
              ))}
              {records && records.items.length === 0 ? <Text style={styles.muted}>暂无记录</Text> : null}
            </>
          ) : null}
          {tab === "history" ? (
            preview ? (
              <>
                <Button onPress={() => setPreview(null)}>返回列表</Button>
                <Text style={styles.heading}>{preview.title || "历史快照"}</Text>
                <Text style={styles.muted}>{new Date(preview.createdAt).toLocaleString("zh-CN")} · 只读快照</Text>
                {preview.surface ? <Text style={styles.line}>表格、画布和演示的快照可以回看时间，正文请在网页编辑器中查看。</Text> : null}
                {previewText ? <Text style={styles.snapshot}>{previewText}</Text> : null}
                {rank >= 4 && preview.canRestore !== false && preview.currentSeq != null ? (
                  <Button mode="contained" buttonColor={colors.accent} loading={busy} onPress={() => void restore()}>
                    回滚到此版本
                  </Button>
                ) : null}
              </>
            ) : (
              <>
                <Text style={styles.muted}>每 50 次有效更新或持续编辑超过 5 分钟会自动留存。</Text>
                {rank >= 3 ? (
                  <Button mode="contained-tonal" loading={busy} onPress={() => void saveSnapshot()}>
                    保存当前快照
                  </Button>
                ) : null}
                {history.isLoading ? <Text style={styles.muted}>正在加载…</Text> : null}
                {history.isError ? (
                  <Text style={styles.notice}>{history.error instanceof Error ? history.error.message : "加载失败"}</Text>
                ) : null}
                {history.data?.items.map((row) => (
                  <Pressable key={row.id} style={styles.row} onPress={() => void openVersion(row.id)}>
                    <Text style={styles.rowTitle}>{row.title || "快照"}</Text>
                    <Text style={styles.muted}>
                      {row.display_name || "用户"}
                      {row.is_ai ? " · AI" : ""} · {relativeTime(row.created_at)}
                    </Text>
                  </Pressable>
                ))}
                {history.data && history.data.items.length === 0 ? <Text style={styles.muted}>暂无历史快照</Text> : null}
              </>
            )
          ) : null}
        </ScrollView>
        </>}
      </View>
    </Modal>
  );
}

function DocumentRename({ id, saved }: { id: string; saved: (title: string) => void }) {
  const { session } = useAuth();
  const { t } = useI18n();
  const client = useQueryClient();
  const [draft, setDraft] = useState<string>();
  const path = `/resources/${encodeURIComponent(id)}`;
  const query = useQuery(documentDetailOptions(session, id));
  const save = useMutation({
    mutationFn: ({ title, version }: { title: string; version: number }) =>
      api(path, { session, method: "PATCH", body: { title, version } }),
    onSuccess: (_, { title }) => {
      if (!session) return;
      saved(title);
      void refreshResources(client, session.origin, query.data?.resource.library_id ?? undefined);
      for (const area of ["document-info", "access", "files", "search", "tickets"]) {
        void client.invalidateQueries({ queryKey: [area, session.origin] });
      }
    },
    onError: (error) => error instanceof ApiError && [403, 404, 409].includes(error.status) ? query.refetch() : undefined,
  });
  if (query.isPending) return <LoadingState label={t("common.loading")} />;
  const resource = query.data?.resource;
  const value = draft ?? resource?.title ?? "";
  const title = value.trim();
  const allowed = resource?.kind === "document" && ranks[resource.role as Role] >= ranks.editor && !isAccessDenied(query.error);
  const disabled = !allowed || query.isFetching || query.isError || save.isPending || !title || title === resource.title;
  const submit = () => { if (!disabled) save.mutate({ title, version: resource.version }); };
  return (
    <ResourceForm>
      {allowed ? <TextInput
        mode="outlined"
        label={t("shell.name")}
        accessibilityLabel={t("shell.name")}
        value={value}
        maxLength={160}
        autoFocus
        selectTextOnFocus
        editable={!save.isPending}
        returnKeyType="done"
        onChangeText={setDraft}
        onSubmitEditing={submit}
      /> : null}
      {allowed ? <FormButton mode="contained" loading={save.isPending} disabled={disabled} onPress={submit}>{t("common.confirm")}</FormButton> : null}
      <FormFeedback error={save.error ?? query.error} notice={!allowed && !query.error ? t("role.none") : undefined} />
      {query.isError ? <FormButton onPress={() => void query.refetch()}>{t("shell.retry")}</FormButton> : null}
    </ResourceForm>
  );
}

const useStyles = createThemedStyles((colors, viewColor) => ({
  page: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: 16 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { color: colors.ink, fontSize: 20, fontWeight: "600" },
  tabs: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
  chip: {
    backgroundColor: viewColor("#fff", "card"),
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chipActive: { backgroundColor: colors.selected, borderColor: colors.selected },
  chipText: { color: colors.secondary, fontSize: 13 },
  chipTextActive: { color: colors.accent, fontWeight: "600" },
  body: { gap: 10, paddingBottom: 24 },
  heading: { color: colors.ink, fontSize: 18, fontWeight: "600" },
  muted: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  notice: { color: colors.danger, fontSize: 13 },
  line: { color: colors.ink, fontSize: 15, lineHeight: 22 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  stat: {
    width: "47%",
    backgroundColor: viewColor("#fff", "card"),
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    padding: 12,
  },
  statValue: { color: colors.ink, fontSize: 22, fontWeight: "600" },
  row: {
    backgroundColor: viewColor("#fff", "card"),
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    padding: 12,
    gap: 4,
  },
  rowTitle: { color: colors.ink, fontSize: 15, fontWeight: "600" },
  snapshot: { color: colors.ink, fontSize: 15, lineHeight: 22 },
}));
