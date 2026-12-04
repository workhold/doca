import { useQuery } from "@tanstack/react-query";
import type { AssistantLaunchDraft } from "@smartdoca/plugin-sdk/web";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import { ArrowDown, ArrowUp, AtSign, Check, ChevronDown, FileText, Globe, Plus, Sparkles, Square, X } from "lucide-react-native";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Composer, GiftedChat, InputToolbar, type IMessage } from "react-native-gifted-chat";
import { Button, Dialog, IconButton, Portal } from "react-native-paper";
import EventSource from "react-native-sse";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, ApiError, uuid, type Resource } from "../../src/api";
import { AnswerBody, ApprovalCards, type ApprovalItem } from "../../src/ai-answer";
import { availableChatModel, type ChatModelOptions } from "../../src/ai-model";
import { openDocument } from "../../src/ai-open";
import { ReferencePicker } from "../../src/ai-reference-picker";
import { AiTrace, type TraceEvent, type TraceOperation } from "../../src/ai-trace";
import { systemErrorMessage } from "../../src/system-errors";
import { useI18n } from "../../src/locale";
import { useAuth } from "../../src/auth";
import { consumeAssistantDraft } from "../../src/ai-launch";
import { colors } from "../../src/chrome";
import { fileSize } from "../../src/format";

type ChatAttachment = {
  id: string;
  filename: string;
  mime: string;
  size: number;
  uri?: string;
};
type ChatReference = AssistantLaunchDraft["references"][number];
type ApiMessage = {
  id: string;
  role: string;
  text: string;
  createdAt: string;
  attachments?: ChatAttachment[];
  references?: ChatReference[];
};
type ChatMessage = IMessage & { attachments?: ChatAttachment[]; references?: ChatReference[]; revision?: number };
type PendingFile = {
  localId: string;
  name: string;
  mime: string;
  size: number;
  uri: string;
  status: "uploading" | "done" | "error";
  id?: string;
};
type Job = {
  id: string;
  status: string;
  error?: string | null;
  progress?: {
    text?: string;
    reasoning?: string;
    events?: TraceEvent[];
    approvals?: ApprovalItem[];
  };
};
type Detail = {
  session: { id: string; title: string; model_id: string | null };
  messages: ApiMessage[];
  jobs: Job[];
  operations?: TraceOperation[];
};
type Options = ChatModelOptions<{ id: string; name: string }> & { webSearchAvailable: boolean };
type JobEvent = {
  id: string;
  status: string;
  error?: string | null;
  progress?: {
    text?: string;
    appendText?: boolean;
    reasoning?: string;
    appendReasoning?: boolean;
    events?: TraceEvent[];
    eventOffset?: number;
    approvals?: ApprovalItem[];
  };
};

const activeStatus = new Set(["queued", "running", "awaiting_approval", "awaiting_dependency"]);
const doneStatus = new Set(["completed", "failed", "cancelled", "interrupted"]);

const maxFiles = 8;
const maxFileBytes = 20 * 1024 * 1024;
const maxTotalBytes = 25 * 1024 * 1024;

function toMessages(rows: ApiMessage[]): ChatMessage[] {
  return [...rows]
    .filter((row) => row.text || row.attachments?.length)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map((row) => ({
      _id: row.id,
      text: row.text,
      createdAt: new Date(row.createdAt),
      user: row.role === "user" ? { _id: "me", name: "我" } : { _id: "ai", name: "Doca" },
      attachments: row.attachments?.filter((file) => file.id && file.filename),
      references: row.references,
    }));
}

function merge(server: ChatMessage[], live: Map<string, string>, traced: Set<string>): ChatMessage[] {
  const extras: ChatMessage[] = [];
  const ids = new Set([...live.keys(), ...traced]);
  for (const jobId of ids) {
    const text = live.get(jobId) ?? "";
    const sample = text.slice(0, Math.min(24, text.length));
    const present = !!sample && server.some((item) => item.user._id === "ai" && item.text.includes(sample));
    const saved = server.some((item) => linkedJob(item._id) === jobId);
    if (!present && !saved && (text || traced.has(jobId))) {
      extras.push({
        _id: `live:${jobId}`,
        text,
        createdAt: new Date(),
        user: { _id: "ai", name: "Doca" },
      });
    }
  }
  return [...extras, ...server];
}

function tracesFrom(jobs: Job[]) {
  const next: Record<string, TraceEvent[]> = {};
  for (const job of jobs) {
    if (job.progress?.events?.length) next[job.id] = job.progress.events;
  }
  return next;
}

function linkedJob(id: string | number) {
  const value = String(id);
  if (value.startsWith("live:")) return value.slice(5);
  if (value.endsWith("-answer")) return value.slice(0, -"-answer".length);
  return "";
}

const prompts = [
  ["chat.outline", "chat.outlinePrompt"],
  ["chat.draft", "chat.draftPrompt"],
  ["chat.research", "chat.researchPrompt"],
] as const;
export function Conversation({ sessionId, heading, inTabs = false }: {
  sessionId?: string;
  heading?: string;
  inTabs?: boolean;
}) {
  const { t } = useI18n();
  const params = useLocalSearchParams<{ id: string; title?: string; launch?: string }>();
  const id = sessionId || (typeof params.id === "string" ? params.id : "");
  const title = heading ?? (typeof params.title === "string" ? params.title : undefined);
  const navigation = useNavigation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [contentWidth, setContentWidth] = useState(width);
  const { session } = useAuth();
  const [launch, setLaunch] = useState<ReturnType<typeof consumeAssistantDraft>>(null);
  const [composerText, setComposerText] = useState("");
  const [references, setReferences] = useState<ChatReference[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [pickingAttachment, setPickingAttachment] = useState(false);
  const [pickingReference, setPickingReference] = useState(false);
  const [pickingModel, setPickingModel] = useState(false);
  const [chosenModel, setChosenModel] = useState<string | null>(null);
  const [changingModel, setChangingModel] = useState(false);
  const [webChoice, setWebChoice] = useState<boolean | null>(null);
  const [sending, setSending] = useState(false);
  const sendPending = useRef(false);
  const [stopping, setStopping] = useState(false);
  const draftScope = `${session?.origin}:${session?.token}:${id}`;
  const previousDraftScope = useRef(draftScope);
  useEffect(() => {
    if (previousDraftScope.current !== draftScope) {
      previousDraftScope.current = draftScope;
      setLaunch(null);
      setComposerText("");
      setReferences([]);
      setPending([]);
      setChosenModel(null);
      setWebChoice(null);
    }
    const draft = consumeAssistantDraft(session, params.launch, id);
    if (!draft) return;
    setLaunch(draft);
    setComposerText(draft.text);
    setReferences(draft.references);
    setPending(draft.attachments.map(file => ({
      localId: file.id, id: file.id, name: file.filename, mime: file.mime, size: file.size, uri: "", status: "done",
    })));
  }, [params.launch, id, session?.origin, session?.token]);
  const [traces, setTraces] = useState<Record<string, TraceEvent[]>>({});
  const [reasoning, setReasoning] = useState<Record<string, string>>({});
  const [typing, setTyping] = useState(false);
  const [error, setError] = useState("");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [deciding, setDeciding] = useState(false);
  const [recoveringSince, setRecoveringSince] = useState<number | null>(null);
  const buffers = useRef(new Map<string, string>());
  const reasons = useRef(new Map<string, string>());
  const tracesRef = useRef<Record<string, TraceEvent[]>>({});
  const watch = useRef(new Set<string>());
  const source = useRef<EventSource<"job" | "revoked"> | null>(null);
  const alive = useRef(true);
  const seeded = useRef(false);

  const detail = useQuery({
    queryKey: ["ai-session", session?.origin, id],
    enabled: !!session && !!id,
    staleTime: 0,
    refetchInterval: recoveringSince === null ? false : 2500,
    queryFn: ({ signal }) => api<Detail>(`/ai/sessions/${id}`, { session, signal }),
  });
  const options = useQuery({
    queryKey: ["ai-options", session?.origin],
    enabled: !!session,
    queryFn: ({ signal }) => api<Options>("/ai/options", { session, signal }),
  });
  const refetch = detail.refetch;
  useEffect(() => {
    if (detail.data?.jobs) setJobs(detail.data.jobs);
  }, [detail.data]);
  const rememberTraces = useCallback((next: Record<string, TraceEvent[]>) => {
    tracesRef.current = next;
    setTraces(next);
  }, []);
  const currentModel = availableChatModel(options.data, chosenModel, launch?.modelId, detail.data?.session.model_id);
  const modelId = currentModel?.id ?? "";
  const webSearchAvailable = !!options.data?.webSearchAvailable;
  const webSearch = webSearchAvailable && (webChoice ?? true);
  const hasActiveJob = jobs.some((job) => activeStatus.has(job.status));

  useLayoutEffect(() => {
    if (inTabs) return;
    navigation.setOptions({
      title: detail.data?.session.title || title || t("mobile.screen.conversation"),
      headerRight: () => <IconButton icon="cog-outline" accessibilityLabel={t("chat.preferences")} onPress={() => router.push("/ai/settings")} />,
    });
  }, [detail.data?.session.title, inTabs, navigation, router, t, title]);

  const closeStream = useCallback(() => {
    const current = source.current;
    source.current = null;
    // EventSource can schedule its next connection after dispatching an event.
    if (current) queueMicrotask(() => current.close());
  }, []);

  const stopStream = useCallback(() => {
    closeStream();
    setRecoveringSince(null);
  }, [closeStream]);

  const recoverReply = useCallback(() => {
    closeStream();
    setRecoveringSince(Date.now());
    void refetch({ cancelRefetch: false });
  }, [closeStream, refetch]);

  const applySnapshot = useCallback((snapshot: Detail) => {
    const tracked = new Set(watch.current);
    const liveJobs = snapshot.jobs.filter((job) => activeStatus.has(job.status));
    for (const job of liveJobs) watch.current.add(job.id);
    for (const job of snapshot.jobs) {
      if (job.progress?.reasoning) reasons.current.set(job.id, job.progress.reasoning);
      if (watch.current.has(job.id) && job.progress?.text !== undefined) buffers.current.set(job.id, job.progress.text);
      if (doneStatus.has(job.status) && watch.current.delete(job.id) && job.error) setError(job.error);
    }
    const next = toMessages(snapshot.messages);
    const savedIds = new Set(next.map((item) => item._id));
    for (const message of next) {
      if (message.user._id === "ai") buffers.current.delete(linkedJob(message._id));
    }
    const nextTraces = tracesFrom(snapshot.jobs);
    rememberTraces(nextTraces);
    setReasoning(Object.fromEntries(reasons.current));
    setMessages((current) => {
      const unsaved = current.filter((message) =>
        message.user._id === "me" && tracked.has(String(message._id)) && !savedIds.has(message._id),
      );
      return merge([...unsaved, ...next], buffers.current, new Set(Object.keys(nextTraces)));
    });
    setTyping(liveJobs.some((job) => job.status !== "awaiting_dependency" && !buffers.current.get(job.id)));
  }, [rememberTraces]);

  const settle = useCallback(async (stream: EventSource<"job" | "revoked">) => {
    const result = await refetch();
    if (source.current !== stream || watch.current.size) return;
    if (!result.isSuccess) {
      recoverReply();
      return;
    }
    applySnapshot(result.data);
    if (!watch.current.size) stopStream();
  }, [applySnapshot, recoverReply, refetch, stopStream]);

  const startStream = useCallback(() => {
    if (!session || !id || !alive.current) return;
    stopStream();
    const stream = new EventSource<"job" | "revoked">(
      `${session.origin}/api/v1/ai/sessions/${id}/stream`,
      {
        headers: {
          Authorization: `Bearer ${session.token}`,
          Accept: "text/event-stream",
        },
        pollingInterval: 1500,
      },
    );
    source.current = stream;
    stream.addEventListener("job", (event) => {
      if (source.current !== stream || !event.data) return;
      const data = JSON.parse(event.data) as JobEvent;
      if (!watch.current.has(data.id)) {
        if (!activeStatus.has(data.status)) return;
        watch.current.add(data.id);
      }
      const patch = data.progress;
      if (patch && typeof patch.reasoning === "string" && patch.reasoning) {
        const previousReason = reasons.current.get(data.id) ?? "";
        reasons.current.set(data.id, patch.appendReasoning ? previousReason + patch.reasoning : patch.reasoning);
        setReasoning(Object.fromEntries(reasons.current));
      }
      if (patch?.events) {
        const previous = tracesRef.current[data.id] ?? [];
        rememberTraces({
          ...tracesRef.current,
          [data.id]: [...previous.slice(0, patch.eventOffset ?? 0), ...patch.events],
        });
      }
      const traced = new Set(Object.keys(tracesRef.current));
      if (patch && typeof patch.text === "string") {
        const previousText = buffers.current.get(data.id) ?? "";
        buffers.current.set(data.id, patch.appendText ? previousText + patch.text : patch.text);
        setMessages((current) =>
          merge(
            current.filter((item) => !String(item._id).startsWith("live:")),
            buffers.current,
            traced,
          ),
        );
        setTyping(data.status !== "awaiting_dependency" && !buffers.current.get(data.id));
      } else if (patch?.events || patch?.approvals) {
        setMessages((current) =>
          merge(
            current.filter((item) => !String(item._id).startsWith("live:")),
            buffers.current,
            traced,
          ),
        );
      }
      setJobs((current) => {
        const previous = current.find((job) => job.id === data.id);
        const next: Job = {
          id: data.id,
          status: data.status,
          error: data.error,
          progress: {
            ...previous?.progress,
            approvals: patch && "approvals" in patch ? patch.approvals : previous?.progress?.approvals,
          },
        };
        return [next, ...current.filter((job) => job.id !== data.id)];
      });
      setMessages((current) =>
        current.map((item) => (linkedJob(item._id) === data.id ? { ...item, revision: Date.now() } : item)),
      );
      if (doneStatus.has(data.status)) {
        watch.current.delete(data.id);
        if (data.error) setError(data.error);
        if (watch.current.size === 0) void settle(stream);
      }
    });
    stream.addEventListener("revoked", () => {
      if (source.current !== stream) return;
      setError("会话已失效");
      setTyping(false);
      stopStream();
    });
    stream.addEventListener("error", (event) => {
      if (source.current !== stream) return;
      if (event.type === "error" && (event.xhrStatus === 401 || event.xhrStatus === 403)) {
        setError("无法继续接收回复");
        setTyping(false);
        stopStream();
        return;
      }
      recoverReply();
    });
  }, [id, recoverReply, rememberTraces, session, settle, stopStream]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      closeStream();
    };
  }, [closeStream]);

  useEffect(() => {
    if (!detail.data || seeded.current) return;
    seeded.current = true;
    applySnapshot(detail.data);
    if (watch.current.size) startStream();
  }, [applySnapshot, detail.data, startStream]);

  useEffect(() => {
    if (recoveringSince === null) return;
    if (detail.error instanceof ApiError && [401, 403, 404].includes(detail.error.status)) {
      setError(detail.error.message);
      setTyping(false);
      stopStream();
    }
    if (detail.isSuccess && detail.dataUpdatedAt >= recoveringSince) {
      applySnapshot(detail.data);
      if (!watch.current.size) stopStream();
    }
  }, [applySnapshot, detail.data, detail.dataUpdatedAt, detail.error, detail.isSuccess, recoveringSince, stopStream]);

  async function fileByteSize(uri: string, reported?: number | null) {
    if (reported && reported > 0) return reported;
    const info = await FileSystem.getInfoAsync(uri);
    return info.exists && !info.isDirectory ? info.size ?? 0 : 0;
  }

  async function addFiles(assets: { uri: string; name: string; mime?: string | null; size?: number | null }[]) {
    if (!session) return;
    const room = maxFiles - pending.length;
    if (room <= 0) {
      setError("每条消息最多 8 个附件");
      return;
    }
    let used = pending.reduce((sum, item) => sum + item.size, 0);
    const accepted: PendingFile[] = [];
    for (const asset of assets.slice(0, room)) {
      const size = await fileByteSize(asset.uri, asset.size);
      if (!size || size > maxFileBytes) {
        setError("请选择非空且不超过 20MB 的文件");
        continue;
      }
      if (used + size > maxTotalBytes) {
        setError("每条消息的附件总大小不能超过 25MB");
        continue;
      }
      used += size;
      accepted.push({
        localId: uuid(),
        name: asset.name.slice(0, 255),
        mime: asset.mime || "application/octet-stream",
        size,
        uri: asset.uri,
        status: "uploading",
      });
    }
    if (assets.length > room) setError("每条消息最多 8 个附件");
    if (!accepted.length) return;
    setPending((current) => [...current, ...accepted]);
    for (const file of accepted) void uploadPending(file);
  }

  async function uploadPending(file: PendingFile) {
    if (!session) return;
    try {
      const result = await FileSystem.uploadAsync(
        `${session.origin}/api/v1/assets?purpose=ai_attachment&filename=${encodeURIComponent(file.name)}`,
        file.uri,
        {
          httpMethod: "POST",
          uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
          headers: {
            accept: "application/json",
            authorization: `Bearer ${session.token}`,
            "content-type": "application/octet-stream",
          },
        },
      );
      const data = result.body ? JSON.parse(result.body) : {};
      if (result.status >= 400) throw new Error(data.message ?? "上传失败");
      setPending((current) =>
        current.map((item) =>
          item.localId === file.localId
            ? {
                ...item,
                status: "done",
                id: String(data.id),
                name: String(data.filename || item.name),
                mime: String(data.mime || item.mime),
                size: Number(data.size || item.size),
              }
            : item,
        ),
      );
    } catch (reason) {
      setPending((current) =>
        current.map((item) => (item.localId === file.localId ? { ...item, status: "error" } : item)),
      );
      setError(reason instanceof Error ? reason.message : "上传失败");
    }
  }

  async function pickImages() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError(t("mobile.files.album.permission"));
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.9,
      allowsMultipleSelection: true,
      selectionLimit: Math.max(1, maxFiles - pending.length),
    });
    if (picked.canceled) return;
    await addFiles(
      picked.assets.map((asset, index) => ({
        uri: asset.uri,
        name: asset.fileName || `图片-${Date.now()}-${index + 1}.jpg`,
        mime: asset.mimeType,
        size: asset.fileSize,
      })),
    );
  }

  async function takePhoto() {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setError(t("mobile.files.camera.permission"));
      return;
    }
    const picked = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.9 });
    if (picked.canceled || !picked.assets[0]) return;
    const asset = picked.assets[0];
    await addFiles([
      {
        uri: asset.uri,
        name: asset.fileName || `照片-${Date.now()}.jpg`,
        mime: asset.mimeType || "image/jpeg",
        size: asset.fileSize,
      },
    ]);
  }

  async function pickDocuments() {
    const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: true });
    if (picked.canceled) return;
    await addFiles(
      picked.assets.map((asset) => ({
        uri: asset.uri,
        name: asset.name || "未命名文件",
        mime: asset.mimeType,
        size: asset.size,
      })),
    );
  }

  async function chooseAttachment(pick: () => Promise<void>) {
    setPickingAttachment(false);
    setError("");
    try {
      await pick();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("common.failed"));
    }
  }

  function addReference(document: Resource) {
    if (references.some((reference) => reference.resourceId === document.id)) {
      setPickingReference(false);
      return;
    }
    if (references.length >= 20) {
      setError(t("chat.referenceLimit"));
      setPickingReference(false);
      return;
    }
    setReferences((current) => [...current, {
      resourceId: document.id,
      label: document.title || t("shell.untitled"),
      format: document.format,
    }]);
    setPickingReference(false);
  }

  async function selectModel(next: string) {
    if (!session || changingModel) return;
    if (next === modelId) {
      setPickingModel(false);
      return;
    }
    setChangingModel(true);
    setError("");
    try {
      await api(`/ai/sessions/${id}`, { method: "PATCH", body: { modelId: next }, session });
      setChosenModel(next);
      setPickingModel(false);
      await refetch();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("common.failed"));
    } finally {
      setChangingModel(false);
    }
  }

  async function stopJobs() {
    if (!session || stopping) return;
    setStopping(true);
    setError("");
    try {
      await Promise.all(jobs.filter((job) => activeStatus.has(job.status)).map((job) =>
        api(`/ai/jobs/${job.id}/cancel`, { method: "POST", session }),
      ));
      await refetch();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("common.failed"));
    } finally {
      setStopping(false);
    }
  }

  async function openAttachment(file: ChatAttachment) {
    if (!session || !FileSystem.cacheDirectory) return;
    try {
      const uri = file.uri
        ? file.uri
        : (
            await FileSystem.downloadAsync(
              `${session.origin}/api/v1/assets/${file.id}/content`,
              FileSystem.cacheDirectory + file.id + "-" + file.filename.replace(/[^\w.\u4e00-\u9fff-]+/g, "_"),
              { headers: { Authorization: `Bearer ${session.token}` } },
            )
          ).uri;
      await Sharing.shareAsync(uri, { mimeType: file.mime, dialogTitle: file.filename });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "无法打开附件");
    }
  }

  async function sendText(input: string) {
    if (!session || sendPending.current) return;
    const typed = input.trim();
    if (pending.some((item) => item.status !== "done")) {
      setError(t("chat.waitUpload"));
      return;
    }
    const ready = pending.filter((item) => item.status === "done" && item.id);
    const text = typed || (ready.length ? t("chat.analyzeAttachments") : "");
    if (!text || !id) return;
    if (!currentModel) {
      setError(t("chat.noModel"));
      return;
    }
    const attachments: ChatAttachment[] = ready.map((item) => ({
      id: item.id!,
      filename: item.name,
      mime: item.mime,
      size: item.size,
      uri: item.uri,
    }));
    const messageId = uuid();
    sendPending.current = true;
    setSending(true);
    watch.current.add(messageId);
    setError("");
    setMessages((current) =>
      GiftedChat.append(current, [
        { _id: messageId, text, createdAt: new Date(), user: { _id: "me", name: "我" }, attachments, references },
      ]),
    );
    setTyping(true);
    try {
      await api(`/ai/sessions/${id}/messages`, {
        session,
        body: {
          id: messageId,
          text,
          modelId,
          scope: "all",
          references,
          attachments: attachments.map((file) => file.id),
          files: [],
          skillIds: [],
          webSearch,
        },
      });
      setPending([]);
      setReferences([]);
      setComposerText("");
      startStream();
    } catch (reason) {
      watch.current.delete(messageId);
      setTyping(false);
      setComposerText(typed);
      setMessages((current) => current.filter((message) => message._id !== messageId));
      setError(reason instanceof Error ? reason.message : t("chat.sendFailed"));
    } finally {
      sendPending.current = false;
      setSending(false);
    }
  }

  async function decide(jobId: string, approvalId: string, approved: boolean) {
    if (deciding) return;
    setDeciding(true);
    setError("");
    try {
      await api(`/ai/jobs/${jobId}/approval`, { body: { approvalId, approved } });
      setJobs((current) =>
        current.map((job) =>
          job.id === jobId
            ? {
                ...job,
                status: approved ? "queued" : "cancelled",
                progress: {
                  ...job.progress,
                  approvals: job.progress?.approvals?.map((item) =>
                    item.id === approvalId ? { ...item, state: approved ? "approved" : "rejected" } : item,
                  ),
                },
              }
            : job,
        ),
      );
      startStream();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "审批失败");
    } finally {
      setDeciding(false);
    }
  }

  if (detail.isLoading) {
    return <Text style={styles.status}>{t("common.loading")}</Text>;
  }
  if (!detail.data && detail.isError) {
    return (
      <View style={styles.page}>
        <Text style={styles.status}>{detail.error.message}</Text>
        <Button onPress={() => void refetch()}>{t("shell.retry")}</Button>
      </View>
    );
  }
  const canSend = !!currentModel && !sending && !changingModel
    && !!(composerText.trim() || pending.some((item) => item.status === "done"))
    && !pending.some((item) => item.status !== "done");
  const actionDisabled = hasActiveJob ? stopping : !canSend;
  const status = typing ? t("chat.thinking")
    : jobs.some((job) => job.status === "awaiting_dependency") ? t("ai.progress.phase.waitingBackground") : "";
  const connectionError = recoveringSince !== null && detail.isError ? t("shell.offline") : "";

  return (
    <View style={[styles.page, !inTabs && { paddingBottom: insets.bottom }]} onLayout={({ nativeEvent }) => setContentWidth(nativeEvent.layout.width)}>
      <GiftedChat<ChatMessage>
        text={composerText}
        messages={messages}
        onSend={(items) => void sendText(items[0]?.text ?? "")}
        user={{ _id: "me", name: "我" }}
        placeholder={t("mobile.ai.placeholder")}
        alwaysShowSend
        isTyping={false}
        bottomOffset={inTabs ? -insets.bottom : 0}
        renderAvatar={null}
        renderTime={() => null}
        minComposerHeight={44}
        maxComposerHeight={120}
        scrollToBottom
        scrollToBottomStyle={styles.latestButton}
        scrollToBottomComponent={() => (
          <View style={styles.latestContent}>
            <ArrowDown size={16} color={colors.assistantInk} />
            <Text style={styles.latestLabel}>{t("chat.latest")}</Text>
          </View>
        )}
        keyboardShouldPersistTaps="handled"
        onLongPress={() => undefined}
        textInputProps={{ placeholderTextColor: colors.muted }}
        listViewProps={{ keyboardShouldPersistTaps: "handled", removeClippedSubviews: false }}
        renderBubble={(props) => {
          const message = props.currentMessage as ChatMessage | undefined;
          const text = message?.text ?? "";
          const jobId = linkedJob(message?._id ?? "");
          const events = jobId ? traces[jobId] ?? [] : [];
          const operations = jobId
            ? (detail.data?.operations ?? []).filter((item) => item.job_id === jobId)
            : [];
          if (props.position === "left") {
            return (
              <View style={[styles.assistant, { width: Math.min(contentWidth - 24, 720) }]} collapsable={false}>
                <AiTrace
                  router={router}
                  events={events}
                  reasoning={jobId ? reasoning[jobId] : undefined}
                  answer={text}
                />
                <AnswerBody text={text} events={events} operations={operations} router={router} />
              </View>
            );
          }
          return (
            <View style={[styles.userBubble, { maxWidth: Math.min(contentWidth * 0.82, 600) }]}>
              <MessageFiles
                files={message?.attachments}
                session={session}
                onOpen={(file) => void openAttachment(file)}
              />
              {message?.references?.map((reference) => (
                <Pressable
                  key={reference.resourceId}
                  accessibilityRole="link"
                  style={styles.sentReference}
                  onPress={() => openDocument(router, reference.resourceId)}
                >
                  <FileText color={colors.accent} size={15} />
                  <Text numberOfLines={2} style={styles.sentReferenceLabel}>@{reference.label}</Text>
                </Pressable>
              ))}
              {text ? <Text style={styles.userText}>{text}</Text> : null}
            </View>
          );
        }}
        renderMessageText={() => null}
        renderChatEmpty={() => (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}><Sparkles size={25} color={colors.assistantInk} /></View>
            <Text accessibilityRole="header" style={styles.hello}>{t("chat.welcome")}</Text>
            <Text style={styles.emptyText}>{t("chat.welcomeHelp")}</Text>
            {!composerText.trim() ? <View style={styles.prompts}>
              {prompts.map(([label, prompt]) => (
                <Pressable key={label} accessibilityRole="button" style={({ pressed }) => [styles.prompt, pressed && styles.pressed]} onPress={() => setComposerText(t(prompt))}>
                  <Text style={styles.promptText}>{t(label)}</Text>
                </Pressable>
              ))}
            </View> : null}
          </View>
        )}
        renderFooter={() => status ? <Text accessibilityLiveRegion="polite" style={styles.thinking}>{status}</Text> : null}
        renderChatFooter={() => (
          <View>
            <ApprovalCards
              busy={deciding}
              items={jobs.flatMap((job) =>
                job.status === "awaiting_approval"
                  ? (job.progress?.approvals ?? [])
                      .filter((approval) => approval.state === "pending")
                      .map((approval) => ({ jobId: job.id, approval }))
                  : [],
              )}
              onDecide={(jobId, approvalId, approved) => void decide(jobId, approvalId, approved)}
            />
            {error || connectionError ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error ? systemErrorMessage(error, t) : connectionError}</Text> : null}
            {!error && options.isError ? (
              <Button onPress={() => void options.refetch()}>{t("shell.retry")}</Button>
            ) : null}
          </View>
        )}
        renderInputToolbar={(props) => (
          <View style={styles.composerCard}>
            {pending.length || references.length ? (
              <ScrollView
                horizontal
                keyboardShouldPersistTaps="handled"
                style={styles.pendingBar}
                contentContainerStyle={styles.pendingRow}
                showsHorizontalScrollIndicator={false}
              >
                {pending.map((file) => (
                  <View key={file.localId} style={styles.pendingChip}>
                    {file.mime.startsWith("image/") && file.uri ? (
                      <Image source={{ uri: file.uri }} style={styles.pendingThumb} />
                    ) : null}
                    <View style={styles.pendingCopy}>
                      <Text numberOfLines={1} style={styles.pendingName}>{file.name}</Text>
                      <Text style={styles.pendingMeta}>
                        {file.status === "uploading" ? t("common.uploading") : file.status === "error" ? t("fileManager.uploadFailed") : fileSize(file.size)}
                      </Text>
                    </View>
                    <Pressable accessibilityRole="button" accessibilityLabel={`${t("common.delete")} ${file.name}`} style={styles.pendingRemove} onPress={() => setPending((current) => current.filter((item) => item.localId !== file.localId))}>
                      <X size={16} color={colors.secondary} />
                    </Pressable>
                  </View>
                ))}
                {references.map(reference => (
                  <View key={reference.resourceId} style={styles.pendingChip}>
                    <AtSign size={15} color={colors.assistantInk} />
                    <Text numberOfLines={1} style={styles.pendingName}>@{reference.label}</Text>
                    <Pressable accessibilityRole="button" accessibilityLabel={`${t("common.delete")} ${reference.label}`} style={styles.pendingRemove} onPress={() => setReferences(current => current.filter(item => item.resourceId !== reference.resourceId))}>
                      <X size={16} color={colors.secondary} />
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            ) : null}
            <InputToolbar
              {...props}
              containerStyle={styles.toolbar}
              primaryStyle={styles.toolbarRow}
              accessoryStyle={styles.toolbarAccessory}
            />
          </View>
        )}
        renderComposer={(props) => (
          <Composer
            {...props}
            onTextChanged={setComposerText}
            textInputStyle={styles.composer}
            placeholderTextColor={colors.muted}
            textInputProps={{ ...props.textInputProps, editable: !sending, accessibilityLabel: t("mobile.ai.placeholder") }}
          />
        )}
        renderSend={() => <></>}
        renderAccessory={() => (
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("chat.upload")}
              style={styles.tool}
              onPress={() => { Keyboard.dismiss(); setPickingAttachment(true); }}
            >
              <Plus color={colors.assistantInk} size={21} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.ai.pick.document")} style={styles.tool} onPress={() => { Keyboard.dismiss(); setPickingReference(true); }}>
              <AtSign color={colors.secondary} size={20} />
            </Pressable>
            {webSearchAvailable ? <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("chat.webSearch")}
              accessibilityState={{ selected: webSearch }}
              style={[styles.tool, webSearch && styles.toolSelected]}
              onPress={() => setWebChoice(!webSearch)}
            >
              <Globe color={webSearch ? colors.assistantInk : colors.secondary} size={19} />
            </Pressable> : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("chat.selectModel")}
              disabled={options.isLoading || changingModel}
              style={styles.modelButton}
              onPress={() => { Keyboard.dismiss(); setPickingModel(true); }}
            >
              <View style={styles.modelPill}>
                <Text style={styles.modelName} numberOfLines={1}>{currentModel?.name || t("chat.noModel")}</Text>
                <ChevronDown color={colors.secondary} size={14} />
              </View>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(hasActiveJob ? "chat.stopAll" : "common.send")}
              style={styles.sendWrap}
              accessibilityState={{ disabled: actionDisabled, busy: sending || stopping }}
              disabled={actionDisabled}
              onPress={() => {
                if (hasActiveJob) void stopJobs();
                else void sendText(composerText);
              }}
            >
              <View style={[styles.send, actionDisabled && styles.sendIdle]}>
                {hasActiveJob ? <Square color={colors.onAccent} fill={colors.onAccent} size={12} />
                  : <ArrowUp color={colors.onAccent} size={18} strokeWidth={2.4} />}
              </View>
            </Pressable>
          </View>
        )}
      />
      {pickingReference ? (
        <ReferencePicker
          session={session}
          visible={pickingReference}
          selected={new Set(references.map((reference) => reference.resourceId))}
          onSelect={addReference}
          onDismiss={() => setPickingReference(false)}
        />
      ) : null}
      <Portal>
        <Dialog visible={pickingAttachment} onDismiss={() => setPickingAttachment(false)} style={styles.modelDialog}>
          <Dialog.Title>{t("chat.upload")}</Dialog.Title>
          <Dialog.Content>
            {[
              { label: t("mobile.files.album"), pick: pickImages },
              { label: t("mobile.files.camera"), pick: takePhoto },
              { label: t("search.files"), pick: pickDocuments },
            ].map(({ label, pick }) => (
              <Pressable key={label} accessibilityRole="button" onPress={() => void chooseAttachment(pick)} style={styles.modelRow}>
                <Text style={styles.modelLabel}>{label}</Text>
              </Pressable>
            ))}
          </Dialog.Content>
          <Dialog.Actions><Button onPress={() => setPickingAttachment(false)}>{t("common.cancel")}</Button></Dialog.Actions>
        </Dialog>
        <Dialog visible={pickingModel} onDismiss={() => setPickingModel(false)} style={styles.modelDialog}>
          <Dialog.Title>{t("chat.selectModel")}</Dialog.Title>
          {error && pickingModel ? <Dialog.Content><Text style={{ color: colors.danger }}>{error}</Text></Dialog.Content> : null}
          <Dialog.ScrollArea>
            <ScrollView style={{ maxHeight: 300 }}>
              {options.data?.models.map((model) => (
                <Pressable
                  key={model.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: model.id === modelId }}
                  disabled={changingModel}
                  onPress={() => void selectModel(model.id)}
                  style={styles.modelRow}
                >
                  <Text style={styles.modelLabel}>{model.name}</Text>
                  {model.id === modelId ? <Check size={18} color={colors.assistantInk} /> : null}
                </Pressable>
              ))}
              {!options.data?.models.length ? <Text style={styles.status}>{t("chat.noModel")}</Text> : null}
            </ScrollView>
          </Dialog.ScrollArea>
          <Dialog.Actions>
            <Button onPress={() => { setPickingModel(false); router.push("/ai/settings"); }}>{t("chat.preferences")}</Button>
            <Button onPress={() => setPickingModel(false)}>{t("dialog.close")}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

function MessageFiles({
  files,
  session,
  onOpen,
}: {
  files?: ChatAttachment[];
  session: { origin: string; token: string } | null;
  onOpen: (file: ChatAttachment) => void;
}) {
  if (!files?.length) return null;
  return (
    <View style={styles.fileList}>
      {files.map((file) =>
        file.mime.startsWith("image/") ? (
          <Pressable key={file.id} onPress={() => onOpen(file)}>
            <Image
              source={
                file.uri
                  ? { uri: file.uri }
                  : session
                    ? {
                        uri: `${session.origin}/api/v1/assets/${file.id}/content`,
                        headers: { Authorization: `Bearer ${session.token}` },
                      }
                    : { uri: "" }
              }
              style={styles.userImage}
              contentFit="cover"
            />
          </Pressable>
        ) : (
          <Pressable key={file.id} style={styles.fileChip} onPress={() => onOpen(file)}>
            <Text numberOfLines={1} style={styles.fileName}>{file.filename}</Text>
            <Text style={styles.fileMeta}>{fileSize(file.size)}</Text>
          </Pressable>
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.card, overflow: "hidden" },
  status: { margin: 24, color: colors.muted },
  assistant: { paddingHorizontal: 7, paddingVertical: 10 },
  userBubble: {
    alignSelf: "flex-end",
    marginRight: 12,
    marginVertical: 6,
    backgroundColor: colors.userBubble,
    borderRadius: 18,
    borderCurve: "continuous",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  userText: { color: colors.ink, fontSize: 15, lineHeight: 22 },
  sentReference: {
    flexDirection: "row", minHeight: 42, alignItems: "center", gap: 6, marginBottom: 5,
    paddingHorizontal: 8, borderRadius: 8, backgroundColor: colors.card,
  },
  sentReferenceLabel: { color: colors.accent, flexShrink: 1, fontSize: 12 },
  fileList: { gap: 8, marginBottom: 8 },
  userImage: { width: 180, height: 120, borderRadius: 12, backgroundColor: "#fff" },
  fileChip: { maxWidth: 220, backgroundColor: "#fff", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  fileName: { color: colors.ink, fontSize: 14 },
  fileMeta: { color: colors.muted, fontSize: 12, marginTop: 2 },
  pendingBar: { height: 49, flexGrow: 0, marginTop: 6 },
  pendingRow: { alignItems: "center", paddingHorizontal: 8, gap: 8 },
  pendingChip: {
    height: 44,
    maxWidth: 220,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.assistantSoft,
    borderRadius: 10,
    paddingLeft: 8,
  },
  pendingThumb: { width: 28, height: 28, borderRadius: 6 },
  pendingCopy: { flexShrink: 1 },
  pendingName: { color: colors.ink, fontSize: 13, maxWidth: 120 },
  pendingMeta: { color: colors.muted, fontSize: 11, marginTop: 1 },
  pendingRemove: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  // Match the inverted FlatList transform for the empty view supplied by GiftedChat.
  empty: {
    transform: Platform.OS === "android" ? [{ scale: -1 }] : [{ scaleY: -1 }],
    paddingHorizontal: 24,
    paddingVertical: 36,
  },
  emptyIcon: { width: 46, height: 46, borderRadius: 14, backgroundColor: colors.assistantSoft, alignItems: "center", justifyContent: "center", marginBottom: 16 },
  hello: { fontSize: 27, fontWeight: "700", color: colors.ink },
  emptyText: { marginTop: 8, fontSize: 16, lineHeight: 24, color: colors.secondary },
  thinking: { marginLeft: 16, marginBottom: 8, color: colors.muted, fontSize: 13 },
  prompts: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 18 },
  prompt: {
    minHeight: 44,
    justifyContent: "center",
    backgroundColor: colors.bg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  promptText: { color: colors.ink, fontSize: 14 },
  pressed: { opacity: 0.65 },
  latestButton: { opacity: 1, width: "auto", height: 44, bottom: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.assistantLine },
  latestContent: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, minHeight: 42 },
  latestLabel: { color: colors.assistantInk, fontSize: 13, fontWeight: "600" },
  error: { color: colors.danger, paddingHorizontal: 16, paddingBottom: 8 },
  composerCard: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.assistantLine,
    borderRadius: 21,
    borderCurve: "continuous",
    marginHorizontal: 13,
    marginBottom: 7,
    paddingHorizontal: 5,
  },
  toolbar: { backgroundColor: "transparent", borderTopWidth: 0 },
  toolbarRow: { alignItems: "center", paddingTop: 4 },
  toolbarAccessory: { height: 48 },
  composer: {
    backgroundColor: colors.card,
    paddingHorizontal: 9,
    paddingTop: 7,
    paddingBottom: 7,
    marginHorizontal: 0,
    fontSize: 16,
    lineHeight: 22,
    color: colors.ink,
  },
  actions: { flexDirection: "row", alignItems: "center", minHeight: 46 },
  tool: { width: 44, minHeight: 44, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  toolSelected: { backgroundColor: colors.assistantSoft },
  modelButton: { flex: 1, minWidth: 0, minHeight: 44, alignItems: "flex-end", justifyContent: "center" },
  modelPill: { flexDirection: "row", alignItems: "center", maxWidth: "100%", minHeight: 32, paddingHorizontal: 9, borderRadius: 9, gap: 4, backgroundColor: colors.bg },
  modelName: { flexShrink: 1, color: colors.ink, fontSize: 12 },
  modelDialog: { backgroundColor: colors.card },
  modelRow: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  modelLabel: { color: colors.ink, flex: 1, paddingVertical: 8 },
  sendWrap: { width: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  send: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.assistant,
    alignItems: "center",
    justifyContent: "center",
  },
  sendIdle: { opacity: 0.43 },
});

export default function ConversationRoute() {
  return <Conversation />;
}
