import { createThemedStyles, useMobileColors } from "./theme";
import { FlashList } from "@shopify/flash-list";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { Stack, useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { Button, Dialog, IconButton, List, Portal, ProgressBar, Searchbar, Snackbar, Text, TextInput } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { api, ApiError, isAccessDenied } from "./api";
import { availableChatModel, type ChatModelOptions } from "./ai-model";
import { useAuth } from "./auth";
import { EmptyState, LoadingState } from "./chrome";
import { fileRowPath, folderPageOptions, folderTitle, sharedFolderRole, sharedFolderScope, sharedFoldersOptions, writableRoot, type FileItem, type FileRow, type ParentType, type SharedFolder } from "./file-browser-data";
import { FileBrowserRow } from "./file-browser-row";
import { FileDestinationDialog } from "./file-destination-dialog";
import type { TransferProgress } from "./file-transfer-data";
import { clearPickedUploadFiles, saveFolderFiles, uploadFolderFiles } from "./file-transfers";
import { fileSize, relativeTime } from "./format";
import { useI18n } from "./locale";
import { usePull } from "./query-cache";
import { SharedFolderAccess } from "./shared-folder-access";
import { accessRoute } from "./permissions/api";
import type { Session } from "./session";

type Preview = { file: FileItem } & (
  | { kind: "image" | "web" | "external"; uri: string; fileUri: string }
  | { kind: "text"; text: string }
);
type BrowserRow = FileRow & Partial<Pick<SharedFolder, "role" | "owner" | "public">>;
type DialogState =
  | { kind: "add" | "create" }
  | { kind: "actions" | "rename" | "delete"; target: BrowserRow };

function fileIcon(mime: string) {
  if (mime.startsWith("image/")) return "file-image-outline";
  if (mime === "application/pdf") return "file-pdf-box";
  if (mime.startsWith("text/") || mime === "application/json") return "file-document-outline";
  if (mime.startsWith("video/")) return "file-video-outline";
  if (mime.startsWith("audio/")) return "file-music-outline";
  return "file-outline";
}

function previewKind(mime: string) {
  if (mime.startsWith("image/")) return "image" as const;
  if (mime === "application/pdf" || mime === "text/html" || mime.startsWith("video/") || mime.startsWith("audio/")) return "web" as const;
  if (mime.startsWith("text/") || mime === "application/json" || mime === "application/xml" || mime.endsWith("+json") || mime.endsWith("+xml"))
    return "text" as const;
  return "external" as const;
}

function FileThumb({ item, session }: { item: FileItem; session: Session }) {
  const colors = useMobileColors();
  const styles = useStyles();
  const [full, setFull] = useState(false);
  const [failed, setFailed] = useState(false);
  if (failed) return <List.Icon icon={fileIcon(item.mime)} color={colors.secondary} />;
  const uri = `${session.origin}/api/v1/files/items/${encodeURIComponent(item.id)}/content${full ? "" : "?variant=thumbnail"}`;
  return (
    <Image
      source={{ uri, headers: { Authorization: `Bearer ${session.token}` } }}
      recyclingKey={uri}
      cachePolicy="none"
      style={styles.thumb}
      contentFit="cover"
      onError={() => {
        if (full) setFailed(true);
        else setFull(true);
      }}
    />
  );
}

function FileMenuAction({
  label, icon, onPress, destructive = false,
}: {
  label: string;
  icon: string;
  onPress: () => void;
  destructive?: boolean;
}) {
  const colors = useMobileColors();
  const styles = useStyles();
  return (
    <Button
      mode="outlined"
      icon={icon}
      accessibilityLabel={label}
      textColor={destructive ? colors.danger : undefined}
      contentStyle={styles.menuButton}
      onPress={onPress}
    >
      {label}
    </Button>
  );
}

export function FolderBrowser({
  parentType, parentId, rootFolderId, containerId, title,
}: {
  parentType: ParentType;
  parentId: string;
  rootFolderId?: string;
  containerId?: string;
  title?: string;
}) {
  const styles = useStyles();
  const colors = useMobileColors();
  const router = useRouter();
  const { t, locale } = useI18n();
  const insets = useSafeAreaInsets();
  const client = useQueryClient();
  const { session } = useAuth();
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [destination, setDestination] = useState<{ target: FileRow; operation: "move" | "copy" } | null>(null);
  const [name, setName] = useState("");
  const [filter, setFilter] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const transferScope = useRef<AbortController | null>(null);
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [transfer, setTransfer] = useState<TransferProgress & { kind: "upload" | "download" }>();
  const [transferReport, setTransferReport] = useState<{ summary: string; failures: { name: string; message: string }[] }>();
  useEffect(() => {
    const controller = new AbortController();
    transferScope.current = controller;
    setSelection(null);
    return () => controller.abort();
  }, [session?.origin, session?.token, parentType, parentId]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const sharedRoot = parentType === "system" && parentId === "shared";
  const query = useQuery(folderPageOptions(session, parentType, parentId));
  const shares = useQuery({
    ...sharedFoldersOptions(session),
    enabled: !!session && (sharedRoot || parentType === "folder"),
  });
  const entryId = rootFolderId ?? parentId;
  const share = shares.data?.items.find((folder) => folder.id === entryId);
  // Folder listings do not include a role. The entry into the tree identifies
  // either a personal root folder or a share whose role applies below it.
  const personal = useQuery({
    ...folderPageOptions(session, "system", "root"),
    enabled: !!session && parentType === "folder" && !share,
  });
  const container = useQuery(folderPageOptions(session, "folder", containerId));
  const currentFolder = parentType === "folder" ? (
    shares.data?.items.find((folder) => folder.id === parentId)
    ?? personal.data?.folders.find((folder) => folder.id === parentId)
    ?? container.data?.folders.find((folder) => folder.id === parentId)
  ) : undefined;
  const current = currentFolder ? { ...currentFolder, kind: "folder" as const } : null;
  const ownsEntry = personal.data?.folders.some((folder) => folder.id === entryId);
  const canWrite = writableRoot(parentType, parentId) ||
    (parentType === "folder" && (share ? share.role !== "reader" : ownsEntry));
  const writable = !!query.data && canWrite && !isAccessDenied(query.error);
  const listError = query.error ?? (sharedRoot ? shares.error : null)
    ?? (parentType === "folder" && !canWrite ? (shares.error ?? personal.error) : null);
  const loading = query.isPending || (sharedRoot && shares.isPending);

  async function invalidateFolders() {
    await client.invalidateQueries({ queryKey: ["files", session?.origin] });
  }

  async function refresh() {
    await Promise.all([
      query.refetch(),
      ...(sharedRoot || parentType === "folder" ? [shares.refetch()] : []),
      ...(parentType === "folder" && !share ? [personal.refetch()] : []),
      ...(containerId ? [container.refetch()] : []),
    ]);
  }
  const pull = usePull(refresh);

  function showDialog(next: DialogState | null) {
    setError("");
    setName(next?.kind === "rename" ? next.target.name : "");
    setDialog(next);
  }

  async function run(action: () => Promise<void>, inDialog = false) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : t("common.failed");
      if (inDialog) setError(message);
      else setNotice(message);
      if (isAccessDenied(reason instanceof Error ? reason : null) ||
          (reason instanceof ApiError && reason.status === 409 && dialog?.kind !== "rename")) await invalidateFolders();
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function confirmEdit() {
    if (!dialog || !session) return;
    const next = name.trim();
    if (dialog.kind === "create" && next) {
      await api("/files/folders", {
        body: { name: next, parentId: parentId === "root" ? null : parentId },
        session,
      });
    } else if (dialog.kind === "rename" && next) {
      const { target } = dialog;
      try {
        await api(fileRowPath(target), { method: "PATCH", body: { name: next, version: target.version }, session });
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          await invalidateFolders();
          const read = (type: ParentType, id: string) => client.getQueryData(folderPageOptions(session, type, id).queryKey);
          const shares = client.getQueryData(sharedFoldersOptions(session).queryKey)?.items;
          const page = read(parentType, parentId);
          const fresh = target.kind === "file"
            ? page?.files.find((item) => item.id === target.id)
            : [...(page?.folders ?? []), ...(shares ?? []), ...(read("system", "root")?.folders ?? []),
                ...(containerId ? read("folder", containerId)?.folders ?? [] : [])].find((item) => item.id === target.id);
          if (fresh) setDialog({ kind: "rename", target: { ...target, version: fresh.version, name: fresh.name } });
        }
        throw error;
      }
      if (target.kind === "folder" && target.id === parentId) router.setParams({ title: next });
      void client.invalidateQueries({ queryKey: ["search", session.origin] });
    } else if (dialog.kind === "delete") {
      await api(fileRowPath(dialog.target), {
        method: "DELETE", body: { version: dialog.target.version }, session,
      });
      setNotice(t("fileManager.trashedOne", { name: dialog.target.name }));
    } else return;
    showDialog(null);
    await invalidateFolders();
  }

  async function transferFiles(
    batch: { kind: "upload"; files: { uri: string; name: string }[] } | { kind: "download"; files: FileItem[] },
    signal: AbortSignal,
  ) {
    const uploading = batch.kind === "upload";
    const failureMessage = t(uploading ? "fileManager.uploadFailed" : "doc.downloadFailed");
    try {
      if (!session || signal.aborted || !batch.files.length) return;
      const options = {
        session, signal, failureMessage,
        progress: (value: TransferProgress) => setTransfer({ ...value, kind: batch.kind }),
      };
      const result = batch.kind === "upload"
        ? await uploadFolderFiles(batch.files, { parentType, parentId }, {
          ...options, sizeLimitMessage: t("mobile.files.uploadSizeLimit"),
        })
        : await saveFolderFiles(batch.files, options);
      if (uploading || result?.failures.some(({ reason }) => reason instanceof ApiError && isAccessDenied(reason))) {
        await invalidateFolders();
      }
      if (!result || signal.aborted) return;
      const total = batch.files.length;
      const summary = t(uploading ? "mobile.files.uploaded" : "mobile.files.saved", { count: result.count, total });
      if (result.count === total) {
        if (!uploading) setSelection(null);
        setNotice(summary);
      } else {
        setTransferReport({
          summary,
          failures: result.failures.map(({ name, reason }) => ({
            name, message: reason instanceof ApiError ? reason.message : failureMessage,
          })),
        });
      }
    } finally {
      setTransfer(undefined);
      if (batch.kind === "upload") await clearPickedUploadFiles(batch.files);
    }
  }

  function pickDocument() {
    const signal = transferScope.current?.signal;
    showDialog(null);
    if (!signal) return;
    void run(async () => {
      const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: true });
      if (!picked.canceled) {
        const files = picked.assets.map(({ uri, name }) => ({ uri, name: name || t("shell.unnamed") }));
        await transferFiles({ kind: "upload", files }, signal);
      }
    });
  }

  function pickImage(source: "library" | "camera") {
    const signal = transferScope.current?.signal;
    showDialog(null);
    if (!signal) return;
    void run(async () => {
      const camera = source === "camera";
      const permission = camera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setNotice(t(camera ? "mobile.files.camera.permission" : "mobile.files.album.permission"));
        return;
      }
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ["images"], quality: 1, ...(!camera ? { allowsMultipleSelection: true } : {}),
      };
      const picked = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      if (!picked.canceled) {
        const files = picked.assets.map(({ uri, fileName }, index) => ({
          uri, name: fileName || `${t("mobile.ai.delivery.image")}-${Date.now()}-${index + 1}.jpg`,
        }));
        await transferFiles({ kind: "upload", files }, signal);
      }
    });
  }

  async function cacheFile(item: FileItem, download = false) {
    if (!session || !FileSystem.cacheDirectory) throw new Error(t("fileManager.readFailed"));
    const filename = item.name.replace(/[^\w.\u4e00-\u9fff-]+/g, "_");
    const downloaded = await FileSystem.downloadAsync(
      `${session.origin}/api/v1${fileRowPath({ kind: "file", ...item })}/content${download ? "?download=1" : ""}`,
      FileSystem.cacheDirectory + item.id + "-" + filename,
      { headers: { Authorization: `Bearer ${session.token}` } },
    );
    if (downloaded.status < 200 || downloaded.status >= 300) throw new Error(t("fileManager.readFailed"));
    return downloaded.uri;
  }

  async function openFile(item: FileItem) {
    const fileUri = await cacheFile(item);
    const kind = previewKind(item.mime);
    if (kind === "text") {
      const text = await FileSystem.readAsStringAsync(fileUri);
      setPreview({ kind, file: item, text: text.length > 20000 ? text.slice(0, 20000) + "\n…" : text });
      return;
    }
    const uri = kind === "web" && Platform.OS === "android"
      ? await FileSystem.getContentUriAsync(fileUri).catch(() => fileUri)
      : fileUri;
    setPreviewFailed(false);
    setPreview({ kind, uri, fileUri, file: item });
  }

  function canManage(item: BrowserRow) {
    if (!writable || item.locked) return false;
    if (item.kind === "file") return true;
    return !item.virtual && (!sharedRoot || item.role === "owner" || (item.role === "admin" && item.parent_id !== "shared"));
  }

  function canRename(item: BrowserRow) {
    if (!writable || item.locked) return false;
    if (item.kind === "file") return true;
    return !item.virtual && item.role !== "reader";
  }

  function open(item: BrowserRow) {
    if (item.kind === "file") {
      void run(() => openFile(item));
      return;
    }
    router.push({
      pathname: "/folder/[id]",
      params: {
        id: item.id, title: item.name, parentType: item.type,
        ...(item.type === "folder" ? { rootFolderId: parentType === "folder" ? entryId : item.id } : {}),
        ...(item.type === "folder" && parentType === "folder" ? { containerId: parentId } : {}),
      },
    });
  }

  const folders = sharedRoot ? shares.data?.items : query.data?.folders;
  const rows: BrowserRow[] = [
    ...(folders ?? []).map((item) => ({ ...item, kind: "folder" as const })),
    ...(query.data?.files ?? []).map((item) => ({ ...item, kind: "file" as const })),
  ];
  const keyword = filter.trim().toLocaleLowerCase();
  const visible = keyword ? rows.filter((item) => {
    const title = item.kind === "folder" ? folderTitle(item, t) : item.name;
    return title.toLocaleLowerCase().includes(keyword);
  }) : rows;
  const visibleFiles = visible.filter((item) => item.kind === "file");
  const selectedFiles = (query.data?.files ?? []).filter((item) => selection?.has(item.id));
  const canDownload = !!query.data && !isAccessDenied(query.error);
  const selecting = selection !== null;
  const toggleSelected = (id: string) => setSelection((current) => {
    if (!current) return current;
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const downloadSelection = () => {
    const signal = transferScope.current?.signal;
    if (!signal || !canDownload) return;
    void run(() => transferFiles({ kind: "download", files: selectedFiles }, signal));
  };
  const createLabel = t(sharedRoot ? "fileManager.newSharedFolder" : "fileManager.newFolder");
  const actionTarget = dialog?.kind === "actions" ? dialog.target : null;
  const editingName = dialog?.kind === "create" || dialog?.kind === "rename";
  const confirmDisabled = busy || (editingName && (!name.trim() || (dialog?.kind === "rename" && name.trim() === dialog.target.name)));
  const previewRow = preview ? rows.find((item) => item.kind === "file" && item.id === preview.file.id) : undefined;

  return (
    <View style={styles.page}>
      <Stack.Screen options={{
        title: folderTitle({ id: parentId, type: parentType, name: current?.name ?? title ?? "" }, t),
        headerRight: session && query.data ? () => (
          <IconButton icon="creation" accessibilityLabel={t("nav.assistant")} disabled={busy} onPress={() => void run(async () => {
            const model = availableChatModel(await api<ChatModelOptions>("/ai/options", { session }));
            if (!model) throw new Error(t("chat.noModel"));
            const name = folderTitle({ id: parentId, type: parentType, name: current?.name ?? title ?? "" }, t);
            const chat = await api<{ id: string }>("/ai/sessions", { session, body: { title: name.slice(0, 100), modelId: model.id } });
            await client.invalidateQueries({ queryKey: ["ai-sessions", session.origin] });
            router.push({ pathname: "/ai/[id]", params: { id: chat.id, folderId: parentId, folderType: parentType, title: name } });
          })} />
        ) : undefined,
      }} />
      <View style={styles.toolbar}>
        <Searchbar
          value={filter}
          onChangeText={setFilter}
          accessibilityLabel={t("fileManager.searchFolder")}
          placeholder={t("fileManager.searchFolder")}
          autoCapitalize="none"
          style={styles.search}
          inputStyle={styles.searchInput}
        />
        {selecting || (canDownload && visibleFiles.length > 0) ? (
          <IconButton icon={selecting ? "close" : "checkbox-multiple-marked-outline"} style={styles.add}
            accessibilityLabel={t(selecting ? "common.cancel" : "mobile.files.selectFiles")}
            disabled={busy} onPress={() => setSelection(selecting ? null : new Set())} />
        ) : null}
        {!selecting && current && canRename(current) ? (
          <IconButton icon="pencil" style={styles.add} accessibilityLabel={t("shell.rename")} disabled={busy} onPress={() => showDialog({ kind: "rename", target: current })} />
        ) : null}
        {!selecting && writable ? (
          <IconButton
            icon="plus"
            mode="contained"
            iconColor={colors.accent}
            containerColor={colors.selected}
            accessibilityLabel={t("chat.addFiles")}
            loading={busy}
            disabled={busy}
            onPress={() => showDialog({ kind: "add" })}
            style={styles.add}
          />
        ) : null}
      </View>
      {selecting ? (
        <View style={styles.selectionBar}>
          <Text style={styles.selectionCount} accessibilityLiveRegion="polite">
            {t("fileManager.selectedCount", { count: selectedFiles.length })}
          </Text>
          <Button compact disabled={busy || !canDownload || !visibleFiles.some(({ id }) => !selection.has(id))}
            onPress={() => setSelection((current) => current && new Set([...current, ...visibleFiles.map(({ id }) => id)]))}>
            {t("common.selectAll")}
          </Button>
          <Button mode="contained" icon="download" loading={busy} disabled={busy || !canDownload || !selectedFiles.length}
            onPress={downloadSelection}>{t("mobile.files.saveToFolder")}</Button>
        </View>
      ) : null}
      {transfer ? (
        <View style={styles.transfer}>
          <Text accessibilityLiveRegion="polite">
            {t(transfer.kind === "upload" ? "mobile.files.uploadProgress" : "mobile.files.downloadProgress", {
              current: transfer.processed + 1, total: transfer.total,
            })}
          </Text>
          <Text numberOfLines={1} style={styles.transferName}>{transfer.name}</Text>
          <ProgressBar progress={transfer.processed / transfer.total} color={colors.accent} />
        </View>
      ) : null}
      {parentType === "folder" && share && query.data ? (
        <SharedFolderAccess folder={share} inherited={parentId !== share.id} />
      ) : null}
      <FlashList
        data={visible}
        extraData={selection}
        keyExtractor={(item) => `${item.kind}:${item.id}`}
        estimatedItemSize={63}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: Math.max(16, insets.bottom) }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
        ListHeaderComponent={listError ? (
          <View style={styles.problem}>
            <Text accessibilityLiveRegion="polite" style={styles.problemText}>{listError.message}</Text>
            <Button onPress={() => void refresh()}>{t("shell.retry")}</Button>
          </View>
        ) : null}
        ListEmptyComponent={loading ? <LoadingState label={t("fileManager.loading")} /> : !listError ? (
          <EmptyState
            title={t(keyword ? "fileManager.noMatches" : sharedRoot ? "fileManager.noShared" : "fileManager.empty")}
            detail={keyword ? t("fileManager.searchHelp") : writable ? t("fileManager.emptyHelp") : undefined}
          />
        ) : null}
        renderItem={({ item }) => {
          const folder = item.kind === "folder";
          const updated = item.updated_at ? relativeTime(item.updated_at, locale) : "";
          const scope = folder && item.public !== undefined
            ? sharedFolderScope({ public: item.public, parent_id: item.parent_id }) : undefined;
          const detail = folder
            ? [item.role ? t(sharedFolderRole[item.role]) : updated, scope ? t(scope) : undefined, item.owner?.display_name].filter(Boolean).join(" · ")
            : [fileSize(item.size), updated].filter(Boolean).join(" · ");
          return (
            <FileBrowserRow
              title={folder ? folderTitle(item, t) : item.name}
              detail={detail}
              icon={!folder && item.mime.startsWith("image/") && session
                ? <FileThumb key={item.id} item={item} session={session} />
                : <List.Icon icon={folder ? "folder" : fileIcon(item.mime)} color={folder ? colors.accent : colors.secondary} />}
              onOpen={() => { if (selecting && !folder) toggleSelected(item.id); else open(item); }}
              onMenu={!selecting && (!folder || !item.virtual) ? () => showDialog({ kind: "actions", target: item }) : undefined}
              selected={selecting && !folder ? selection.has(item.id) : undefined}
              disabled={busy || (selecting && folder)}
            />
          );
        }}
      />
      {transferReport ? (
        <Portal>
          <Dialog visible onDismiss={() => setTransferReport(undefined)} style={styles.dialog}>
            <Dialog.Title>{transferReport.summary}</Dialog.Title>
            {transferReport.failures.length ? (
              <Dialog.ScrollArea>
                <ScrollView style={styles.failures} contentContainerStyle={styles.actions}>
                  {transferReport.failures.map(({ name, message }, index) => (
                    <View key={index}>
                      <Text variant="labelLarge">{name}</Text>
                      <Text style={styles.problemText}>{message}</Text>
                    </View>
                  ))}
                </ScrollView>
              </Dialog.ScrollArea>
            ) : null}
            <Dialog.Actions><Button onPress={() => setTransferReport(undefined)}>{t("dialog.close")}</Button></Dialog.Actions>
          </Dialog>
        </Portal>
      ) : null}
      <Portal>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "height" : undefined} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
          <Dialog visible={!!dialog} onDismiss={() => { if (!working.current) showDialog(null); }} style={styles.dialog}>
            <Dialog.Title numberOfLines={2}>
              {actionTarget?.name ?? (
                dialog?.kind === "rename" ? t("shell.rename")
                  : dialog?.kind === "delete" ? t("fileManager.trash")
                  : dialog?.kind === "create" ? createLabel
                  : t("chat.addFiles")
              )}
            </Dialog.Title>
            <Dialog.Content style={styles.actions}>
              {dialog?.kind === "add" ? (
                <>
                  <FileMenuAction label={createLabel} icon="folder-plus" onPress={() => showDialog({ kind: "create" })} />
                  <FileMenuAction label={t("fileManager.uploadLocal")} icon="upload" onPress={pickDocument} />
                  <FileMenuAction label={t("mobile.files.camera")} icon="camera" onPress={() => pickImage("camera")} />
                  <FileMenuAction label={t("mobile.files.album")} icon="image" onPress={() => pickImage("library")} />
                </>
              ) : null}
              {actionTarget?.kind === "file" ? (
                <FileMenuAction label={t("doc.download")} icon="download" onPress={() => {
                  showDialog(null);
                  void run(async () => {
                    const uri = await cacheFile(actionTarget, true);
                    await Sharing.shareAsync(uri, { mimeType: actionTarget.mime, dialogTitle: actionTarget.name });
                  });
                }} />
              ) : null}
              {actionTarget?.kind === "folder" && actionTarget.parent_id === "shared" ? (
                <FileMenuAction label={t("share.title")} icon="shield-outline" onPress={() => {
                  showDialog(null);
                  router.push(accessRoute({ kind: "folder", id: actionTarget.id }));
                }} />
              ) : null}
              {actionTarget && canRename(actionTarget) ? (
                <FileMenuAction label={t("shell.rename")} icon="pencil" onPress={() => showDialog({ kind: "rename", target: actionTarget })} />
              ) : null}
              {actionTarget ? (
                <FileMenuAction label={t("fileManager.copyToDialog")} icon="content-copy" onPress={() => {
                  showDialog(null);
                  setDestination({ target: actionTarget, operation: "copy" });
                }} />
              ) : null}
              {actionTarget && canManage(actionTarget) ? (
                <>
                  <FileMenuAction label={t("fileManager.moveToDialog")} icon="folder-move" onPress={() => {
                    showDialog(null);
                    setDestination({ target: actionTarget, operation: "move" });
                  }} />
                  <FileMenuAction label={t("fileManager.trash")} destructive icon="trash-can-outline" onPress={() =>
                    showDialog({ kind: "delete", target: actionTarget })
                  } />
                </>
              ) : null}
              {editingName ? (
                <TextInput
                  mode="outlined"
                  label={t("fileManager.name")}
                  accessibilityLabel={t("fileManager.name")}
                  value={name}
                  onChangeText={setName}
                  maxLength={255}
                  autoFocus
                  autoCorrect={false}
                  selectTextOnFocus
                  editable={!busy}
                  returnKeyType="done"
                  onSubmitEditing={() => { if (!confirmDisabled) void run(confirmEdit, true); }}
                />
              ) : null}
              {dialog?.kind === "delete" ? (
                <Text>{t("fileManager.trashQuestionOne", { name: dialog.target.name })}</Text>
              ) : null}
              {error ? <Text accessibilityLiveRegion="polite" style={styles.problemText}>{error}</Text> : null}
            </Dialog.Content>
            <Dialog.Actions>
              <Button disabled={busy} onPress={() => showDialog(null)}>{t("common.cancel")}</Button>
              {editingName || dialog?.kind === "delete" ? (
                <Button
                  loading={busy}
                  disabled={confirmDisabled}
                  onPress={() => void run(confirmEdit, true)}
                >
                  {t(dialog?.kind === "create" ? "fileManager.create" : "common.confirm")}
                </Button>
              ) : null}
            </Dialog.Actions>
          </Dialog>
        </KeyboardAvoidingView>
      </Portal>
      {destination && session ? (
        <FileDestinationDialog
          {...destination}
          session={session}
          onClose={() => setDestination(null)}
          onSaved={() => {
            setDestination(null);
            setNotice(t(destination.operation === "copy" ? "fileManager.copiedMany" : "fileManager.movedMany", { count: 1 }));
            void invalidateFolders();
            void client.invalidateQueries({ queryKey: ["search", session.origin] });
          }}
        />
      ) : null}
      <Modal visible={!!preview} animationType="slide" onRequestClose={() => setPreview(null)}>
        <View style={[styles.preview, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <View style={styles.previewBar}>
            <Text style={styles.previewTitle} numberOfLines={1}>{preview?.file.name}</Text>
            {previewRow && canRename(previewRow) ? <IconButton icon="pencil" style={styles.add} accessibilityLabel={t("shell.rename")} onPress={() => {
              setPreview(null);
              showDialog({ kind: "rename", target: previewRow });
            }} /> : null}
            <Button onPress={() => setPreview(null)}>{t("dialog.close")}</Button>
          </View>
          {preview?.kind === "image" ? <Image source={{ uri: preview.uri }} style={styles.previewImage} contentFit="contain" /> : null}
          {preview?.kind === "web" && !previewFailed ? (
            <WebView
              style={styles.previewWeb}
              source={{ uri: preview.uri }}
              originWhitelist={["*"]}
              allowFileAccess
              allowFileAccessFromFileURLs
              allowUniversalAccessFromFileURLs
              allowingReadAccessToURL={FileSystem.cacheDirectory ?? undefined}
              allowsInlineMediaPlayback
              onError={() => setPreviewFailed(true)}
              onHttpError={() => setPreviewFailed(true)}
            />
          ) : null}
          {preview?.kind === "text" ? (
            <ScrollView contentContainerStyle={styles.previewTextWrap}>
              <Text selectable style={styles.previewText}>{preview.text}</Text>
            </ScrollView>
          ) : null}
          {preview?.kind === "external" || preview?.kind === "web" ? (
            <View style={styles.previewTextWrap}>
              {preview.kind === "external" || previewFailed
                ? <Text style={styles.previewText}>{t("mobile.files.externalPreview")}</Text> : null}
              <Button
                mode="contained"
                buttonColor={colors.accent}
                onPress={() => void run(() => Sharing.shareAsync(preview.fileUri, { mimeType: preview.file.mime, dialogTitle: preview.file.name }))}
              >
                {t("mobile.files.openWith")}
              </Button>
            </View>
          ) : null}
        </View>
      </Modal>
      <Snackbar visible={!!notice} onDismiss={() => setNotice("")} duration={3000}>{notice}</Snackbar>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  page: { flex: 1, backgroundColor: colors.bg },
  toolbar: { paddingHorizontal: 14, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 8 },
  search: { flex: 1, backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: 12 },
  searchInput: { minHeight: 46, fontSize: 15 },
  add: { width: 48, height: 48, margin: 0, borderRadius: 12 },
  selectionBar: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingBottom: 8 },
  selectionCount: { flexGrow: 1, color: colors.secondary },
  transfer: { gap: 4, paddingHorizontal: 16, paddingBottom: 12 },
  transferName: { color: colors.secondary },
  failures: { maxHeight: 280 },
  problem: { paddingHorizontal: 14, alignItems: "center", flexDirection: "row", gap: 8 },
  problemText: { flexShrink: 1, color: colors.danger },
  dialog: { backgroundColor: colors.card },
  actions: { gap: 8 },
  menuButton: { minHeight: 44 },
  preview: { flex: 1, backgroundColor: colors.bg },
  previewBar: { flexDirection: "row", alignItems: "center", paddingLeft: 16 },
  previewTitle: { flex: 1, color: colors.ink, fontSize: 16, fontWeight: "600" },
  previewImage: { flex: 1, width: "100%", backgroundColor: "#111" },
  previewWeb: { flex: 1, backgroundColor: colors.card },
  previewTextWrap: { padding: 16, gap: 12 },
  previewText: { color: colors.ink, fontSize: 15, lineHeight: 22 },
  thumb: { width: 38, height: 38, borderRadius: 7, backgroundColor: colors.lineSoft },
}));
